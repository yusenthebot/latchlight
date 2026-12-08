"""Headless rest-pose-aligned optical mocap retargeting for MPFB2 cmu_mb rigs.

Supports:
  1. CMU Graphics Lab 31-bone MotionBuilder-friendly BVH files (120 fps -> 30 fps)
  2. Quaternius Universal Animation Library CC0 glTF clips (Death01, Hit_Head, Hit_Chest)

Uses exact T-pose-aligned world-space quaternion delta retargeting so arbitrary
differences in bone roll, local axes, and A-pose vs T-pose rest orientations
never introduce shoulder, wrist, neck, or hip twists.
"""

from __future__ import annotations

import json
import math
import os
from typing import Any

import bpy
import mathutils

# Exact 1-to-1 bone mapping from CMU BVH -> MPFB2 cmu_mb
CMU_TO_MPFB: dict[str, str] = {
    "Hips": "Hips",
    "LHipJoint": "LHipJoint",
    "LeftUpLeg": "LeftUpLeg",
    "LeftLeg": "LeftLeg",
    "LeftFoot": "LeftFoot",
    "LeftToeBase": "LeftToeBase",
    "RHipJoint": "RHipJoint",
    "RightUpLeg": "RightUpLeg",
    "RightLeg": "RightLeg",
    "RightFoot": "RightFoot",
    "RightToeBase": "RightToeBase",
    "LowerBack": "LowerBack",
    "Spine": "Spine",
    "Spine1": "Spine1",
    "Neck": "Neck",
    "Neck1": "Neck1",
    "Head": "Head",
    "LeftShoulder": "LeftShoulder",
    "LeftArm": "LeftArm",
    "LeftForeArm": "LeftForeArm",
    "LeftHand": "LeftHand",
    "LeftFingerBase": "LeftFingerBase",
    "LeftHandIndex1": "LeftHandFinger1",
    "LThumb": "LThumb",
    "RightShoulder": "RightShoulder",
    "RightArm": "RightArm",
    "RightForeArm": "RightForeArm",
    "RightHand": "RightHand",
    "RightFingerBase": "RightFingerBase",
    "RightHandIndex1": "RightHandFinger1",
    "RThumb": "RThumb",
}

# Quaternius UAL (53-joint Rigify-style) -> MPFB2 cmu_mb
QUATERNIUS_TO_MPFB: dict[str, str] = {
    "DEF-hips": "Hips",
    "DEF-spine.001": "LowerBack",
    "DEF-spine.002": "Spine",
    "DEF-spine.003": "Spine1",
    "DEF-neck": "Neck",
    "DEF-head": "Head",
    "DEF-shoulder.L": "LeftShoulder",
    "DEF-upper_arm.L": "LeftArm",
    "DEF-forearm.L": "LeftForeArm",
    "DEF-hand.L": "LeftHand",
    "DEF-f_middle.01.L": "LeftFingerBase",
    "DEF-f_index.01.L": "LeftHandFinger1",
    "DEF-thumb.01.L": "LThumb",
    "DEF-shoulder.R": "RightShoulder",
    "DEF-upper_arm.R": "RightArm",
    "DEF-forearm.R": "RightForeArm",
    "DEF-hand.R": "RightHand",
    "DEF-f_middle.01.R": "RightFingerBase",
    "DEF-f_index.01.R": "RightHandFinger1",
    "DEF-thumb.01.R": "RThumb",
    "DEF-thigh.L": "LeftUpLeg",
    "DEF-shin.L": "LeftLeg",
    "DEF-foot.L": "LeftFoot",
    "DEF-toe.L": "LeftToeBase",
    "DEF-thigh.R": "RightUpLeg",
    "DEF-shin.R": "RightLeg",
    "DEF-foot.R": "RightFoot",
    "DEF-toe.R": "RightToeBase",
}

# Canonical 10-clip horror suite for Round 3 heroes
CLIP_SPECS: list[dict[str, Any]] = [
    {
        "name": "idle_sway",
        "source": "cmu",
        "file": "137_15.bvh",
        "start_frame": 2820,
        "end_frame": 3300,  # 4.0s at 120fps -> 120 frames at 30fps
        "stride": 4,
        "loop": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": -4.0,
        "hunch_pitch_deg": 5.0,
    },
    {
        "name": "look_around",
        "source": "cmu",
        "file": "139_01.bvh",
        "start_frame": 560,
        "end_frame": 1040,  # 4.0s -> 120 frames at 30fps
        "stride": 4,
        "loop": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": -3.0,
        "hunch_pitch_deg": 4.0,
    },
    {
        "name": "stalk_limp",
        "source": "cmu",
        "file": "105_16.bvh",
        "start_frame": 440,
        "end_frame": 820,  # auto-refined to exact 2-stride loop inside window
        "stride": 4,
        "loop": True,
        "auto_loop_gait": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": -4.0,
        "hunch_pitch_deg": 6.0,
    },
    {
        "name": "hurt_walk",
        "source": "cmu",
        "file": "105_24.bvh",
        "start_frame": 960,
        "end_frame": 1520,  # auto-refined to exact 2-stride loop inside window
        "stride": 4,
        "loop": True,
        "auto_loop_gait": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": -4.0,
        "hunch_pitch_deg": 7.0,
    },
    {
        "name": "lunge_reach",
        "source": "cmu",
        "file": "144_17.bvh",
        "start_frame": 160,
        "end_frame": 392,  # ~1.93s -> 59 frames at 30fps
        "stride": 4,
        "loop": False,
        "strip_root_xy": False,
        "keep_sway_xy": False,
        "head_pitch_deg": -3.0,
        "hunch_pitch_deg": 5.0,
    },
    {
        "name": "stumble_reel",
        "source": "cmu",
        "file": "105_59.bvh",
        "start_frame": 40,
        "end_frame": 280,  # 2.0s -> 61 frames at 30fps
        "stride": 4,
        "loop": False,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": -2.0,
        "hunch_pitch_deg": 4.0,
    },
    {
        "name": "hit_head",
        "source": "quaternius",
        "action": "Hit_Head",
        "loop": False,
        "skip_yaw_align": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": 0.0,
        "hunch_pitch_deg": 0.0,
    },
    {
        "name": "hit_chest",
        "source": "quaternius",
        "action": "Hit_Chest",
        "loop": False,
        "skip_yaw_align": True,
        "strip_root_xy": True,
        "keep_sway_xy": True,
        "head_pitch_deg": 0.0,
        "hunch_pitch_deg": 0.0,
    },
    {
        "name": "collapse_death",
        "source": "quaternius",
        "action": "Death01",
        "loop": False,
        "skip_yaw_align": True,
        "strip_root_xy": False,
        "keep_sway_xy": False,
        "ground_start_to_end": True,
        "head_pitch_deg": 0.0,
        "hunch_pitch_deg": 0.0,
    },
    {
        "name": "get_up",
        "source": "cmu",
        "file": "140_01.bvh",
        "start_frame": 160,
        "end_frame": 640,  # 4.0s -> 121 frames at 30fps
        "stride": 4,
        "loop": False,
        "strip_root_xy": False,
        "keep_sway_xy": False,
        "align_end_yaw": True,
        "ground_start_to_end": True,
        "head_pitch_deg": 4.0,
        "hunch_pitch_deg": 0.0,
    },
]


def _ordered_bones(armature_obj: bpy.types.Object) -> list[str]:
    """Return bone names in strict parent-before-child topological order."""
    result: list[str] = []
    visited: set[str] = set()

    def visit(bone: bpy.types.Bone) -> None:
        if bone.name in visited:
            return
        if bone.parent is not None:
            visit(bone.parent)
        visited.add(bone.name)
        result.append(bone.name)

    for b in armature_obj.data.bones:
        visit(b)
    return result


def _reset_pose(armature_obj: bpy.types.Object) -> None:
    for pb in armature_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)


def _compute_mpfb_tpose_world_rots(
    dst_arm: bpy.types.Object, tpose_json_path: str
) -> dict[str, mathutils.Quaternion]:
    """Pose MPFB2 cmu_mb into its official T-pose and record each bone's world rotation."""
    with open(tpose_json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    _reset_pose(dst_arm)
    for bname, rot_xyz in data.get("bone_rotations", {}).items():
        pb = dst_arm.pose.bones.get(bname)
        if pb is None:
            continue
        pb.rotation_mode = "XYZ"
        # Damp MPFB2's aggressive +21deg clavicle shrug in t-pose.json so shoulders stay relaxed
        if bname in ("LeftShoulder", "RightShoulder"):
            rot_xyz = [rot_xyz[0] * 0.25, rot_xyz[1] * 0.25, rot_xyz[2] * 0.25]
        pb.rotation_euler = mathutils.Euler(rot_xyz, "XYZ")

    bpy.context.view_layer.update()

    arm_rot3 = dst_arm.matrix_world.to_3x3().normalized()
    tpose_rots: dict[str, mathutils.Quaternion] = {}
    for pb in dst_arm.pose.bones:
        wrot = (arm_rot3 @ pb.matrix.to_3x3().normalized()).to_quaternion().normalized()
        tpose_rots[pb.name] = wrot

    # Reset back to clean rest pose
    _reset_pose(dst_arm)
    bpy.context.view_layer.update()
    return tpose_rots


def _compute_rest_world_rots(arm: bpy.types.Object) -> dict[str, mathutils.Quaternion]:
    """Record each bone's world rotation in its edit/rest pose."""
    arm_rot3 = arm.matrix_world.to_3x3().normalized()
    rots: dict[str, mathutils.Quaternion] = {}
    for b in arm.data.bones:
        wrot = (arm_rot3 @ b.matrix_local.to_3x3().normalized()).to_quaternion().normalized()
        rots[b.name] = wrot
    return rots


def _compute_bone_local_rest_rots(arm: bpy.types.Object) -> dict[str, mathutils.Quaternion]:
    """Return each bone's rest rotation relative to its parent bone (or armature if root)."""
    local_rest: dict[str, mathutils.Quaternion] = {}
    for b in arm.data.bones:
        if b.parent is None:
            m = b.matrix_local.to_3x3().normalized()
        else:
            m = (b.parent.matrix_local.to_3x3().inverted() @ b.matrix_local.to_3x3()).normalized()
        local_rest[b.name] = m.to_quaternion().normalized()
    return local_rest


def _get_bone_world_pos(arm: bpy.types.Object, bone_name: str) -> mathutils.Vector:
    return arm.matrix_world @ arm.pose.bones[bone_name].head


def _get_bone_world_rot(arm: bpy.types.Object, bone_name: str) -> mathutils.Quaternion:
    arm_rot3 = arm.matrix_world.to_3x3().normalized()
    return (arm_rot3 @ arm.pose.bones[bone_name].matrix.to_3x3().normalized()).to_quaternion().normalized()


def _find_best_gait_loop(
    src_arm: bpy.types.Object,
    start_f: int,
    end_f: int,
    stride: int,
    left_foot: str = "LeftFoot",
    right_foot: str = "RightFoot",
    hips_name: str = "Hips",
) -> tuple[int, int]:
    """Find a clean 2-stride loop inside [start_f, end_f] matching left-foot strike phases."""
    scene = bpy.context.scene
    frames = list(range(start_f, end_f + 1, stride))
    if len(frames) < 20:
        return start_f, end_f

    # Compute left foot forward offset relative to hips in horizontal plane + foot Z
    samples: list[tuple[int, float, float, float, float]] = []
    for f in frames:
        scene.frame_set(f)
        bpy.context.view_layer.update()
        hp = _get_bone_world_pos(src_arm, hips_name)
        lf = _get_bone_world_pos(src_arm, left_foot)
        rf = _get_bone_world_pos(src_arm, right_foot)
        fwd = (src_arm.matrix_world.to_3x3() @ src_arm.pose.bones[hips_name].matrix.to_3x3() @ mathutils.Vector((0, 0, 1)))
        fwd_xy = mathutils.Vector((fwd.x, fwd.y, 0.0))
        if fwd_xy.length > 1e-5:
            fwd_xy.normalize()
        lf_fwd = (lf - hp).dot(fwd_xy)
        rf_fwd = (rf - hp).dot(fwd_xy)
        samples.append((f, lf_fwd, rf_fwd, lf.z, rf.z))

    # Pick anchor near start where left foot is passing forward near ground (lf_fwd > 0 and lf.z low)
    anchor_idx = 0
    best_anchor_score = 1e9
    for i in range(min(20, len(samples) // 3)):
        _, lf_fwd, rf_fwd, lf_z, rf_z = samples[i]
        score = lf_z * 2.0 - lf_fwd + rf_fwd
        if score < best_anchor_score:
            best_anchor_score = score
            anchor_idx = i

    # Search for best matching phase 45..95 samples later (1.5s..3.2s at 30fps)
    _, a_lf, a_rf, a_lz, a_rz = samples[anchor_idx]
    best_end_idx = min(len(samples) - 1, anchor_idx + 60)
    best_diff = 1e9
    lo = anchor_idx + 38
    hi = min(len(samples) - 1, anchor_idx + 96)
    for j in range(lo, hi + 1):
        _, lf, rf, lz, rz = samples[j]
        # Also match velocity sign of lf_fwd so we don't match opposite half-phase
        vel_a = samples[min(anchor_idx + 1, len(samples) - 1)][1] - a_lf
        vel_j = samples[min(j + 1, len(samples) - 1)][1] - lf
        if vel_a * vel_j < 0:
            continue
        diff = abs(lf - a_lf) + abs(rf - a_rf) + 1.5 * (abs(lz - a_lz) + abs(rz - a_rz))
        if diff < best_diff:
            best_diff = diff
            best_end_idx = j

    return samples[anchor_idx][0], samples[best_end_idx][0]


def _estimate_facing_yaw_delta(
    src_arm: bpy.types.Object,
    frames: list[int],
    hips_name: str,
    src_hips_rest_rot: mathutils.Quaternion,
    align_end_only: bool = False,
) -> float:
    """Compute Z-axis yaw rotation needed to align source forward vector to Blender -Y (glTF +Z)."""
    scene = bpy.context.scene
    # In rest pose (T-pose), character faces Blender -Y: (0, -1, 0)
    # Transform (0, -1, 0) into hips rest-local frame so we can track where it points per frame
    rest_fwd_world = mathutils.Vector((0.0, -1.0, 0.0))
    hips_local_fwd = src_hips_rest_rot.inverted() @ rest_fwd_world

    sample_frames = frames[-max(3, len(frames) // 8) :] if align_end_only else frames[:: max(1, len(frames) // 16)]
    sum_x = 0.0
    sum_y = 0.0
    for f in sample_frames:
        scene.frame_set(f)
        bpy.context.view_layer.update()
        cur_rot = _get_bone_world_rot(src_arm, hips_name)
        cur_fwd = cur_rot @ hips_local_fwd
        sum_x += cur_fwd.x
        sum_y += cur_fwd.y

    if math.hypot(sum_x, sum_y) < 1e-5:
        return 0.0

    # Desired forward direction is (0, -1) -> angle = -pi/2
    cur_angle = math.atan2(sum_y, sum_x)
    desired_angle = -math.pi * 0.5
    delta = desired_angle - cur_angle
    # Normalize to [-pi, pi]
    while delta > math.pi:
        delta -= 2.0 * math.pi
    while delta < -math.pi:
        delta += 2.0 * math.pi
    return delta


def _detect_foot_plants(
    foot_z_series: list[float],
    foot_speed_series: list[float],
) -> list[float]:
    """Detect normalized timestamps [0..1] where a foot strikes and plants on the floor."""
    n = len(foot_z_series)
    if n < 6:
        return []
    z_min = min(foot_z_series)
    z_max = max(foot_z_series)
    z_thresh = z_min + max(0.025, (z_max - z_min) * 0.25)

    plants: list[int] = []
    in_stance = False
    for i in range(n):
        is_low = foot_z_series[i] <= z_thresh
        if is_low and not in_stance:
            if not plants or (i - plants[-1]) >= max(6, n // 8):
                plants.append(i)
            in_stance = True
        elif not is_low:
            in_stance = False

    if not plants:
        # Fallback: single global minimum
        plants = [foot_z_series.index(z_min)]

    return [round(idx / max(1, n - 1), 3) for idx in plants]


def _lowest_mesh_z_at_frame(mesh_objs: list[bpy.types.Object], depsgraph: bpy.types.Depsgraph) -> float:
    """Measure the exact evaluated lowest world Z across all character meshes."""
    min_z = 1e9
    for obj in mesh_objs:
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        if me is None:
            continue
        mw = ev.matrix_world
        for v in me.vertices:
            wz = (mw @ v.co).z
            if wz < min_z:
                min_z = wz
        ev.to_mesh_clear()
    return min_z


def _retarget_clip_core(
    dst_arm: bpy.types.Object,
    src_arm: bpy.types.Object,
    bone_map: dict[str, str],
    dst_tpose_rots: dict[str, mathutils.Quaternion],
    dst_local_rest: dict[str, mathutils.Quaternion],
    src_tpose_rots: dict[str, mathutils.Quaternion],
    frames: list[int],
    clip_spec: dict[str, Any],
    hero_meshes: list[bpy.types.Object],
    dst_hips_rest_z: float,
    src_hips_rest_z: float,
) -> tuple[bpy.types.Action, dict[str, Any]]:
    """Retarget a sampled frame sequence from src_arm onto dst_arm and bake to an Action."""
    scene = bpy.context.scene
    clip_name = clip_spec["name"]
    hips_src = next(k for k, v in bone_map.items() if v == "Hips")
    dst_order = _ordered_bones(dst_arm)
    inv_map = {v: k for k, v in bone_map.items()}

    # Align source horizontal facing direction so character faces Blender -Y (glTF +Z)
    if clip_spec.get("skip_yaw_align", False):
        yaw_delta = 0.0
    else:
        yaw_delta = _estimate_facing_yaw_delta(
            src_arm,
            frames,
            hips_src,
            src_tpose_rots[hips_src],
            align_end_only=bool(clip_spec.get("align_end_yaw", False)),
        )
    q_yaw = mathutils.Quaternion((0.0, 0.0, 1.0), yaw_delta)

    # Height scale from source skeleton hip height to destination hero hip height
    height_scale = dst_hips_rest_z / max(0.35, src_hips_rest_z)

    # Pre-sample raw source rotations and root positions
    sampled_rots: list[dict[str, mathutils.Quaternion]] = []
    sampled_root_pos: list[mathutils.Vector] = []
    for f in frames:
        scene.frame_set(f)
        bpy.context.view_layer.update()
        frame_rots: dict[str, mathutils.Quaternion] = {}
        for src_b, dst_b in bone_map.items():
            if src_b not in src_arm.pose.bones or dst_b not in dst_arm.pose.bones:
                continue
            r_src = _get_bone_world_rot(src_arm, src_b)
            # Exact world-space delta from T-pose rotated cleanly by yaw alignment (facing Blender -Y)
            delta_w = q_yaw @ (r_src @ src_tpose_rots[src_b].inverted())
            frame_rots[dst_b] = (delta_w @ dst_tpose_rots[dst_b]).normalized()
        sampled_rots.append(frame_rots)

        hp = _get_bone_world_pos(src_arm, hips_src)
        sampled_root_pos.append(q_yaw @ hp)

    n_frames = len(frames)

    # Process root translation (strip linear XY drift for loops, keep vertical motion + subtle sway)
    p0 = sampled_root_pos[0]
    p_end = sampled_root_pos[-1]
    root_world_targets: list[mathutils.Vector] = []
    for i, p in enumerate(sampled_root_pos):
        t = i / max(1, n_frames - 1)
        if clip_spec.get("strip_root_xy", False):
            if clip_spec.get("keep_sway_xy", True) and n_frames > 1:
                # Subtract linear trend from p0 to p_end so subtle lateral/fore-aft weight shift remains
                trend_x = p0.x + (p_end.x - p0.x) * t
                trend_y = p0.y + (p_end.y - p0.y) * t
                rx = (p.x - trend_x) * height_scale * 0.75
                ry = (p.y - trend_y) * height_scale * 0.75
            else:
                rx = 0.0
                ry = 0.0
        else:
            rx = (p.x - p0.x) * height_scale
            ry = (p.y - p0.y) * height_scale

        # Scale hip Z around floor plane (z=0)
        rz = p.z * height_scale
        root_world_targets.append(mathutils.Vector((rx, ry, rz)))

    # Optional subtle forward hunch & head pitch correction (fixes CMU upward gaze drift)
    head_pitch_rad = math.radians(float(clip_spec.get("head_pitch_deg", 0.0)))
    hunch_pitch_rad = math.radians(float(clip_spec.get("hunch_pitch_deg", 0.0)))
    q_head_corr = mathutils.Quaternion((1.0, 0.0, 0.0), head_pitch_rad) if abs(head_pitch_rad) > 1e-4 else None
    q_hunch_corr = mathutils.Quaternion((1.0, 0.0, 0.0), hunch_pitch_rad) if abs(hunch_pitch_rad) > 1e-4 else None

    # Convert desired world rotations into dst pose bone local quaternions (parent before child)
    dst_hips_rest_head = dst_arm.data.bones["Hips"].head_local.copy()
    dst_hips_rest_rot = dst_arm.data.bones["Hips"].matrix_local.to_3x3().normalized().to_quaternion()

    baked_quats: list[dict[str, mathutils.Quaternion]] = []
    baked_hips_loc: list[mathutils.Vector] = []

    for i in range(n_frames):
        world_rots_frame: dict[str, mathutils.Quaternion] = {}
        local_quats_frame: dict[str, mathutils.Quaternion] = {}
        frame_targets = sampled_rots[i]

        for bname in dst_order:
            bone = dst_arm.data.bones[bname]
            parent_w = (
                world_rots_frame[bone.parent.name]
                if bone.parent is not None
                else mathutils.Quaternion((1.0, 0.0, 0.0, 0.0))
            )
            default_w = (parent_w @ dst_local_rest[bname]).normalized()

            if bname in frame_targets:
                target_w = frame_targets[bname]
                if bname in ("LeftShoulder", "RightShoulder"):
                    # Keep clavicles anatomically natural (prevent mocap marker shrug distortion)
                    target_w = default_w.slerp(target_w, 0.35).normalized()
                if bname == "Spine1" and q_hunch_corr is not None:
                    target_w = (q_hunch_corr @ target_w).normalized()
                if bname == "Head" and q_head_corr is not None:
                    target_w = (q_head_corr @ target_w).normalized()
            else:
                # Unmapped minor bone (e.g. LHipJoint/RHipJoint/Neck1 on Quaternius): inherit parent naturally
                target_w = default_w

            world_rots_frame[bname] = target_w
            q_basis = (default_w.inverted() @ target_w).normalized()
            local_quats_frame[bname] = q_basis

        # Ensure quaternion continuity from previous frame (avoid 180-deg sign flip artifacts in slerp!)
        if i > 0:
            prev_q = baked_quats[i - 1]
            for bname, q in local_quats_frame.items():
                if q.dot(prev_q[bname]) < 0.0:
                    local_quats_frame[bname] = -q

        baked_quats.append(local_quats_frame)

        # Convert desired Hips world position -> Hips pose-bone local translation
        world_delta = root_world_targets[i] - dst_hips_rest_head
        local_loc = dst_hips_rest_rot.inverted() @ world_delta
        baked_hips_loc.append(local_loc)

    # Seamless cosine loop cross-fade on last ~10% of frames for looping clips
    if clip_spec.get("loop", False) and n_frames >= 16:
        blend_n = max(4, min(12, n_frames // 8))
        for k in range(blend_n):
            idx = n_frames - blend_n + k
            # Smoothstep weight 0 -> 1 so final frame equals frame 0 identically
            alpha = 0.5 - 0.5 * math.cos(math.pi * (k + 1) / blend_n)
            for bname in dst_order:
                q_cur = baked_quats[idx][bname]
                q_tgt = baked_quats[0][bname]
                if q_cur.dot(q_tgt) < 0.0:
                    q_tgt = -q_tgt
                baked_quats[idx][bname] = q_cur.slerp(q_tgt, alpha).normalized()
            baked_hips_loc[idx] = baked_hips_loc[idx].lerp(baked_hips_loc[0], alpha)

    # Create clean Blender Action and keyframe all bones at 30fps (frames 0..n_frames-1)
    action = bpy.data.actions.new(name=clip_name)
    if dst_arm.animation_data is None:
        dst_arm.animation_data_create()
    dst_arm.animation_data.action = action
    _reset_pose(dst_arm)

    for i in range(n_frames):
        scene.frame_set(i)
        for bname in dst_order:
            pb = dst_arm.pose.bones[bname]
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = baked_quats[i][bname]
            pb.keyframe_insert(data_path="rotation_quaternion", frame=i)
        hips_pb = dst_arm.pose.bones["Hips"]
        hips_pb.location = baked_hips_loc[i]
        hips_pb.keyframe_insert(data_path="location", frame=i)

    # Grounding pass: measure actual evaluated lowest mesh Z across sample frames and eliminate float/sink!
    depsgraph = bpy.context.evaluated_depsgraph_get()
    if clip_spec.get("ground_start_to_end", False):
        # For collapse_death & get_up: ground BOTH start frame and final frame cleanly to z = 0
        scene.frame_set(0)
        bpy.context.view_layer.update()
        z_start = _lowest_mesh_z_at_frame(hero_meshes, depsgraph)
        scene.frame_set(n_frames - 1)
        bpy.context.view_layer.update()
        z_end = _lowest_mesh_z_at_frame(hero_meshes, depsgraph)
        for i in range(n_frames):
            t = i / max(1, n_frames - 1)
            dz = -(z_start * (1.0 - t) + z_end * t)
            delta_local = dst_hips_rest_rot.inverted() @ mathutils.Vector((0.0, 0.0, dz))
            baked_hips_loc[i] = baked_hips_loc[i] + delta_local
            scene.frame_set(i)
            hips_pb = dst_arm.pose.bones["Hips"]
            hips_pb.location = baked_hips_loc[i]
            hips_pb.keyframe_insert(data_path="location", frame=i)
        z_ground_offset = -z_end
    else:
        # Measure lowest mesh Z across evenly spaced frames (use 10th percentile so stance feet sit at z=0)
        probe_indices = sorted(set(range(0, n_frames, max(1, n_frames // 10))) | {0, n_frames - 1})
        z_vals = []
        for idx in probe_indices:
            scene.frame_set(idx)
            bpy.context.view_layer.update()
            z_vals.append(_lowest_mesh_z_at_frame(hero_meshes, depsgraph))
        z_vals.sort()
        # Use lowest stance contact (second smallest to ignore 1-frame outlier)
        z_ref = z_vals[min(1, len(z_vals) - 1)] if len(z_vals) > 2 else z_vals[0]
        dz = -z_ref
        delta_local = dst_hips_rest_rot.inverted() @ mathutils.Vector((0.0, 0.0, dz))
        for i in range(n_frames):
            baked_hips_loc[i] = baked_hips_loc[i] + delta_local
            scene.frame_set(i)
            hips_pb = dst_arm.pose.bones["Hips"]
            hips_pb.location = baked_hips_loc[i]
            hips_pb.keyframe_insert(data_path="location", frame=i)
        z_ground_offset = dz

    # Measure foot-plant timestamps on the baked destination rig!
    lf_z: list[float] = []
    rf_z: list[float] = []
    for i in range(n_frames):
        scene.frame_set(i)
        bpy.context.view_layer.update()
        lf_z.append((dst_arm.matrix_world @ dst_arm.pose.bones["LeftFoot"].head).z)
        rf_z.append((dst_arm.matrix_world @ dst_arm.pose.bones["RightFoot"].head).z)

    # Verify final-frame ground contact
    scene.frame_set(n_frames - 1)
    bpy.context.view_layer.update()
    final_min_z = _lowest_mesh_z_at_frame(hero_meshes, depsgraph)

    info = {
        "name": clip_name,
        "frames": n_frames,
        "fps": 30,
        "duration_s": round((n_frames - 1) / 30.0, 3),
        "loop": bool(clip_spec.get("loop", False)),
        "source_type": clip_spec["source"],
        "source_ref": clip_spec.get("file") or clip_spec.get("action"),
        "yaw_align_deg": round(math.degrees(yaw_delta), 1),
        "z_ground_offset_m": round(z_ground_offset, 4),
        "final_min_z_m": round(final_min_z, 4),
        "left_foot_plants": _detect_foot_plants(lf_z, []) if clip_spec.get("auto_loop_gait") else [],
        "right_foot_plants": _detect_foot_plants(rf_z, []) if clip_spec.get("auto_loop_gait") else [],
    }
    return action, info


def retarget_all_clips(
    dst_arm: bpy.types.Object,
    hero_meshes: list[bpy.types.Object],
    mocap_dir: str,
    quaternius_gltf: str,
    tpose_json_path: str,
) -> list[dict[str, Any]]:
    """Retarget all 10 CMU + Quaternius clips onto dst_arm and push each to an NLA track."""
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1.0

    dst_tpose_rots = _compute_mpfb_tpose_world_rots(dst_arm, tpose_json_path)
    dst_local_rest = _compute_bone_local_rest_rots(dst_arm)
    dst_hips_rest_z = (dst_arm.matrix_world @ dst_arm.data.bones["Hips"].head_local).z

    if dst_arm.animation_data is None:
        dst_arm.animation_data_create()
    # Clear any old NLA tracks
    for trk in list(dst_arm.animation_data.nla_tracks):
        dst_arm.animation_data.nla_tracks.remove(trk)

    # Pre-import Quaternius glTF once so we can reuse its armature & actions
    before_objs = set(bpy.data.objects)
    before_acts = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=quaternius_gltf)
    q_objs = [o for o in bpy.data.objects if o not in before_objs]
    q_acts = [a for a in bpy.data.actions if a not in before_acts]
    q_arm = next(o for o in q_objs if o.type == "ARMATURE")
    q_tpose_rots = _compute_rest_world_rots(q_arm)
    q_hips_rest_z = (q_arm.matrix_world @ q_arm.data.bones["DEF-hips"].head_local).z
    q_action_by_name = {a.name: a for a in q_acts}

    baked_actions: list[tuple[str, bpy.types.Action]] = []
    clip_reports: list[dict[str, Any]] = []

    for spec in CLIP_SPECS:
        cname = spec["name"]
        if spec["source"] == "cmu":
            bvh_path = os.path.join(mocap_dir, spec["file"])
            b_objs_before = set(bpy.data.objects)
            b_acts_before = set(bpy.data.actions)
            bpy.ops.import_anim.bvh(
                filepath=bvh_path,
                global_scale=0.056444,
                use_fps_scale=False,
                update_scene_fps=False,
            )
            b_objs = [o for o in bpy.data.objects if o not in b_objs_before]
            b_acts = [a for a in bpy.data.actions if a not in b_acts_before]
            bvh_arm = next(o for o in b_objs if o.type == "ARMATURE")
            # CMU MotionBuilder BVH Frame 1 is Bruce Hahne's exact canonical T-pose (straight legs + horizontal arms)!
            scene.frame_set(1)
            bpy.context.view_layer.update()
            src_tpose_rots = {b.name: _get_bone_world_rot(bvh_arm, b.name) for b in bvh_arm.data.bones}

            # Measure standing hip height in BVH at Frame 1 T-pose
            lf_head_z = _get_bone_world_pos(bvh_arm, "LeftFoot").z
            hips_head_z = _get_bone_world_pos(bvh_arm, "Hips").z
            src_hips_rest_z = max(0.55, abs(hips_head_z - lf_head_z) + 0.08)

            f_start = max(4, int(spec["start_frame"]))
            f_end = int(spec["end_frame"])
            stride = int(spec.get("stride", 4))

            if spec.get("auto_loop_gait", False):
                f_start, f_end = _find_best_gait_loop(bvh_arm, f_start, f_end, stride)

            frames = list(range(f_start, f_end + 1, stride))
            act, report = _retarget_clip_core(
                dst_arm=dst_arm,
                src_arm=bvh_arm,
                bone_map=CMU_TO_MPFB,
                dst_tpose_rots=dst_tpose_rots,
                dst_local_rest=dst_local_rest,
                src_tpose_rots=src_tpose_rots,
                frames=frames,
                clip_spec=spec,
                hero_meshes=hero_meshes,
                dst_hips_rest_z=dst_hips_rest_z,
                src_hips_rest_z=src_hips_rest_z,
            )
            baked_actions.append((cname, act))
            clip_reports.append(report)

            # Clean up imported BVH armature & action immediately
            for o in b_objs:
                bpy.data.objects.remove(o, do_unlink=True)
            for a in b_acts:
                if a.users == 0:
                    bpy.data.actions.remove(a)

        elif spec["source"] == "quaternius":
            q_act = q_action_by_name[spec["action"]]
            if q_arm.animation_data is None:
                q_arm.animation_data_create()
            q_arm.animation_data.action = q_act
            f0 = int(round(q_act.frame_range[0]))
            f1 = int(round(q_act.frame_range[1]))
            frames = list(range(f0, f1 + 1))
            act, report = _retarget_clip_core(
                dst_arm=dst_arm,
                src_arm=q_arm,
                bone_map=QUATERNIUS_TO_MPFB,
                dst_tpose_rots=dst_tpose_rots,
                dst_local_rest=dst_local_rest,
                src_tpose_rots=q_tpose_rots,
                frames=frames,
                clip_spec=spec,
                hero_meshes=hero_meshes,
                dst_hips_rest_z=dst_hips_rest_z,
                src_hips_rest_z=q_hips_rest_z,
            )
            baked_actions.append((cname, act))
            clip_reports.append(report)

    # Clean up Quaternius imported objects & actions
    for o in q_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in q_acts:
        if a.users == 0:
            bpy.data.actions.remove(a)

    # Clear active action and push every baked clip to its own named NLA track for glTF export
    dst_arm.animation_data.action = None
    _reset_pose(dst_arm)
    for cname, act in baked_actions:
        trk = dst_arm.animation_data.nla_tracks.new()
        trk.name = cname
        strip = trk.strips.new(name=cname, start=0, action=act)
        strip.action_frame_start = 0
        strip.action_frame_end = act.frame_range[1]
        trk.mute = True  # Mute tracks when not rendering; glTF exporter exports all NLA tracks!

    # Set idle_sway unmuted as default pose
    if dst_arm.animation_data.nla_tracks:
        dst_arm.animation_data.nla_tracks[0].mute = False

    return clip_reports
