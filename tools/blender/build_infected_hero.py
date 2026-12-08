"""Build the commercial-grade unified infected night-shift custodian character in Blender 5.2.

Outputs:
  assets/infected/custodian_hero.glb  (unified ~16k-21k tri rigged GLB with WebP PBR maps + 5 clips)

Run headless via:
  /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_infected_hero.py
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from pbr_wear import fbm, height_to_normal, make_image_from_array


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def smoothstep(edge0: float, edge1: float, x: float | np.ndarray):
    denom = edge1 - edge0
    if abs(denom) < 1e-6:
        denom = 1e-6
    t = np.clip((x - edge0) / denom, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def bone_world_pos(arm: bpy.types.Object, name: str) -> Vector:
    return arm.matrix_world @ arm.data.bones[name].head_local


def normalize_weights(weights: list[tuple[str, float]], max_influences: int = 4) -> list[tuple[str, float]]:
    merged: dict[str, float] = {}
    for name, w in weights:
        if w <= 1e-5:
            continue
        merged[name] = merged.get(name, 0.0) + float(w)
    items = sorted(merged.items(), key=lambda kv: kv[1], reverse=True)[:max_influences]
    total = sum(w for _, w in items)
    if total <= 1e-6:
        return [("Spine2", 1.0)]
    return [(n, w / total) for n, w in items]


def apply_weights_to_object(
    ob: bpy.types.Object,
    arm: bpy.types.Object,
    weight_fn,
) -> None:
    """Compute world-space vertex weights via weight_fn(Vector) -> [(bone, w), ...] and bind to arm."""
    mat_w = arm.matrix_world
    vg_map: dict[str, bpy.types.VertexGroup] = {vg.name: vg for vg in ob.vertex_groups}
    for v in ob.data.vertices:
        wp = mat_w @ v.co
        wlist = normalize_weights(weight_fn(wp), 4)
        for bname, w in wlist:
            vg = vg_map.get(bname)
            if vg is None:
                vg = ob.vertex_groups.new(name=bname)
                vg_map[bname] = vg
            vg.add([v.index], w, "REPLACE")
    if not any(m.type == "ARMATURE" for m in ob.modifiers):
        mod = ob.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm


def voxel_remesh_and_smooth(
    ob: bpy.types.Object,
    voxel_size: float,
    smooth_iterations: int = 8,
    smooth_factor: float = 0.5,
    decimate_ratio: float | None = None,
) -> None:
    """Run Blender's native Voxel Remesh + Smooth + optional Decimate in world space."""
    deps = bpy.context.evaluated_depsgraph_get()
    ob.data.remesh_voxel_size = voxel_size
    ob.data.remesh_voxel_adaptivity = 0.0
    ob.data.use_remesh_preserve_volume = True

    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.voxel_remesh()

    if smooth_iterations > 0:
        sm = ob.modifiers.new("Smooth", "SMOOTH")
        sm.factor = smooth_factor
        sm.iterations = smooth_iterations
        with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
            bpy.ops.object.modifier_apply(modifier=sm.name)

    if decimate_ratio is not None and decimate_ratio < 0.999:
        dec = ob.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = decimate_ratio
        with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
            bpy.ops.object.modifier_apply(modifier=dec.name)

    # Set smooth shading on all faces
    ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons))
    ob.data.update()


def build_pbr_mat(
    name: str,
    albedo: np.ndarray,
    roughness: np.ndarray,
    metallic: np.ndarray | float = 0.0,
    normal_rgb: np.ndarray | None = None,
    ao: np.ndarray | None = None,
    specular_ior: float = 0.48,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.15,
    normal_strength: float = 1.0,
    orm_size: int | None = None,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Specular IOR Level"].default_value = specular_ior
    if coat_weight > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    h, w = albedo.shape[:2]
    if ao is not None:
        albedo_baked = np.clip(albedo * (0.45 + 0.55 * ao[..., None]), 0.0, 1.0)
        ao_ch = np.clip(ao, 0.0, 1.0)
    else:
        albedo_baked = np.clip(albedo, 0.0, 1.0)
        ao_ch = np.ones((h, w), dtype=np.float32)

    base_img = make_image_from_array(f"{name}_BaseColor", albedo_baked, "sRGB")
    tex_base = nodes.new("ShaderNodeTexImage")
    tex_base.image = base_img
    tex_base.location = (-520, 300)
    links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])

    if isinstance(metallic, (int, float)):
        met_ch = np.full((h, w), float(metallic), dtype=np.float32)
    else:
        met_ch = np.clip(metallic, 0.0, 1.0).astype(np.float32)
    rough_ch = np.clip(roughness, 0.03, 0.99).astype(np.float32)

    orm = np.stack([ao_ch, rough_ch, met_ch], axis=-1)
    if orm_size is not None and (h != orm_size or w != orm_size):
        orm = resize_bilinear(orm, orm_size, orm_size)
    orm_img = make_image_from_array(f"{name}_ORM", orm, "Non-Color")
    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.image = orm_img
    tex_orm.location = (-520, 20)

    sep = nodes.new("ShaderNodeSeparateColor")
    sep.location = (-260, 20)
    links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    if normal_rgb is not None:
        nor_img = make_image_from_array(f"{name}_Normal", normal_rgb, "Non-Color")
        tex_nor = nodes.new("ShaderNodeTexImage")
        tex_nor.image = nor_img
        tex_nor.location = (-520, -260)
        nmap = nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nmap.location = (-240, -260)
        links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def read_image_rgb(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    rgba = buf.reshape((h, w, 4))
    rgba = np.flip(rgba, axis=0)
    return rgba[:, :, :3].copy()


def resize_bilinear(arr: np.ndarray, new_h: int, new_w: int) -> np.ndarray:
    is_2d = arr.ndim == 2
    if is_2d:
        arr = arr[..., None]
    h, w, c = arr.shape
    ys = np.linspace(0.0, h - 1.0, new_h, dtype=np.float32)
    xs = np.linspace(0.0, w - 1.0, new_w, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, h - 1)
    x1 = np.minimum(x0 + 1, w - 1)
    fy = (ys - y0)[:, None, None]
    fx = (xs - x0)[None, :, None]
    out = (
        arr[y0[:, None], x0[None, :]] * (1.0 - fy) * (1.0 - fx)
        + arr[y0[:, None], x1[None, :]] * (1.0 - fy) * fx
        + arr[y1[:, None], x0[None, :]] * fy * (1.0 - fx)
        + arr[y1[:, None], x1[None, :]] * fy * fx
    )
    return out[:, :, 0] if is_2d else out


def gaussian_blob(yy: np.ndarray, xx: np.ndarray, cy: float, cx: float, ry: float, rx: float) -> np.ndarray:
    d2 = ((yy - cy) / max(ry, 1e-5)) ** 2 + ((xx - cx) / max(rx, 1e-5)) ** 2
    return np.exp(-0.5 * d2).astype(np.float32)


def dist_point_to_segment(p: Vector, a: Vector, b: Vector) -> tuple[float, float]:
    ab = b - a
    len2 = ab.length_squared
    if len2 < 1e-10:
        return (p - a).length, 0.0
    t = max(0.0, min(1.0, (p - a).dot(ab) / len2))
    proj = a + ab * t
    return (p - proj).length, t


# ---------------------------------------------------------------------------
# 1. Photorealistic Head, Seamless Neck/Clavicles, Bloodshot Glossy Eyes
# ---------------------------------------------------------------------------

def synthesize_head_materials(
    porter_skin_img: bpy.types.Image,
    relief_img: bpy.types.Image,
) -> tuple[bpy.types.Material, bpy.types.Material, bpy.types.Material]:
    """Photorealistic pale clammy human skin (non-plastic!), bloodshot eyes with wet cornea."""
    src = read_image_rgb(porter_skin_img)
    h, w = src.shape[:2]  # 1536 x 1536
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v_top = yy / float(h)

    # Clean small painted cheek scratch on Porter_skin (u~0.308, v_top~0.375) by mirroring clean cheek
    u_center = 0.397
    wound_mask = np.clip(gaussian_blob(v_top, u, 0.375, 0.308, 0.055, 0.036) * 1.45, 0.0, 1.0)
    mirror_x = np.clip(np.round((2.0 * u_center - u) * w).astype(np.int32), 0, w - 1)
    mirrored = src[np.arange(h)[:, None], mirror_x]
    clean = src * (1.0 - wound_mask[..., None]) + mirrored * wound_mask[..., None]

    # Clean small lip-corner red cut
    lip_cut = np.clip(gaussian_blob(v_top, u, 0.495, 0.440, 0.024, 0.022) * 1.35, 0.0, 1.0)
    clean = clean * (1.0 - lip_cut[..., None]) + mirrored * lip_cut[..., None]

    # Photorealistic pale exhausted night-shift skin grading (warm-ashen pale, NOT plastic silver-grey!)
    lum = 0.2126 * clean[..., 0] + 0.7152 * clean[..., 1] + 0.0722 * clean[..., 2]
    desat = clean * 0.56 + lum[..., None] * 0.44
    graded = np.stack([
        desat[..., 0] * 0.90,
        desat[..., 1] * 0.87,
        desat[..., 2] * 0.82,
    ], axis=-1)

    mottle_coarse = fbm(h, w, 10, 10, 4, seed=401)
    mottle_fine = fbm(h, w, 40, 40, 4, seed=409)
    graded *= (0.93 + 0.12 * mottle_coarse[..., None])

    # Subtle reddish-plum sunken exhaustion rings around eyes (organic & restrained, NOT raccoon mask!)
    eye_l = gaussian_blob(v_top, u, 0.312, 0.343, 0.028, 0.032)
    eye_r = gaussian_blob(v_top, u, 0.312, 0.453, 0.028, 0.032)
    under_l = gaussian_blob(v_top, u, 0.334, 0.346, 0.020, 0.029)
    under_r = gaussian_blob(v_top, u, 0.334, 0.450, 0.020, 0.029)
    sockets = np.clip(0.85 * (eye_l + eye_r) + 0.75 * (under_l + under_r), 0.0, 1.0)
    # Reddish-violet exhausted under-eye tone matching 03-infected-character-sheet.png
    bruise_col = np.array([0.22, 0.12, 0.125], dtype=np.float32)
    socket_w = np.clip(sockets * (0.48 + 0.16 * mottle_fine), 0.0, 0.58)
    graded = graded * (1.0 - socket_w[..., None]) + bruise_col * socket_w[..., None]

    # Subtle hollow cheek contour shading
    cheek_l = gaussian_blob(v_top, u, 0.435, 0.316, 0.052, 0.032)
    cheek_r = gaussian_blob(v_top, u, 0.435, 0.478, 0.052, 0.032)
    hollows = np.clip((cheek_l + cheek_r) * 0.22, 0.0, 0.28)
    graded *= (1.0 - hollows[..., None])

    # Natural eyebrows
    brow_l = gaussian_blob(v_top, u, 0.256, 0.340, 0.010, 0.038)
    brow_r = gaussian_blob(v_top, u, 0.256, 0.454, 0.010, 0.038)
    brows = np.clip((brow_l + brow_r) * (0.42 + 0.50 * mottle_fine), 0.0, 0.58)
    graded *= (1.0 - 0.42 * brows[..., None])

    # Softly feathered dark cropped hair & stubble fade across scalp/temples/nape
    # (so the scalp blends naturally into our 3D hair volume with ZERO harsh step!)
    scalp_area = (
        smoothstep(0.22, 0.13, v_top)
        + smoothstep(0.24, 0.12, u) * smoothstep(0.56, 0.26, v_top)
        + smoothstep(0.56, 0.69, u) * smoothstep(0.56, 0.26, v_top)
    )
    scalp_area = np.clip(scalp_area, 0.0, 1.0) * smoothstep(0.79, 0.75, u)
    # Feather hairline organically with noise
    hair_grain = fbm(h, w, 64, 64, 3, seed=427)
    hair_fade = np.clip(scalp_area * (0.70 + 0.30 * hair_grain), 0.0, 0.88)
    scalp_col = np.array([0.075, 0.066, 0.058], dtype=np.float32)
    graded = graded * (1.0 - hair_fade[..., None]) + scalp_col * hair_fade[..., None]

    # Subtle grime & sweat darkening on lower neck/clavicle area
    neck_region = smoothstep(0.60, 0.82, v_top) * smoothstep(0.79, 0.75, u)
    graded *= (1.0 - 0.12 * neck_region[..., None] * (0.5 + 0.5 * mottle_coarse[..., None]))

    # Realistic non-plastic clammy skin roughness:
    # Base dry/stubble skin: 0.54..0.68; damp sweaty T-zone/forehead/nose/cheekbones: 0.36..0.44!
    t_zone = np.clip(
        gaussian_blob(v_top, u, 0.215, 0.398, 0.045, 0.072) * 0.85
        + gaussian_blob(v_top, u, 0.358, 0.398, 0.055, 0.022) * 0.95
        + gaussian_blob(v_top, u, 0.365, 0.335, 0.030, 0.030) * 0.65
        + gaussian_blob(v_top, u, 0.365, 0.460, 0.030, 0.030) * 0.65
        + gaussian_blob(v_top, u, 0.540, 0.398, 0.028, 0.036) * 0.55
        + gaussian_blob(v_top, u, 0.660, 0.398, 0.075, 0.110) * 0.45,
        0.0,
        1.0,
    )
    rough = 0.60 - 0.20 * t_zone + 0.10 * mottle_fine
    rough = rough * (1.0 - scalp_area) + 0.80 * scalp_area
    rough = np.clip(rough, 0.36, 0.88).astype(np.float32)

    ao = np.clip(1.0 - 0.26 * sockets - 0.14 * hollows, 0.55, 1.0).astype(np.float32)

    # Real scanned pore normal map — also mirror-clean the ghost cheek scar from DoorPorterFace's relief!
    rel_src = read_image_rgb(relief_img)
    rel_1k = resize_bilinear(rel_src, 1024, 1024)
    ry, rx = np.mgrid[0:1024, 0:1024].astype(np.float32)
    ru = rx / 1024.0
    rv = ry / 1024.0
    rel_wound = np.clip(gaussian_blob(rv, ru, 0.385, 0.305, 0.075, 0.050) * 1.6, 0.0, 1.0)
    rel_lip = np.clip(gaussian_blob(rv, ru, 0.495, 0.440, 0.032, 0.028) * 1.5, 0.0, 1.0)
    rel_brow = np.clip(gaussian_blob(rv, ru, 0.255, 0.468, 0.030, 0.022) * 1.5, 0.0, 1.0)
    rel_clean_mask = np.clip(rel_wound + rel_lip + rel_brow, 0.0, 1.0)
    rel_mx = np.clip(np.round((2.0 * 0.397 - ru) * 1024.0).astype(np.int32), 0, 1023)
    rel_mir = rel_1k[np.arange(1024)[:, None], rel_mx].copy()
    rel_mir[..., 0] = 1.0 - rel_mir[..., 0]  # flip tangent-space X when mirroring horizontally!
    rel_1k = rel_1k * (1.0 - rel_clean_mask[..., None]) + rel_mir * rel_clean_mask[..., None]

    pore_h = fbm(1024, 1024, 110, 110, 3, seed=449) * 0.5 + fbm(1024, 1024, 32, 32, 3, seed=457) * 0.5
    pore_nor = height_to_normal(pore_h, strength=0.80)
    n1 = rel_1k * 2.0 - 1.0
    n2 = pore_nor * 2.0 - 1.0
    n_mix = np.stack([
        n1[..., 0] * 0.78 + n2[..., 0] * 0.22,
        n1[..., 1] * 0.78 + n2[..., 1] * 0.22,
        np.maximum(0.32, n1[..., 2]),
    ], axis=-1)
    n_len = np.sqrt(np.sum(n_mix * n_mix, axis=-1, keepdims=True) + 1e-8)
    skin_nor = np.clip((n_mix / n_len) * 0.5 + 0.5, 0.0, 1.0).astype(np.float32)

    skin_mat = build_pbr_mat(
        "Custodian_Skin",
        albedo=np.clip(graded, 0.0, 1.0).astype(np.float32),
        roughness=rough,
        metallic=0.0,
        normal_rgb=skin_nor,
        ao=ao,
        specular_ior=0.45,
        coat_weight=0.05,
        coat_roughness=0.35,
        normal_strength=0.90,
        orm_size=1024,
    )

    # --- B. 512x512 Photorealistic Exhausted Bloodshot Human Eyes (muted pale sclera, realistic dark iris!) ---
    eh, ew = 512, 512
    ey, ex = np.mgrid[0:eh, 0:ew].astype(np.float32)
    eu = ex / float(ew)
    ev = 1.0 - ey / float(eh)  # Blender UV v: 0 bottom, 1 top
    eye_alb = np.full((eh, ew, 3), [0.68, 0.63, 0.59], dtype=np.float32)
    eye_rough = np.full((eh, ew), 0.08, dtype=np.float32)
    vein_n = fbm(eh, ew, 16, 16, 5, seed=503)
    vein_lines = smoothstep(0.036, 0.005, np.abs(vein_n - 0.5))

    for half_idx, (cu, hazy) in enumerate([(0.290, True), (0.755, False)]):
        cv = 0.50
        dx = (eu - cu) / 0.25
        dy = (ev - cv) / 0.50
        # Larger realistic human iris (~12mm on 24mm globe) so iris fills ~50% of exposed palpebral height!
        r = np.sqrt((dx / 0.86) ** 2 + (dy / 0.80) ** 2)
        ang = np.arctan2(dy, dx)
        in_half = (eu < 0.5) if half_idx == 0 else (eu >= 0.5)

        # Restrained, realistic pale greyish-ivory bloodshot sclera (subtle capillaries near outer corners, NOT neon orange!)
        sclera_red = smoothstep(0.50, 1.15, r)
        capillaries = vein_lines * smoothstep(0.45, 0.72, r) * (0.55 + 0.45 * np.sin(ang * 10.0 + vein_n * 5.0))
        sc_col = np.stack([
            0.70 - 0.08 * sclera_red + 0.04 * capillaries,
            0.65 - 0.16 * sclera_red - 0.15 * capillaries,
            0.61 - 0.18 * sclera_red - 0.16 * capillaries,
        ], axis=-1)

        iris_mask = smoothstep(0.45, 0.40, r)
        limbal = smoothstep(0.45, 0.40, r) * smoothstep(0.32, 0.39, r)
        pupil_mask = smoothstep(0.195, 0.160, r)
        fibers = 0.5 + 0.5 * np.sin(ang * 42.0 + fbm(eh, ew, 20, 20, 3, seed=521 + half_idx) * 8.0)
        iris_col = np.stack([
            0.18 + 0.10 * fibers,
            0.13 + 0.07 * fibers,
            0.095 + 0.045 * fibers,
        ], axis=-1)
        if hazy:
            # Subtle haunted milky corneal veil on right eye while keeping unmistakable dark iris & pupil
            iris_col = iris_col * 0.70 + np.array([0.25, 0.26, 0.27], dtype=np.float32) * 0.30
        iris_col *= (1.0 - 0.65 * limbal[..., None])
        iris_col *= (1.0 - 0.96 * pupil_mask[..., None])

        col = sc_col * (1.0 - iris_mask[..., None]) + iris_col * iris_mask[..., None]
        # Soft eyelid ambient shadow across top of eyeball (ev > 0.58) for deep orbital realism!
        top_shadow = smoothstep(0.56, 0.88, ev)
        col *= (1.0 - 0.36 * top_shadow[..., None])
        col *= (0.76 + 0.24 * smoothstep(1.35, 0.85, r)[..., None])
        eye_alb[in_half] = np.clip(col[in_half], 0.0, 1.0)
        r_map = 0.09 * (1.0 - iris_mask) + (0.045 if hazy else 0.025) * iris_mask
        eye_rough[in_half] = r_map[in_half]

    eye_mat = build_pbr_mat(
        "Custodian_Eyes",
        albedo=eye_alb,
        roughness=eye_rough,
        metallic=0.0,
        specular_ior=0.68,
        coat_weight=0.90,
        coat_roughness=0.03,
    )

    # --- C. 256x256 Damp Mouth & Stained Teeth Material ---
    mh, mw = 256, 256
    my, mx = np.mgrid[0:mh, 0:mw].astype(np.float32)
    mv = my / float(mh)
    m_noise = fbm(mh, mw, 16, 16, 4, seed=541)
    is_tooth = smoothstep(0.48, 0.52, mv)
    gum_col = np.array([0.09, 0.038, 0.040], dtype=np.float32) * (0.8 + 0.35 * m_noise[..., None])
    tooth_col = np.array([0.44, 0.39, 0.31], dtype=np.float32) * (0.75 + 0.35 * m_noise[..., None])
    mouth_alb = gum_col * (1.0 - is_tooth[..., None]) + tooth_col * is_tooth[..., None]
    mouth_rough = np.clip(0.28 * (0.85 + 0.3 * m_noise), 0.16, 0.45).astype(np.float32)
    mouth_mat = build_pbr_mat(
        "Custodian_Mouth",
        albedo=np.clip(mouth_alb, 0.0, 1.0),
        roughness=mouth_rough,
        metallic=0.0,
        specular_ior=0.50,
    )
    return skin_mat, eye_mat, mouth_mat


def build_seamless_head_and_neck(
    arm: bpy.types.Object,
    clean_face: bpy.types.Object,
    eye_donor: bpy.types.Object,
    skin_mat: bpy.types.Material,
    eye_mat: bpy.types.Material,
    mouth_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Combine clean symmetric Porter face scan + real spherical rigged eyeballs + teeth + seamless thick neck/clavicles."""
    mat_w = arm.matrix_world
    inv_w = mat_w.inverted()

    # Create target object with all facial + upper-torso vertex groups
    mesh = bpy.data.meshes.new("Custodian_Head")
    ob = bpy.data.objects.new("Custodian_Head", mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)

    vg_names = [
        "Head", "Neck", "Spine3", "Spine2", "LeftShoulder", "RightShoulder",
        "PorterJaw", "PorterLeftLid", "PorterRightLid", "PorterLeftEye", "PorterRightEye",
    ]
    vg_by_name = {}
    for n in vg_names:
        vg_by_name[n] = ob.vertex_groups.new(name=n).index

    # --- Step 1: Load clean_face (`Porter face`) into BMesh in world space ---
    bm = bmesh.new()
    bm.from_mesh(clean_face.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    deform_layer = bm.verts.layers.deform.verify()
    uv_layer = bm.loops.layers.uv.verify()

    # Copy vertex weights from clean_face onto our target vg indices
    cf_vg_names = [vg.name for vg in clean_face.vertex_groups]
    for vi, v in enumerate(bm.verts):
        dvert = v[deform_layer]
        dvert.clear()
        for g in clean_face.data.vertices[vi].groups:
            gn = cf_vg_names[g.group]
            if gn in vg_by_name and g.weight > 1e-5:
                dvert[vg_by_name[gn]] = g.weight

    bmesh.ops.transform(bm, matrix=mat_w, verts=bm.verts)

    # Identify connected islands in Porter face:
    # Delete the detached denim collar island (min_z < 1.535 & max_z < 1.61) AND the flat painted eye polys (u > 0.78, v < 0.35)!
    visited = set()
    islands: list[list[bmesh.types.BMVert]] = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp = []
        stack = [v]
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                other = e.other_vert(cur)
                if other.index not in visited:
                    visited.add(other.index)
                    stack.append(other)
        islands.append(comp)

    main_head_verts = set()
    delete_verts = []
    for comp in islands:
        zs = [v.co.z for v in comp]
        if len(comp) > 2000:
            main_head_verts.update(comp)
        elif min(zs) < 1.535 and max(zs) < 1.61:
            delete_verts.extend(comp)
        else:
            # Keep mouth/inner polygons or delete old flat eye-socket plugs
            # Check if these are the flat eye islands (z around 1.68..1.71)
            if min(zs) > 1.675 and max(zs) < 1.720:
                delete_verts.extend(comp)

    if delete_verts:
        bmesh.ops.delete(bm, geom=delete_verts, context="VERTS")

    # Also remove any remaining faces on main_head mapped to the eye UV island (u > 0.78, v < 0.35)
    # so the clean eyelid openings reveal the real spherical eyeballs behind them!
    flat_eye_faces = []
    for f in bm.faces:
        if all(lp[uv_layer].uv.x > 0.78 and lp[uv_layer].uv.y < 0.35 for lp in f.loops):
            flat_eye_faces.append(f)
    if flat_eye_faces:
        bmesh.ops.delete(bm, geom=flat_eye_faces, context="FACES")

    # Sculpt subtle realistic gauntness on cheeks AND heavy-lidded exhausted upper eyelids (~20% over top of iris!)
    llid_idx = vg_by_name["PorterLeftLid"]
    rlid_idx = vg_by_name["PorterRightLid"]
    for v in list(main_head_verts):
        if not v.is_valid:
            continue
        x, y, z = v.co.x, v.co.y, v.co.z
        # Pull upper eyelids slightly down & forward over the recessed eyeballs for heavy-lidded haunted stare!
        dvert = v[deform_layer]
        lid_w = max(dvert.get(llid_idx, 0.0), dvert.get(rlid_idx, 0.0))
        if lid_w > 0.05:
            v.co.z -= 0.0042 * lid_w
            v.co.y -= 0.0022 * lid_w
        if y < -0.045:
            ax = abs(x)
            cheek_w = (
                math.exp(-0.5 * ((ax - 0.046) / 0.016) ** 2)
                * math.exp(-0.5 * ((z - 1.644) / 0.017) ** 2)
                * float(smoothstep(-0.045, -0.075, y))
            )
            v.co.y += 0.0042 * cheek_w
            v.co.x -= math.copysign(0.0020 * cheek_w, x)

    # Weld any open vertical seam along the back of the head/neck on Porter face (eliminates back-of-neck slit!)
    back_seam_verts = [v for v in bm.verts if v.co.y > 0.02 and abs(v.co.x) < 0.008 and v.co.z < 1.72]
    if back_seam_verts:
        bmesh.ops.remove_doubles(bm, verts=back_seam_verts, dist=0.003)

    # Seamlessly extend bottom open boundary of the clean neck down into a full, anatomical neck & clavicles!
    neck_boundary_edges = []
    for e in bm.edges:
        if len(e.link_faces) == 1:
            if e.verts[0].co.z < 1.595 and e.verts[1].co.z < 1.595:
                neck_boundary_edges.append(e)

    if neck_boundary_edges:
        b_verts = list({v for e in neck_boundary_edges for v in e.verts})
        cx = sum(v.co.x for v in b_verts) / len(b_verts)
        cy = sum(v.co.y for v in b_verts) / len(b_verts)
        base_z = sum(v.co.z for v in b_verts) / len(b_verts)

        # Normalize the starting neck boundary ring smoothly outward to realistic male neck radius (~5.8cm)
        # so there is ZERO inward pinch below the jaw!
        for v in b_verts:
            dx = v.co.x - cx
            dy = v.co.y - cy
            r_cur = math.hypot(dx, dy)
            if r_cur > 1e-4 and r_cur < 0.056:
                sc = 0.056 / r_cur
                v.co.x = cx + dx * sc
                v.co.y = cy + dy * sc

        # Full anatomical male neck -> trapezius -> clavicles -> upper chest
        rings = [
            (base_z - 0.018, 1.03, 1.02, -0.002, 0.84, 0.16, 0.00),
            (base_z - 0.042, 1.12, 1.06, -0.003, 0.54, 0.42, 0.04),
            (base_z - 0.070, 1.30, 1.12, -0.004, 0.22, 0.64, 0.14),
            (base_z - 0.104, 1.58, 1.20, -0.003, 0.06, 0.74, 0.20),
            (base_z - 0.142, 1.88, 1.28, +0.002, 0.00, 0.82, 0.18),
            (base_z - 0.186, 2.02, 1.32, +0.008, 0.00, 0.90, 0.10),
        ]
        cur_edges = neck_boundary_edges
        seam_ring_verts = list(b_verts)
        orig_offset: dict[bmesh.types.BMVert, tuple[float, float, float]] = {}
        for v in b_verts:
            ang0 = math.atan2(v.co.y - cy, v.co.x - cx)
            u_clean = 0.40 + 0.075 * math.cos(ang0)
            orig_offset[v] = (v.co.x - cx, v.co.y - cy, u_clean)

        neck_idx = vg_by_name["Neck"]
        spine3_idx = vg_by_name["Spine3"]
        lsh_idx = vg_by_name["LeftShoulder"]
        rsh_idx = vg_by_name["RightShoulder"]

        for ring_i, (tz, sx, sy, dy, nw, s3w, shw) in enumerate(rings):
            ret = bmesh.ops.extrude_edge_only(bm, edges=cur_edges)
            geom = ret["geom"]
            new_verts = [g for g in geom if isinstance(g, bmesh.types.BMVert)]
            new_edges = [g for g in geom if isinstance(g, bmesh.types.BMEdge)]
            new_faces = [g for g in geom if isinstance(g, bmesh.types.BMFace)]

            old_set = set(orig_offset.keys())
            next_orig = {}
            t_norm = (ring_i + 1) / len(rings)
            for nv in new_verts:
                parent = None
                for e in nv.link_edges:
                    ov = e.other_vert(nv)
                    if ov in old_set:
                        parent = ov
                        break
                ox, oy, ou = orig_offset[parent] if parent else (nv.co.x - cx, nv.co.y - cy, 0.40)
                next_orig[nv] = (ox, oy, ou)

                ang = math.atan2(oy, ox)
                front_f = max(0.0, -math.sin(ang))
                side_f = abs(math.cos(ang))
                scm_ang = abs(abs(ang + math.pi * 0.5) - (0.55 - 0.34 * t_norm))
                scm_ridge = math.exp(-0.5 * (scm_ang / 0.30) ** 2) * (1.0 - t_norm) * 0.0020
                notch = (
                    math.exp(-0.5 * ((ang + math.pi * 0.5) / 0.28) ** 2)
                    * math.exp(-0.5 * ((t_norm - 0.40) / 0.18) ** 2)
                    * 0.0036
                )
                clavicle = math.exp(-0.5 * ((t_norm - 0.50) / 0.16) ** 2) * front_f * side_f * 0.0038

                nx = cx + ox * sx
                ny = cy + oy * sy + dy - (scm_ridge + clavicle) * front_f + notch
                nz = tz + (0.010 * max(0.0, math.sin(ang)) - 0.008 * front_f) * t_norm
                nv.co = Vector((nx, ny, nz))

                dvert = nv[deform_layer]
                dvert.clear()
                if nw > 0.001:
                    dvert[neck_idx] = nw
                if s3w > 0.001:
                    dvert[spine3_idx] = s3w
                if shw > 0.001 and abs(ox) > 0.025:
                    sh_idx = lsh_idx if ox > 0 else rsh_idx
                    sw = shw * min(1.0, abs(ox) / 0.065)
                    dvert[sh_idx] = sw
                    dvert[spine3_idx] = dvert.get(spine3_idx, 0.0) + (shw - sw)
                else:
                    dvert[spine3_idx] = dvert.get(spine3_idx, 0.0) + shw
                tot = sum(dvert.values())
                if tot > 1e-6:
                    for k in list(dvert.keys()):
                        dvert[k] /= tot

            v_uv_ring = max(0.08, 0.23 - 0.020 * (ring_i + 1))
            for f in new_faces:
                f.smooth = True
                f.material_index = 0
                for lp in f.loops:
                    ang_l = math.atan2(lp.vert.co.y - cy, lp.vert.co.x - cx)
                    u_clean = 0.40 + 0.075 * math.cos(ang_l)
                    v_clean = v_uv_ring if lp.vert in next_orig else min(0.25, v_uv_ring + 0.020)
                    lp[uv_layer].uv = (u_clean, v_clean)

            if ring_i <= 1:
                seam_ring_verts.extend(new_verts)
            new_v_set = set(new_verts)
            cur_edges = [e for e in new_edges if e.verts[0] in new_v_set and e.verts[1] in new_v_set]
            orig_offset = next_orig

        # Smooth the jaw-to-neck transition thoroughly so there is ZERO kink or crease!
        neck_smooth_zone = [v for v in bm.verts if v.co.z < 1.575]
        for _ in range(5):
            bmesh.ops.smooth_vert(bm, verts=neck_smooth_zone, factor=0.50, use_axis_x=True, use_axis_y=True, use_axis_z=False)

    # Mark all existing clean_face faces smooth & mat 0
    for f in bm.faces:
        f.smooth = True
        f.material_index = 0

    # --- Step 2: Copy real spherical rigged eyeballs (and recessed teeth/mouth) from DoorPorterFace ---
    bm_dp = bmesh.new()
    bm_dp.from_mesh(eye_donor.data)
    bm_dp.verts.ensure_lookup_table()
    bm_dp.faces.ensure_lookup_table()
    dp_uv = bm_dp.loops.layers.uv.verify()
    dp_vg_names = [vg.name for vg in eye_donor.vertex_groups]

    # Map each donor vert to its dominant VG name
    dp_v_weights: list[list[tuple[str, float]]] = []
    dp_dom: list[str] = []
    for vi in range(len(bm_dp.verts)):
        wl = [(dp_vg_names[g.group], g.weight) for g in eye_donor.data.vertices[vi].groups if g.weight > 1e-4]
        dp_v_weights.append(wl)
        dp_dom.append(max(wl, key=lambda kv: kv[1])[0] if wl else "")

    # Copy eyeballs (PorterLeftEye, PorterRightEye) at natural anatomical scale (0.98x), RECESSED inside the eye sockets
    # BEHIND Porter face's sculpted heavy upper & lower eyelids (ZERO bulging!)
    le_bone_c = bone_world_pos(arm, "PorterLeftEye")
    re_bone_c = bone_world_pos(arm, "PorterRightEye")
    vert_map: dict[int, bmesh.types.BMVert] = {}
    for f in bm_dp.faces:
        doms = [dp_dom[v.index] for v in f.verts]
        is_left_eye = all(d == "PorterLeftEye" for d in doms)
        is_right_eye = all(d == "PorterRightEye" for d in doms)
        if not (is_left_eye or is_right_eye):
            continue

        eye_pivot = le_bone_c if is_left_eye else re_bone_c
        # Recess both globes cleanly behind the eyelids (eyelid front sits at y=-0.109, cornea front at y=-0.102!)
        eye_shift = Vector((+0.0032, +0.0008, +0.0002)) if is_left_eye else Vector((-0.0042, -0.0018, -0.0005))
        new_verts_f = []
        for v in f.verts:
            nv = vert_map.get(v.index)
            if nv is None:
                wp = mat_w @ v.co
                wp = eye_pivot + (wp - eye_pivot) * 0.98 + eye_shift
                nv = bm.verts.new(wp)
                dvert = nv[deform_layer]
                for gn, gw in dp_v_weights[v.index]:
                    if gn in vg_by_name:
                        dvert[vg_by_name[gn]] = gw
                vert_map[v.index] = nv
            new_verts_f.append(nv)

        try:
            nf = bm.faces.new(new_verts_f)
        except ValueError:
            continue
        nf.smooth = True
        nf.material_index = 1
        # Linearly remap DoorPorterFace's exact authored eyeball UVs onto our 512x512 eye atlas!
        # Right eye: u in [0.807..0.895], v in [0.104..0.278] -> [0.0..0.5], [0.0..1.0]
        # Left eye:  u in [0.905..0.993], v in [0.104..0.278] -> [0.5..1.0], [0.0..1.0]
        for lp_new, lp_old in zip(nf.loops, f.loops):
            ou, ov = lp_old[dp_uv].uv.x, lp_old[dp_uv].uv.y
            if is_right_eye:
                nu = ((ou - 0.807) / (0.895 - 0.807)) * 0.50
            else:
                nu = 0.50 + ((ou - 0.905) / (0.993 - 0.905)) * 0.50
            nv_uv = (ov - 0.104) / (0.278 - 0.104)
            lp_new[uv_layer].uv = (max(0.005, min(0.995, nu)), max(0.005, min(0.995, nv_uv)))

    # Also copy dark recessed mouth cavity & subtle upper teeth behind parted lips
    # Find small mouth islands in bm_dp (z in 1.622..1.648, y < -0.075, NOT main head)
    dp_visited = set()
    for v in bm_dp.verts:
        if v.index in dp_visited:
            continue
        comp = []
        stack = [v]
        dp_visited.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in dp_visited:
                    dp_visited.add(o.index)
                    stack.append(o)
        if len(comp) > 300:
            continue
        wps = [mat_w @ x.co for x in comp]
        zs = [p.z for p in wps]
        ys = [p.y for p in wps]
        if min(zs) >= 1.620 and max(zs) <= 1.652 and min(ys) < -0.085:
            comp_set = set(comp)
            m_map: dict[int, bmesh.types.BMVert] = {}
            is_tooth_island = (len(comp) == 50)
            for f in bm_dp.faces:
                if not all(x in comp_set for x in f.verts):
                    continue
                nvf = []
                for x in f.verts:
                    nv = m_map.get(x.index)
                    if nv is None:
                        # Recess teeth 2mm backward (+Y) so they sit naturally inside parted lips
                        wp = (mat_w @ x.co) + Vector((0.0, +0.0025, 0.001))
                        nv = bm.verts.new(wp)
                        dvert = nv[deform_layer]
                        for gn, gw in dp_v_weights[x.index]:
                            if gn in vg_by_name:
                                dvert[vg_by_name[gn]] = gw
                        m_map[x.index] = nv
                    nvf.append(nv)
                try:
                    nf = bm.faces.new(nvf)
                except ValueError:
                    continue
                nf.smooth = True
                nf.material_index = 2
                for lp in nf.loops:
                    lp[uv_layer].uv = (0.5, 0.22 if is_tooth_island else 0.78)

    bm_dp.free()

    # IMPORTANT: Append material slots BEFORE bm.to_mesh() so face material_index 0/1/2 are preserved!
    ob.data.materials.clear()
    ob.data.materials.append(skin_mat)
    ob.data.materials.append(eye_mat)
    ob.data.materials.append(mouth_mat)

    # Convert back to arm local space & write mesh
    bmesh.ops.transform(bm, matrix=inv_w, verts=bm.verts)
    bm.to_mesh(ob.data)
    bm.free()

    mod = ob.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm
    return ob


# ---------------------------------------------------------------------------
# 2. Natural Seamless Damp Thinning Cropped Hair (Zero Bowl-Cut Shelf!)
# ---------------------------------------------------------------------------

def synthesize_hair_material() -> bpy.types.Material:
    h, w = 512, 512
    strand = fbm(h, w, 14, 110, 4, seed=601)
    clump = fbm(h, w, 8, 32, 3, seed=613)
    shade = 0.55 * strand + 0.45 * clump
    albedo = np.stack([
        0.026 + 0.034 * shade,
        0.022 + 0.029 * shade,
        0.019 + 0.024 * shade,
    ], axis=-1)
    rough = np.clip(0.68 - 0.12 * clump, 0.50, 0.82).astype(np.float32)
    nor = height_to_normal(shade, strength=2.2)
    return build_pbr_mat(
        "Custodian_Hair",
        albedo=np.clip(albedo, 0.0, 1.0),
        roughness=rough,
        metallic=0.0,
        normal_rgb=nor,
        specular_ior=0.32,
        normal_strength=0.95,
    )


def build_hair_mesh(
    arm: bpy.types.Object,
    head_ob: bpy.types.Object,
    hair_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build a dense, smooth parametric short-hair dome shrinkwrapped directly onto the head scan!
    Zero jagged polygon teeth on the forehead, seamless receding temples & tapered nape."""
    # Create a temporary world-space copy of head_ob's scalp (mat 0 only) as Shrinkwrap target
    mat_w = arm.matrix_world
    bm_tgt = bmesh.new()
    bm_tgt.from_mesh(head_ob.data)
    bmesh.ops.transform(bm_tgt, matrix=mat_w, verts=bm_tgt.verts)
    del_f = [f for f in bm_tgt.faces if f.material_index != 0 or f.calc_center_median().z < 1.60]
    if del_f:
        bmesh.ops.delete(bm_tgt, geom=del_f, context="FACES")
    tgt_mesh = bpy.data.meshes.new("_HairTargetTmp")
    bm_tgt.to_mesh(tgt_mesh)
    bm_tgt.free()
    tgt_ob = bpy.data.objects.new("_HairTargetTmp", tgt_mesh)
    bpy.context.scene.collection.objects.link(tgt_ob)

    # Build smooth dense 48x18 parametric cap centered on cranium (0, -0.006, 1.715)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    cx, cy, cz = 0.0, -0.006, 1.715
    n_az, n_el = 48, 16
    rings: list[list[bmesh.types.BMVert]] = []
    vert_meta: list[tuple[float, float, float]] = []  # (t_el, az, front)

    for ie in range(n_el):
        t_el = ie / (n_el - 1)  # 0 top crown, 1 smooth curved hairline edge
        ring = []
        for ia in range(n_az):
            az = (ia / n_az) * math.tau
            front = max(0.0, -math.sin(az))
            back = max(0.0, math.sin(az))
            side = abs(math.cos(az))
            d_front = abs(((az + math.pi * 0.5 + math.pi) % math.tau) - math.pi)
            # Smooth analytical receding-temple hairline framing the forehead cleanly (matching 03-infected-character-sheet.png!)
            temple = math.exp(-0.5 * ((d_front - 0.54) / 0.24) ** 2)
            wisp = 0.018 * math.sin(az * 7.0 + 0.4) + 0.012 * math.cos(az * 13.0)
            el_min = 0.34 * front + 0.14 * temple - 0.56 * back + 0.08 * side + wisp * (0.4 + 0.6 * front)
            el = math.pi * 0.495 * (1.0 - t_el) + el_min * t_el
            r_init = 0.135
            pos = Vector((
                cx + math.cos(az) * math.cos(el) * r_init,
                cy + math.sin(az) * math.cos(el) * r_init,
                cz + math.sin(el) * r_init,
            ))
            ring.append(bm.verts.new(pos))
            vert_meta.append((t_el, az, front))
        rings.append(ring)

    top_v = bm.verts.new(Vector((cx, cy, cz + 0.135)))
    vert_meta.append((0.0, 0.0, 0.0))
    for ia in range(n_az):
        ia2 = (ia + 1) % n_az
        f = bm.faces.new((top_v, rings[0][ia], rings[0][ia2]))
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (ia / n_az, 0.98)
    for ie in range(n_el - 1):
        for ia in range(n_az):
            ia2 = (ia + 1) % n_az
            f = bm.faces.new((rings[ie][ia], rings[ie + 1][ia], rings[ie + 1][ia2], rings[ie][ia2]))
            f.smooth = True
            u0, u1 = ia / n_az, (ia + 1) / n_az
            v0, v1 = 1.0 - ie / n_el, 1.0 - (ie + 1) / n_el
            for lp, uv in zip(f.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                lp[uv_layer].uv = uv

    mesh = bpy.data.meshes.new("Custodian_Hair")
    mesh.materials.append(hair_mat)
    bm.to_mesh(mesh)
    bm.free()
    ob = bpy.data.objects.new("Custodian_Hair", mesh)
    bpy.context.scene.collection.objects.link(ob)

    # Shrinkwrap onto exact head scan surface, then displace outward along exact normals with feathered hairline!
    sw = ob.modifiers.new("Shrinkwrap", "SHRINKWRAP")
    sw.wrap_method = "NEAREST_SURFACEPOINT"
    sw.wrap_mode = "ON_SURFACE"
    sw.target = tgt_ob
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.modifier_apply(modifier=sw.name)
    bpy.data.objects.remove(tgt_ob, do_unlink=True)
    bpy.data.meshes.remove(tgt_mesh, do_unlink=True)

    # Apply smooth tapered damp hair thickness along normals (0mm feathered rim -> +5.5mm crown!)
    bm2 = bmesh.new()
    bm2.from_mesh(ob.data)
    bm2.normal_update()
    for vi, v in enumerate(bm2.verts):
        t_el, az, front = vert_meta[vi]
        # Feather smoothly down to -0.6mm inside scalp at hairline rim (t_el=1.0) so ZERO hard polygon step!
        feather = float(smoothstep(1.0, 0.78, t_el))
        crown = 1.0 - 0.35 * t_el
        clump = 0.0012 * math.sin(az * 14.0 + t_el * 8.0) + 0.0008 * math.cos(az * 23.0 - t_el * 12.0)
        lift = -0.0006 + (0.0056 * crown * (1.0 - 0.25 * front) + clump + 0.0006) * feather
        v.co += v.normal * lift
    bmesh.ops.transform(bm2, matrix=arm.matrix_world.inverted(), verts=bm2.verts)
    bmesh.ops.recalc_face_normals(bm2, faces=bm2.faces)
    bm2.to_mesh(ob.data)
    bm2.free()

    ob.parent = arm
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)
    vg = ob.vertex_groups.new(name="Head")
    vg.add(list(range(len(ob.data.vertices))), 1.0, "REPLACE")
    mod = ob.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return ob


# ---------------------------------------------------------------------------
# 3. Fine Matte Cotton-Twill Coverall & Weathered Reflective Safety Tape PBR
# ---------------------------------------------------------------------------

def load_tiled_cc0_fabric(h: int, w: int, tile_n: int = 3) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Load real Poly Haven CC0 scanned fabric maps from assets/quarters-furnishings/linen-*.webp and tile cleanly."""
    qdir = ROOT / "assets/quarters-furnishings"
    img_c = bpy.data.images.load(str(qdir / "linen-color.webp"))
    img_n = bpy.data.images.load(str(qdir / "linen-normal.webp"))
    img_n.colorspace_settings.name = "Non-Color"
    img_r = bpy.data.images.load(str(qdir / "linen-rough.webp"))
    img_r.colorspace_settings.name = "Non-Color"

    col = read_image_rgb(img_c)
    nor = read_image_rgb(img_n)
    rgh = read_image_rgb(img_r)[..., 0]

    for im in (img_c, img_n, img_r):
        bpy.data.images.remove(im)

    # Tile tile_n x tile_n and resize cleanly to (h, w)
    tw, th = max(1, w // tile_n), max(1, h // tile_n)
    c_t = np.tile(resize_bilinear(col, th, tw), (tile_n + 1, tile_n + 1, 1))[:h, :w]
    n_t = np.tile(resize_bilinear(nor, th, tw), (tile_n + 1, tile_n + 1, 1))[:h, :w]
    r_t = np.tile(resize_bilinear(rgh, th, tw), (tile_n + 1, tile_n + 1))[:h, :w]
    return c_t.astype(np.float32), n_t.astype(np.float32), r_t.astype(np.float32)


def synthesize_coverall_materials() -> tuple[bpy.types.Material, bpy.types.Material, bpy.types.Material]:
    """Photorealistic heavy damp institutional workwear using real CC0 Poly Haven scanned cloth + sculpted wrinkle maps."""
    h, w = 1536, 1536
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = 1.0 - yy / float(h)  # Blender UV v: 0 bottom, 1 top

    # Real photographed CC0 woven cloth albedo, high-freq normal, and roughness!
    fab_col, fab_nor, fab_rgh = load_tiled_cc0_fabric(h, w, tile_n=4)
    fab_lum = 0.299 * fab_col[..., 0] + 0.587 * fab_col[..., 1] + 0.114 * fab_col[..., 2]
    fab_grain = fab_lum / max(float(np.mean(fab_lum)), 0.1)  # centered around 1.0

    cloth_var = fbm(h, w, 16, 16, 5, seed=801)
    grime_macro = fbm(h, w, 8, 8, 5, seed=811)
    grime_micro = fbm(h, w, 36, 36, 4, seed=821)

    # Rich multi-scale anisotropic cloth wrinkle height field (diagonal tension folds, elbow/knee creases, waist gathers!)
    wrinkle_diag1 = fbm(h, w, 10, 26, 4, seed=831)
    wrinkle_diag2 = fbm(h, w, 24, 10, 4, seed=837)
    wrinkle_fine = fbm(h, w, 42, 42, 3, seed=843)
    # Sharp fabric crease valleys (abs(noise - 0.5)) give authentic folded workwear light response under raking flash!
    crease_ridges = 1.0 - np.abs(wrinkle_diag1 * 2.0 - 1.0)
    crease_ridges2 = 1.0 - np.abs(wrinkle_diag2 * 2.0 - 1.0)
    # Stronger creases at elbows, knees, waist, and ankle cuffs!
    in_torso = (u <= 0.505) & (v >= 0.455)
    elbow_z = np.exp(-0.5 * ((v - 0.59) / 0.065) ** 2) * (u > 0.51) * (v > 0.45) * (v < 0.78)
    knee_z = np.exp(-0.5 * ((v - 0.225) / 0.080) ** 2) * (v < 0.44)
    waist_z = np.exp(-0.5 * ((v - 0.67) / 0.055) ** 2) * in_torso
    cuff_z = smoothstep(0.14, 0.02, v) * (v < 0.44)
    wrinkle_amp = 0.48 + 0.75 * elbow_z + 0.85 * knee_z + 0.60 * waist_z + 0.70 * cuff_z
    wrinkle_h = (0.52 * crease_ridges + 0.34 * crease_ridges2 + 0.14 * wrinkle_fine) * wrinkle_amp

    # Rich weathered dark institutional slate-charcoal cotton dyed over real woven cloth grain!
    base_col = np.stack([
        (0.128 + 0.026 * cloth_var) * (0.78 + 0.26 * fab_grain),
        (0.144 + 0.030 * cloth_var) * (0.78 + 0.26 * fab_grain),
        (0.160 + 0.034 * cloth_var) * (0.78 + 0.26 * fab_grain),
    ], axis=-1)
    # Darken cloth wrinkle troughs slightly for crisp bodycam readability
    base_col *= (0.80 + 0.28 * np.clip(wrinkle_h, 0.0, 1.2)[..., None])

    # Keep the chest strips between the pocket flaps and folded collar so
    # the layered fabric cannot break them into high-contrast triangles.
    tape = np.zeros((h, w), dtype=np.float32)
    tape[in_torso & (v >= 0.646) & (v <= 0.692)] = 1.0
    vert_straps = in_torso & (
        ((u >= 0.175) & (u <= 0.205))
        | ((u >= 0.295) & (u <= 0.325))
        | ((u >= 0.068) & (u <= 0.098))
        | ((u >= 0.402) & (u <= 0.432))
    )
    tape[vert_straps] = (
        smoothstep(0.864, 0.875, v[vert_straps])
        * (1.0 - smoothstep(0.910, 0.922, v[vert_straps]))
    )
    tape[(u >= 0.51) & (v >= 0.615) & (v <= 0.658)] = 1.0
    tape[(v >= 0.095) & (v <= 0.145)] = 1.0

    tape_wear = smoothstep(0.22, 0.78, fbm(h, w, 20, 20, 4, seed=841))
    tape_dirt = smoothstep(0.46, 0.80, grime_micro)
    tape_alpha = np.clip(tape * (0.88 - 0.28 * tape_dirt), 0.0, 1.0)
    tape_col = np.stack([
        (0.49 - 0.14 * tape_wear - 0.11 * grime_macro) * (0.85 + 0.18 * fab_grain),
        (0.50 - 0.14 * tape_wear - 0.11 * grime_macro) * (0.85 + 0.18 * fab_grain),
        (0.47 - 0.15 * tape_wear - 0.10 * grime_macro) * (0.85 + 0.18 * fab_grain),
    ], axis=-1)
    albedo = base_col * (1.0 - tape_alpha[..., None]) + tape_col * tape_alpha[..., None]

    # Double-needle stitched garment seams & belt loops (front placket stops cleanly at waist belt!)
    seam = np.zeros((h, w), dtype=np.float32)
    seam += smoothstep(0.0028, 0.0008, np.abs(u - 0.239)) * in_torso * (v >= 0.69) * (v <= 0.89)
    seam += smoothstep(0.0028, 0.0008, np.abs(u - 0.261)) * in_torso * (v >= 0.69) * (v <= 0.89)
    seam += smoothstep(0.0032, 0.0008, np.abs(v - 0.642)) * in_torso
    seam += smoothstep(0.0032, 0.0008, np.abs(v - 0.696)) * in_torso
    for su in (0.14, 0.36, 0.64, 0.86):
        seam += smoothstep(0.0025, 0.0008, np.abs(u - su)) * (v < 0.44)
    seam = np.clip(seam, 0.0, 1.0)
    albedo *= (1.0 - 0.20 * seam[..., None])

    # Grounded concrete dust, oil stains, dried grime & damp lower-hem mud (gives rich tonal breakup!)
    hem_mud = smoothstep(0.12, 0.02, v) * (v < 0.44)
    sweat_dark = smoothstep(0.42, 0.78, grime_macro) * (in_torso * smoothstep(0.68, 0.92, v) * 0.42 + elbow_z * 0.36)
    dust_col = np.array([0.27, 0.26, 0.23], dtype=np.float32)
    mud_col = np.array([0.082, 0.070, 0.056], dtype=np.float32)
    oil_col = np.array([0.055, 0.052, 0.048], dtype=np.float32)

    dust_w = np.clip(knee_z * grime_macro * 0.60 + grime_micro * 0.14, 0.0, 0.58)
    mud_w = np.clip(hem_mud * (0.45 + 0.55 * grime_micro) * 0.72, 0.0, 0.68)
    oil_w = np.clip((elbow_z * 0.40 + smoothstep(0.60, 0.84, grime_macro) * 0.30) * grime_micro, 0.0, 0.48)

    albedo = albedo * (1.0 - dust_w[..., None]) + dust_col * dust_w[..., None]
    albedo = albedo * (1.0 - mud_w[..., None]) + mud_col * mud_w[..., None]
    albedo = albedo * (1.0 - oil_w[..., None]) + oil_col * oil_w[..., None]
    albedo *= (1.0 - 0.24 * sweat_dark[..., None])

    # Real scanned fabric roughness modulated by damp sweat/oil patches & satin-matte weathered reflective tape!
    cloth_rough = (0.78 + 0.18 * fab_rgh) - 0.14 * sweat_dark - 0.12 * oil_w + 0.06 * dust_w
    tape_rough = 0.44 + 0.18 * tape_wear + 0.16 * tape_dirt
    rough = np.clip(cloth_rough * (1.0 - tape_alpha) + tape_rough * tape_alpha, 0.36, 0.97).astype(np.float32)
    metallic = (0.05 * tape_alpha).astype(np.float32)

    # Combine REAL CC0 Poly Haven woven cloth normal map + bold sculpted cloth wrinkle normal map!
    wrinkle_nor = height_to_normal(resize_bilinear(wrinkle_h + 0.18 * tape_alpha - 0.22 * seam, 1024, 1024), strength=4.2)
    fab_nor_1k = resize_bilinear(fab_nor, 1024, 1024)
    nw = wrinkle_nor * 2.0 - 1.0
    nf = fab_nor_1k * 2.0 - 1.0
    n_comb = np.stack([
        nw[..., 0] * 0.85 + nf[..., 0] * 0.65,
        nw[..., 1] * 0.85 + nf[..., 1] * 0.65,
        np.maximum(0.25, nw[..., 2] * nf[..., 2]),
    ], axis=-1)
    n_len = np.sqrt(np.sum(n_comb * n_comb, axis=-1, keepdims=True) + 1e-8)
    nor_1k = np.clip((n_comb / n_len) * 0.5 + 0.5, 0.0, 1.0).astype(np.float32)

    ao = np.clip(0.76 + 0.24 * np.clip(wrinkle_h, 0.0, 1.0) - 0.22 * seam - 0.15 * mud_w, 0.45, 1.0).astype(np.float32)

    coverall_mat = build_pbr_mat(
        "Custodian_Coverall",
        albedo=np.clip(albedo, 0.0, 1.0).astype(np.float32),
        roughness=rough,
        metallic=metallic,
        normal_rgb=nor_1k,
        ao=ao,
        specular_ior=0.42,
        normal_strength=1.25,
        orm_size=1024,
    )

    # --- Undershirt Material (dirty ribbed muted grey-brown cotton) ---
    uh, uw = 256, 256
    uy, ux = np.mgrid[0:uh, 0:uw].astype(np.float32)
    rib = 0.5 + 0.5 * np.sin(ux * 2.2)
    u_noise = fbm(uh, uw, 8, 8, 4, seed=863)
    u_alb = np.stack([
        0.21 + 0.05 * u_noise + 0.015 * rib,
        0.195 + 0.045 * u_noise + 0.014 * rib,
        0.180 + 0.040 * u_noise + 0.012 * rib,
    ], axis=-1)
    u_rough = np.clip(0.88 + 0.07 * u_noise, 0.76, 0.96).astype(np.float32)
    u_nor = height_to_normal(0.4 * rib + 0.6 * u_noise, strength=1.4)
    undershirt_mat = build_pbr_mat(
        "Custodian_Undershirt",
        albedo=np.clip(u_alb, 0.0, 1.0),
        roughness=u_rough,
        metallic=0.0,
        normal_rgb=u_nor,
        specular_ior=0.32,
    )

    # --- Boots & Lanyard Props Material (1024x1024 atlas) ---
    ph, pw = 1024, 1024
    py, px = np.mgrid[0:ph, 0:pw].astype(np.float32)
    pu = px / float(pw)
    pv = 1.0 - py / float(ph)
    pn1 = fbm(ph, pw, 12, 12, 5, seed=907)
    pn2 = fbm(ph, pw, 40, 40, 4, seed=919)
    p_alb = np.zeros((ph, pw, 3), dtype=np.float32)
    p_rough = np.full((ph, pw), 0.74, dtype=np.float32)
    p_met = np.zeros((ph, pw), dtype=np.float32)
    p_h = pn2 * 0.5 + pn1 * 0.5

    in_boot_leather = (pu < 0.5) & (pv >= 0.24)
    scuff = smoothstep(0.50, 0.78, pn1)
    boot_col = np.stack([
        0.155 + 0.085 * scuff + 0.03 * pn2,
        0.132 + 0.070 * scuff + 0.025 * pn2,
        0.105 + 0.055 * scuff + 0.020 * pn2,
    ], axis=-1)
    boot_mud = smoothstep(0.40, 0.25, pv) * (0.45 + 0.55 * pn2)
    boot_col = boot_col * (1.0 - 0.50 * boot_mud[..., None]) + np.array([0.09, 0.08, 0.068]) * (0.50 * boot_mud[..., None])
    p_alb[in_boot_leather] = boot_col[in_boot_leather]
    p_rough[in_boot_leather] = np.clip(0.56 + 0.28 * scuff + 0.14 * boot_mud, 0.40, 0.94)[in_boot_leather]

    in_sole = (pu < 0.5) & (pv < 0.24)
    p_alb[in_sole] = np.stack([0.058 + 0.03 * pn2, 0.055 + 0.028 * pn2, 0.050 + 0.024 * pn2], axis=-1)[in_sole]
    p_rough[in_sole] = np.clip(0.80 + 0.12 * pn2, 0.68, 0.95)[in_sole]

    in_strap = (pu >= 0.5) & (pu < 0.85) & (pv < 0.5)
    p_alb[in_strap] = (np.array([0.08, 0.085, 0.092], dtype=np.float32) * (0.85 + 0.25 * pn2[..., None]))[in_strap]
    p_rough[in_strap] = 0.88

    in_metal = (pu >= 0.85) & (pv < 0.5)
    p_alb[in_metal] = (np.array([0.38, 0.39, 0.40], dtype=np.float32) * (0.75 + 0.35 * pn2[..., None]))[in_metal]
    p_rough[in_metal] = 0.34
    p_met[in_metal] = 0.82

    in_card = (pu >= 0.5) & (pv >= 0.5)
    cu = (pu - 0.5) * 2.0
    cv = (pv - 0.5) * 2.0
    card_col = np.full((ph, pw, 3), [0.56, 0.54, 0.48], dtype=np.float32)
    header = in_card & (cv > 0.78) & (cv < 0.94) & (cu > 0.06) & (cu < 0.94)
    card_col[header] = np.array([0.14, 0.18, 0.22], dtype=np.float32)
    photo = in_card & (cu > 0.10) & (cu < 0.40) & (cv > 0.22) & (cv < 0.70)
    card_col[photo] = (np.array([0.24, 0.23, 0.22], dtype=np.float32) * (0.65 + 0.55 * pn1[..., None]))[photo]
    for bv in (0.62, 0.52, 0.42, 0.32):
        bar = in_card & (cu > 0.46) & (cu < 0.86) & (np.abs(cv - bv) < 0.022)
        card_col[bar] = np.array([0.22, 0.22, 0.21], dtype=np.float32)
    border = in_card & ((cu < 0.06) | (cu > 0.94) | (cv < 0.06) | (cv > 0.94))
    card_col[border] = np.array([0.28, 0.29, 0.30], dtype=np.float32)
    card_col *= (0.72 + 0.32 * pn1[..., None])
    p_alb[in_card] = np.clip(card_col[in_card], 0.0, 1.0)
    p_rough[in_card] = np.clip(0.24 + 0.26 * pn2, 0.18, 0.55)[in_card]

    props_nor = height_to_normal(resize_bilinear(p_h, 512, 512), strength=1.8)
    props_mat = build_pbr_mat(
        "Custodian_Boots_Props",
        albedo=np.clip(p_alb, 0.0, 1.0),
        roughness=p_rough,
        metallic=p_met,
        normal_rgb=props_nor,
        specular_ior=0.48,
        orm_size=512,
    )

    return coverall_mat, undershirt_mat, props_mat


# ---------------------------------------------------------------------------
# 4. Voxel-Remeshed Continuous Draped Custodian Coverall (ZERO Seams/Shelves!)
# ---------------------------------------------------------------------------

def add_ellipsoid_limb_chain(
    bm: bmesh.types.BMesh,
    stations: list[tuple[Vector, float, float]],
    n_rad: int = 20,
    cap_ends: bool = True,
) -> None:
    """Create a closed smooth anatomical tube along stations [(pos, rx, ry), ...] in world space."""
    rings = []
    for i, (p, rx, ry) in enumerate(stations):
        if i == 0:
            tang = (stations[1][0] - p).normalized()
        elif i == len(stations) - 1:
            tang = (p - stations[-2][0]).normalized()
        else:
            tang = (stations[i + 1][0] - stations[i - 1][0]).normalized()

        ref = Vector((0.0, -1.0, 0.0))
        if abs(tang.dot(ref)) > 0.92:
            ref = Vector((1.0, 0.0, 0.0))
        u_ax = tang.cross(ref).normalized()
        v_ax = u_ax.cross(tang).normalized()
        if v_ax.y > 0:
            v_ax.negate()
            u_ax.negate()

        ring = []
        for k in range(n_rad):
            ang = (k / n_rad) * math.tau
            pt = p + u_ax * (math.cos(ang) * rx) + v_ax * (math.sin(ang) * ry)
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for k in range(n_rad):
            k2 = (k + 1) % n_rad
            bm.faces.new((rings[i][k], rings[i + 1][k], rings[i + 1][k2], rings[i][k2]))
    if cap_ends:
        c0 = bm.verts.new(stations[0][0])
        c1 = bm.verts.new(stations[-1][0])
        for k in range(n_rad):
            k2 = (k + 1) % n_rad
            bm.faces.new((c0, rings[0][k2], rings[0][k]))
            bm.faces.new((c1, rings[-1][k], rings[-1][k2]))


def build_unified_coverall(
    arm: bpy.types.Object,
    coverall_mat: bpy.types.Material,
    undershirt_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build ONE seamless, voxel-remeshed, organically folded custodian coverall + collar + pockets + undershirt."""
    # Landmark positions
    p_hips = bone_world_pos(arm, "Hips")
    p_sp1 = bone_world_pos(arm, "Spine1")
    p_sp2 = bone_world_pos(arm, "Spine2")
    p_sp3 = bone_world_pos(arm, "Spine3")
    p_neck = bone_world_pos(arm, "Neck")

    p_lsh = bone_world_pos(arm, "LeftShoulder")
    p_rsh = bone_world_pos(arm, "RightShoulder")
    p_larm = bone_world_pos(arm, "LeftArm")
    p_rarm = bone_world_pos(arm, "RightArm")
    p_lfore = bone_world_pos(arm, "LeftForeArm")
    p_rfore = bone_world_pos(arm, "RightForeArm")
    p_lhand = bone_world_pos(arm, "LeftHand")
    p_rhand = bone_world_pos(arm, "RightHand")

    p_lup = bone_world_pos(arm, "LeftUpLeg")
    p_rup = bone_world_pos(arm, "RightUpLeg")
    p_lleg = bone_world_pos(arm, "LeftLeg")
    p_rleg = bone_world_pos(arm, "RightLeg")
    p_lfoot = bone_world_pos(arm, "LeftFoot")
    p_rfoot = bone_world_pos(arm, "RightFoot")

    # --- Step 1: Build watertight blocking hull (Torso + Deltoid Yoke + Arms + Pelvis/Glutes + Legs) ---
    bm = bmesh.new()

    # Torso & Pelvis core (anatomical squircle rings from crotch z=0.69 to collarbone yoke z=1.505)
    torso_prof = [
        (0.685, +0.000, 0.145, 0.100, 0.115),  # pelvic base / crotch bridge
        (0.750, -0.004, 0.188, 0.122, 0.140),  # lower hips / glutes
        (0.820, -0.004, 0.194, 0.126, 0.138),  # hip crest (wider than upper thighs -> ZERO hip shelf!)
        (0.900, +0.004, 0.184, 0.122, 0.128),  # lower waist
        (0.985, +0.016, 0.172, 0.118, 0.118),  # waist seam (natural slight taper)
        (1.040, +0.022, 0.184, 0.129, 0.126),  # bloused upper waist gather
        (1.130, +0.034, 0.192, 0.132, 0.132),  # ribcage
        (1.230, +0.044, 0.204, 0.140, 0.138),  # chest
        (1.335, +0.048, 0.208, 0.140, 0.136),  # upper chest / pecs
        (1.415, +0.040, 0.202, 0.122, 0.124),  # natural sloped shoulders (NOT football pads!)
        (1.472, +0.032, 0.155, 0.095, 0.104),  # trapezius slope
        (1.504, +0.024, 0.098, 0.078, 0.084),  # neck root
    ]
    n_t = 32
    t_rings = []
    for z, cy, rx, ryf, ryb in torso_prof:
        ring = []
        for k in range(n_t):
            ang = (k / n_t) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            ry = ryf if sa < 0 else ryb
            sq = 1.0 + 0.08 * (ca * ca * sa * sa * 4.0)
            ring.append(bm.verts.new(Vector((ca * rx * sq, cy + sa * ry * sq, z))))
        t_rings.append(ring)
    for ri in range(len(t_rings) - 1):
        for k in range(n_t):
            k2 = (k + 1) % n_t
            bm.faces.new((t_rings[ri][k], t_rings[ri][k2], t_rings[ri + 1][k2], t_rings[ri + 1][k]))
    # Cap bottom & top so mesh is 100% watertight for voxel remesh
    cb = bm.verts.new(Vector((0.0, 0.0, 0.680)))
    ct = bm.verts.new(Vector((0.0, 0.026, 1.508)))
    for k in range(n_t):
        k2 = (k + 1) % n_t
        bm.faces.new((cb, t_rings[0][k2], t_rings[0][k]))
        bm.faces.new((ct, t_rings[-1][k], t_rings[-1][k2]))

    # Smooth deltoid shoulder spheres bridging Torso -> Upper Arm seamlessly (ZERO sticking-out tubes!)
    for side_sign, p_ar, p_fo, p_ha in [
        (+1.0, p_larm, p_lfore, p_lhand),
        (-1.0, p_rarm, p_rfore, p_rhand),
    ]:
        # Smooth rounded slumped deltoid cap (natural tired night-shift posture!)
        deltoid_c = Vector((side_sign * 0.184, p_ar.y + 0.015, p_ar.z - 0.056))
        ret_s = bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        bmesh.ops.transform(
            bm,
            matrix=Matrix.Translation(deltoid_c) @ Matrix.Diagonal((0.078, 0.088, 0.074, 1.0)),
            verts=ret_s["verts"],
        )
    # Sleeve chain starting INSIDE deltoid_c down to crisp forearm cuff (1.6cm proximal to wrist joint!)
        p_cuff = p_ha.lerp(p_fo, 0.075)
        add_ellipsoid_limb_chain(
            bm,
            [
                (deltoid_c + Vector((-side_sign * 0.014, 0.0, -0.010)), 0.074, 0.076),
                (p_ar.lerp(p_fo, 0.28) + Vector((0.0, 0.005, -0.01)), 0.071, 0.072),
                (p_ar.lerp(p_fo, 0.62), 0.066, 0.067),
                (p_fo, 0.064, 0.064),
                (p_fo.lerp(p_cuff, 0.58), 0.056, 0.055),
                (p_cuff, 0.048, 0.046),
            ],
            n_rad=20,
            cap_ends=True,
        )

    # Trouser legs starting INSIDE pelvis/hips (ZERO hip shelf!) down to stacked boot cuff (z ~ 0.068)
    for side_sign, p_up, p_lg, p_ft in [
        (+1.0, p_lup, p_lleg, p_lfoot),
        (-1.0, p_rup, p_rleg, p_rfoot),
    ]:
        p_hip_in = Vector((side_sign * 0.102, p_up.y + 0.002, 0.805))
        p_hem = Vector((p_ft.x, p_ft.y - 0.014, 0.072))
        add_ellipsoid_limb_chain(
            bm,
            [
                (p_hip_in, 0.096, 0.108),
                (p_up.lerp(p_lg, 0.22) + Vector((-side_sign * 0.008, 0.0, 0.0)), 0.102, 0.108),
                (p_up.lerp(p_lg, 0.58), 0.094, 0.098),
                (p_lg, 0.087, 0.091),
                (p_lg.lerp(p_hem, 0.52), 0.084, 0.087),
                (p_lg.lerp(p_hem, 0.86), 0.086, 0.089),  # slight fabric pooling above boot!
                (p_hem, 0.078, 0.082),
            ],
            n_rad=22,
            cap_ends=True,
        )

    # Create temporary world-space object for Voxel Remesh + Smooth + Sculpted Cloth Folds!
    cov_mesh = bpy.data.meshes.new("Custodian_Coverall")
    bm.to_mesh(cov_mesh)
    bm.free()
    cov_ob = bpy.data.objects.new("Custodian_Coverall", cov_mesh)
    bpy.context.scene.collection.objects.link(cov_ob)

    # Voxel Remesh fuses Torso + Shoulders + Sleeves + Hips + Trousers into ONE 100% seamless organic garment!
    # Decimate cleanly to ~7.5k tris so total character stays right inside the 14k-22k commercial budget!
    voxel_remesh_and_smooth(cov_ob, voxel_size=0.010, smooth_iterations=10, smooth_factor=0.55, decimate_ratio=0.12)

    # --- Step 2: Open ONLY top neck hole (hidden inside collar!) & sculpt natural subtle cloth folds! ---
    bm = bmesh.new()
    bm.from_mesh(cov_ob.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Delete ONLY the top neck opening completely hidden behind the folded shirt collar,
    # and smoothly recess the collar-seat & V-neck vertices inward so NOTHING pokes through the collar!
    cut_faces = []
    for f in bm.faces:
        c = f.calc_center_median()
        if c.z > 1.460 and math.hypot(c.x, c.y - 0.018) < 0.095:
            cut_faces.append(f)
    if cut_faces:
        bmesh.ops.delete(bm, geom=cut_faces, context="FACES")

    for v in bm.verts:
        p = v.co
        if p.y < -0.02 and p.z > 1.385 and abs(p.x) < 0.088:
            v_w = float(smoothstep(1.385 + abs(p.x) * 1.3, 1.455 + abs(p.x) * 1.3, p.z))
            v.co.y += 0.030 * v_w
            v.co.z -= 0.012 * v_w

    # Sculpt subtle, organic cloth folds & creases (NO Michelin-man horizontal rings!)
    bm.normal_update()
    for v in bm.verts:
        p = v.co
        n = v.normal
        in_arm = abs(p.x) > 0.215 and p.z > 0.85
        in_leg = p.z < 0.78
        in_torso = not in_arm and not in_leg

        disp = 0.0
        if in_torso:
            waist_cinch = -0.0055 * math.exp(-0.5 * ((p.z - 0.990) / 0.025) ** 2)
            waist_blouse = +0.0062 * math.exp(-0.5 * ((p.z - 1.045) / 0.038) ** 2)
            ang = math.atan2(p.y - 0.02, p.x)
            drape = 0.0032 * math.sin(ang * 5.0 + p.z * 9.0) + 0.0020 * math.cos(ang * 9.0 - p.z * 16.0)
            armpit_fold = (
                0.0036
                * math.exp(-0.5 * ((abs(p.x) - 0.175) / 0.05) ** 2)
                * math.exp(-0.5 * ((p.z - 1.33) / 0.08) ** 2)
                * math.sin((p.z - abs(p.x) * 0.7) * 44.0)
            )
            disp = waist_cinch + waist_blouse + drape + armpit_fold
        elif in_arm:
            elbow_w = math.exp(-0.5 * ((p.z - 1.155) / 0.080) ** 2)
            disp = 0.0032 * elbow_w * math.sin(p.z * 46.0 + p.y * 14.0) + 0.0022 * math.sin(p.z * 22.0 + p.x * 18.0)
        else:
            # Diagonal organic trouser drape & subtle knee/ankle break (ZERO Michelin-man horizontal rings!)
            knee_w = math.exp(-0.5 * ((p.z - 0.445) / 0.085) ** 2)
            stack_w = float(smoothstep(0.24, 0.09, p.z))
            ang_l = math.atan2(p.y, p.x - (0.135 if p.x > 0 else -0.135))
            disp = (
                0.0036 * knee_w * math.sin(p.z * 32.0 + ang_l * 2.0)
                + 0.0042 * stack_w * math.sin(p.z * 28.0 + ang_l * 2.5)
                + 0.0034 * math.sin(ang_l * 3.0 + p.z * 9.0)
            )
        v.co += n * disp

    # --- Step 3: Add clean wrap-seam-free analytical garment-panel UVs! ---
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        f.smooth = True
        f.material_index = 0
        fc = f.calc_center_median()
        dl_arm = min(
            dist_point_to_segment(fc, p_larm, p_lfore)[0],
            dist_point_to_segment(fc, p_lfore, p_lhand)[0],
        )
        dr_arm = min(
            dist_point_to_segment(fc, p_rarm, p_rfore)[0],
            dist_point_to_segment(fc, p_rfore, p_rhand)[0],
        )
        is_l_sleeve = (fc.x > 0.218 and fc.z > 0.84 and dl_arm < 0.125)
        is_r_sleeve = (fc.x < -0.218 and fc.z > 0.84 and dr_arm < 0.125)
        is_leg = (fc.z < 0.775)

        if is_l_sleeve or is_r_sleeve:
            p_ar = p_larm if is_l_sleeve else p_rarm
            p_ha = p_lhand if is_l_sleeve else p_rhand
            u0, u1 = (0.52, 0.74) if is_l_sleeve else (0.76, 0.98)
            raw_us = []
            vs = []
            for lp in f.loops:
                p = lp.vert.co
                t_arm = max(0.0, min(1.0, (p_ar.z - p.z) / max(p_ar.z - p_ha.z, 0.1)))
                center_a = p_ar.lerp(p_ha, t_arm)
                ang = math.atan2(p.y - center_a.y, p.x - center_a.x)
                raw_us.append((ang / math.tau) % 1.0)
                vs.append(0.78 - 0.32 * t_arm)
            # Fix wrap seam cleanly so no triangle spans u=[0..1]
            if max(raw_us) - min(raw_us) > 0.5:
                raw_us = [u + 1.0 if u < 0.5 else u for u in raw_us]
                raw_us = [min(0.99, u) for u in raw_us]
            for lp, ru, vv in zip(f.loops, raw_us, vs):
                lp[uv_layer].uv = (u0 + (u1 - u0) * ru, vv)
        elif is_leg:
            is_left = fc.x >= 0.0
            u0, u1 = (0.02, 0.48) if is_left else (0.52, 0.98)
            cx_l = 0.135 if is_left else -0.135
            raw_us = []
            vs = []
            for lp in f.loops:
                p = lp.vert.co
                ang = math.atan2(p.y, p.x - cx_l)
                raw_us.append((ang / math.tau) % 1.0)
                vs.append(0.02 + 0.42 * max(0.0, min(1.0, (p.z - 0.065) / (0.78 - 0.065))))
            if max(raw_us) - min(raw_us) > 0.5:
                raw_us = [u + 1.0 if u < 0.5 else u for u in raw_us]
                raw_us = [min(0.99, u) for u in raw_us]
            for lp, ru, vv in zip(f.loops, raw_us, vs):
                lp[uv_layer].uv = (u0 + (u1 - u0) * ru, vv)
        else:
            # Torso panel: front (-Y) at u=0.25, back (+Y) at u=0.0/0.5 with seam wrap fix (ZERO back zigzag!)
            raw_us = []
            vs = []
            for lp in f.loops:
                p = lp.vert.co
                ang = math.atan2(p.x, -p.y)  # -pi..+pi
                raw_us.append(0.25 + (ang / math.tau) * 0.50)
                vs.append(0.46 + 0.52 * max(0.0, min(1.0, (p.z - 0.72) / (1.51 - 0.72))))
            if max(raw_us) - min(raw_us) > 0.25:
                # Triangle crosses back seam (+pi/-pi) -> pin all verts to near-back u=0.495
                raw_us = [u + 0.50 if u < 0.25 else u for u in raw_us]
                raw_us = [min(0.498, u) for u in raw_us]
            for lp, ru, vv in zip(f.loops, raw_us, vs):
                lp[uv_layer].uv = (max(0.002, min(0.498, ru)), vv)

    # --- Step 4: Add Soft Draped Folded Shirt Collar, Ribbed Undershirt, Placket & Chest Flap Pockets! ---
    # Undershirt crew-neck inside the open V-collar (mat 1)
    u_rings = []
    u_prof = [
        (1.345, +0.030, 0.145, 0.106, 0.098),
        (1.398, +0.024, 0.122, 0.092, 0.088),
        (1.442, +0.018, 0.098, 0.080, 0.078),
        (1.470, +0.014, 0.078, 0.070, 0.072),
    ]
    n_u = 28
    for z, cy, rx, ryf, ryb in u_prof:
        ring = []
        for si in range(n_u):
            ang = (si / n_u) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            ry = ryf if sa < 0 else ryb
            z_sc = z - (0.018 * max(0.0, -sa) ** 2 if z > 1.45 else 0.0)
            ring.append(bm.verts.new(Vector((ca * rx, cy + sa * ry, z_sc))))
        u_rings.append(ring)
    for ri in range(len(u_rings) - 1):
        for si in range(n_u):
            si2 = (si + 1) % n_u
            f = bm.faces.new((u_rings[ri][si], u_rings[ri][si2], u_rings[ri + 1][si2], u_rings[ri + 1][si]))
            f.smooth = True
            f.material_index = 1
            for lp, uv in zip(f.loops, [
                (si / n_u, ri / 3.0), ((si + 1) / n_u, ri / 3.0),
                ((si + 1) / n_u, (ri + 1) / 3.0), (si / n_u, (ri + 1) / 3.0),
            ]):
                lp[uv_layer].uv = uv

    # Classic turned-down open work-shirt collar hugging neck cleanly & fanning out naturally along clavicles!
    col_segs = 36
    col_layers = [
        (0.90, -0.012, 0.000, 0.000),  # inner collar root hidden in neck/undershirt
        (0.96, +0.024, -0.010, 0.004), # stand crest around back/sides of neck
        (1.12, +0.010, -0.016, 0.014), # outer turned-down fold
        (1.32, -0.026, -0.022, 0.022), # pointed shirt collar edge resting flat on shoulders/chest!
    ]
    collar_rings = []
    for li, (rs, zo, ffz, ffo) in enumerate(col_layers):
        ring = []
        for ci in range(col_segs + 1):
            t = ci / col_segs
            # Sweep cleanly around back from front-right clavicle (-pi/2 - 0.34) to front-left clavicle (-pi/2 + 0.34)
            # so the open V-throat clearly shows the neck & undershirt (NOT hanging vertical flaps!)
            ang = (-math.pi * 0.5 - 0.32) - t * (math.tau - 0.64)
            ca, sa = math.cos(ang), math.sin(ang)
            front = max(0.0, -sa)
            tip_boost = math.exp(-0.5 * (min(t, 1.0 - t) / 0.15) ** 2)
            # Push outer collar points outward along X so collar fans open like a real unbuttoned work shirt!
            splay_x = math.copysign(0.026 * tip_boost * (1.0 if li == 3 else 0.45 if li == 2 else 0.0), ca)
            r_x = 0.082 * rs + ffo * 0.65
            r_y = 0.078 * rs + ffo * (0.35 + 0.45 * front)
            x = ca * r_x + splay_x
            y = 0.018 + sa * r_y - 0.008 * tip_boost * (1.0 if li >= 2 else 0.0)
            z = 1.494 + zo + ffz * front - 0.032 * (front ** 1.3) - 0.014 * tip_boost * (1.0 if li == 3 else 0.25)
            ring.append(bm.verts.new(Vector((x, y, z))))
        collar_rings.append(ring)
    for li in range(len(collar_rings) - 1):
        for ci in range(col_segs):
            f = bm.faces.new((collar_rings[li][ci], collar_rings[li + 1][ci], collar_rings[li + 1][ci + 1], collar_rings[li][ci + 1]))
            f.smooth = True
            f.material_index = 0
            u0 = 0.54 + 0.40 * (ci / col_segs)
            u1 = 0.54 + 0.40 * ((ci + 1) / col_segs)
            v0 = 0.81 + 0.04 * li
            v1 = 0.81 + 0.04 * (li + 1)
            for lp, uv in zip(f.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                lp[uv_layer].uv = uv

    # Query actual remeshed chest surface for pockets & placket so they hug the chest with ZERO floating gap!
    # Build quick lookup of front torso surface Y at (x, z)
    front_pts = np.array([[v.co.x, v.co.y, v.co.z] for v in bm.verts if v.co.y < -0.02 and 0.75 < v.co.z < 1.45 and abs(v.co.x) < 0.22], dtype=np.float32)

    def sample_front_y(x: float, z: float) -> float:
        d2 = (front_pts[:, 0] - x) ** 2 + (front_pts[:, 2] - z) ** 2
        k = np.argpartition(d2, 6)[:6]
        w = 1.0 / (d2[k] + 1e-5)
        return float(np.sum(front_pts[k, 1] * w) / np.sum(w))

    def add_soft_patch(pts_grid: list[list[Vector]], uv_box: tuple[float, float, float, float], depth: float = 0.007) -> None:
        rows, cols = len(pts_grid), len(pts_grid[0])
        fg, bg = [], []
        u0, v0, u1, v1 = uv_box
        for r in range(rows):
            fr, br = [], []
            for c in range(cols):
                p = pts_grid[r][c]
                n_out = Vector((p.x * 0.5, -1.0, 0.0)).normalized()
                edge = (r == 0 or r == rows - 1 or c == 0 or c == cols - 1)
                fr.append(bm.verts.new(p + n_out * (depth * (0.45 if edge else 1.0))))
                br.append(bm.verts.new(p - n_out * 0.003))
            fg.append(fr)
            bg.append(br)
        for r in range(rows - 1):
            for c in range(cols - 1):
                f = bm.faces.new((fg[r][c], fg[r][c + 1], fg[r + 1][c + 1], fg[r + 1][c]))
                f.smooth = True
                f.material_index = 0
                uu0 = u0 + (u1 - u0) * (c / (cols - 1))
                uu1 = u0 + (u1 - u0) * ((c + 1) / (cols - 1))
                vv0 = v0 + (v1 - v0) * (r / (rows - 1))
                vv1 = v0 + (v1 - v0) * ((r + 1) / (rows - 1))
                for lp, uv in zip(f.loops, [(uu0, vv0), (uu1, vv0), (uu1, vv1), (uu0, vv1)]):
                    lp[uv_layer].uv = uv
        rim = (
            [(fg[0][c], bg[0][c]) for c in range(cols)]
            + [(fg[r][cols - 1], bg[r][cols - 1]) for r in range(1, rows)]
            + [(fg[rows - 1][c], bg[rows - 1][c]) for c in range(cols - 2, -1, -1)]
            + [(fg[r][0], bg[r][0]) for r in range(rows - 2, 0, -1)]
        )
        for k in range(len(rim)):
            a0, b0 = rim[k]
            a1, b1 = rim[(k + 1) % len(rim)]
            f = bm.faces.new((a0, b0, b1, a1))
            f.smooth = True
            f.material_index = 0
            for lp in f.loops:
                lp[uv_layer].uv = ((u0 + u1) * 0.5, (v0 + v1) * 0.5)

    # Center placket strip hugging front surface cleanly ABOVE waist band (z=1.06..1.385, subtle sewn ridge!)
    placket = [[Vector((xx, sample_front_y(xx, zz), zz)) for xx in (-0.015, 0.0, 0.015)] for zz in np.linspace(1.055, 1.385, 8)]
    add_soft_patch(placket, (0.56, 0.82, 0.62, 0.96), depth=0.0032)

    # Two chest flap pockets hugging front surface (z in 1.19..1.335, right below vertical reflective straps!)
    for side in (-1.0, 1.0):
        cx_p = side * 0.094
        p_grid = [
            [Vector((cx_p - 0.048 + 0.096 * (c / 3.0), sample_front_y(cx_p - 0.048 + 0.096 * (c / 3.0), 1.195 + 0.112 * (r / 4.0)), 1.195 + 0.112 * (r / 4.0))) for c in range(4)]
            for r in range(5)
        ]
        add_soft_patch(p_grid, (0.64, 0.82, 0.78, 0.96), depth=0.0065)
        f_grid = []
        for r in range(3):
            row = []
            for c in range(4):
                cf = c / 3.0
                xx = cx_p - 0.051 + 0.102 * cf
                dip = 0.007 * (1.0 - abs(cf - 0.5) * 2.0) if r == 0 else 0.0
                zz = 1.292 - dip + 0.034 * (r / 2.0)
                row.append(Vector((xx, sample_front_y(xx, zz) - 0.004, zz)))
            f_grid.append(row)
        add_soft_patch(f_grid, (0.80, 0.84, 0.96, 0.96), depth=0.0055)

    # IMPORTANT: Append coverall + undershirt materials BEFORE bm.to_mesh() so mat_index=1 (undershirt) is preserved!
    cov_ob.data.materials.clear()
    cov_ob.data.materials.append(coverall_mat)
    cov_ob.data.materials.append(undershirt_mat)

    # Convert unified coverall to arm local space & write mesh
    bmesh.ops.transform(bm, matrix=arm.matrix_world.inverted(), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(cov_ob.data)
    bm.free()

    cov_ob.parent = arm
    cov_ob.matrix_parent_inverse = Matrix.Identity(4)
    cov_ob.matrix_basis = Matrix.Identity(4)

    # Smooth anatomical multi-bone capsule weights across torso, shoulders, arms, hips & legs!
    arm_segs = [
        ("LeftArm", p_larm, p_lfore, 0.095),
        ("LeftForeArm", p_lfore, p_lhand, 0.085),
        ("RightArm", p_rarm, p_rfore, 0.095),
        ("RightForeArm", p_rfore, p_rhand, 0.085),
    ]
    leg_segs = [
        ("LeftUpLeg", p_lup, p_lleg, 0.125),
        ("LeftLeg", p_lleg, p_lfoot, 0.110),
        ("RightUpLeg", p_rup, p_rleg, 0.125),
        ("RightLeg", p_rleg, p_rfoot, 0.110),
    ]
    spine_nodes = [
        ("Hips", p_hips.z - 0.04),
        ("Spine", p_hips.z + 0.04),
        ("Spine1", p_sp1.z),
        ("Spine2", p_sp2.z),
        ("Spine3", p_sp3.z + 0.05),
        ("Neck", p_neck.z),
    ]

    def coverall_weights(p: Vector) -> list[tuple[str, float]]:
        # 1) Check arm capsule proximity (only for points outside core ribcage)
        if abs(p.x) > 0.155 and p.z > 0.82:
            prefix = "Left" if p.x > 0 else "Right"
            p_ar = p_larm if p.x > 0 else p_rarm
            p_fo = p_lfore if p.x > 0 else p_rfore
            p_ha = p_lhand if p.x > 0 else p_rhand
            d_up, t_up = dist_point_to_segment(p, p_ar, p_fo)
            d_fo, t_fo = dist_point_to_segment(p, p_fo, p_ha)
            arm_d = min(d_up, d_fo)
            if arm_d < 0.135:
                # Blend smoothly from shoulder/spine3 into UpperArm -> ForeArm -> Hand
                sh_blend = float(smoothstep(0.155, 0.235, abs(p.x)))
                if d_up <= d_fo:
                    # Upper arm: blend into elbow near t_up > 0.78
                    elb = float(smoothstep(0.74, 1.0, t_up)) * 0.45
                    aw = [(f"{prefix}Arm", (1.0 - elb) * sh_blend), (f"{prefix}ForeArm", elb * sh_blend)]
                    if sh_blend < 0.99:
                        aw.append((f"{prefix}Shoulder", (1.0 - sh_blend) * 0.65))
                        aw.append(("Spine3", (1.0 - sh_blend) * 0.35))
                    return aw
                else:
                    # Forearm: blend from upper arm near elbow, stay 100% ForeArm at cuff so wrist bends naturally inside cuff!
                    elb = float(smoothstep(0.24, 0.0, t_fo)) * 0.45
                    return [(f"{prefix}Arm", elb), (f"{prefix}ForeArm", 1.0 - elb)]

        # 2) Legs (z < 0.82)
        if p.z < 0.82:
            prefix = "Left" if p.x >= 0 else "Right"
            p_up = p_lup if p.x >= 0 else p_rup
            p_lg = p_lleg if p.x >= 0 else p_rleg
            p_ft = p_lfoot if p.x >= 0 else p_rfoot
            d_up, t_up = dist_point_to_segment(p, p_up, p_lg)
            d_lg, t_lg = dist_point_to_segment(p, p_lg, p_ft)
            hip_t = float(smoothstep(0.68, 0.83, p.z))
            if d_up <= d_lg:
                kn = float(smoothstep(0.75, 1.0, t_up)) * 0.45
                return [("Hips", hip_t * 0.72), (f"{prefix}UpLeg", (1.0 - hip_t * 0.72) * (1.0 - kn)), (f"{prefix}Leg", (1.0 - hip_t * 0.72) * kn)]
            else:
                kn = float(smoothstep(0.24, 0.0, t_lg)) * 0.45
                an = float(smoothstep(0.82, 1.0, t_lg)) * 0.25
                return [(f"{prefix}UpLeg", kn), (f"{prefix}Leg", 1.0 - kn - an), (f"{prefix}Foot", an)]

        # 3) Torso & Collar
        w: list[tuple[str, float]] = []
        for idx, (bn, bz) in enumerate(spine_nodes):
            lo = spine_nodes[idx - 1][1] if idx > 0 else bz - 0.18
            hi = spine_nodes[idx + 1][1] if idx < len(spine_nodes) - 1 else bz + 0.14
            if lo < p.z < hi:
                t = (p.z - lo) / max(bz - lo, 1e-4) if p.z <= bz else (hi - p.z) / max(hi - bz, 1e-4)
                w.append((bn, float(t * t * (3.0 - 2.0 * t))))
        if p.z <= spine_nodes[0][1]:
            w.append(("Hips", 1.0))
        elif p.z >= spine_nodes[-1][1]:
            w.append(("Neck", 1.0))
        if p.z > 1.30 and abs(p.x) > 0.10:
            sh_t = float(smoothstep(0.10, 0.21, abs(p.x)) * smoothstep(1.28, 1.42, p.z))
            w = [(bn, bw * (1.0 - 0.45 * sh_t)) for bn, bw in w]
            w.append(("LeftShoulder" if p.x > 0 else "RightShoulder", 0.45 * sh_t))
        return w

    apply_weights_to_object(cov_ob, arm, coverall_weights)
    return cov_ob


# ---------------------------------------------------------------------------
# 5. Crooked ID Badge Lanyard Hugging the Coverall Chest
# ---------------------------------------------------------------------------

def build_lanyard_mesh(
    arm: bpy.types.Object,
    coverall_ob: bpy.types.Object,
    props_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build crooked woven lanyard strap + metal clip + ID badge resting cleanly on the coverall chest."""
    mat_w = arm.matrix_world
    front_pts = np.array(
        [(mat_w @ v.co)[:] for v in coverall_ob.data.vertices if (mat_w @ v.co).y < -0.02 and 1.05 < (mat_w @ v.co).z < 1.50 and abs((mat_w @ v.co).x) < 0.18],
        dtype=np.float32,
    )

    def chest_y(x: float, z: float, offset: float = 0.008) -> float:
        d2 = (front_pts[:, 0] - x) ** 2 + (front_pts[:, 2] - z) ** 2
        k = np.argpartition(d2, 6)[:6]
        w = 1.0 / (d2[k] + 1e-5)
        return float(np.sum(front_pts[k, 1] * w) / np.sum(w)) - offset

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    badge_cx, badge_cz = -0.024, 1.135
    badge_cy = chest_y(badge_cx, badge_cz, 0.011)

    path = [
        Vector((+0.068, +0.020, 1.495)),
        Vector((+0.072, chest_y(+0.072, 1.460, 0.007), 1.460)),
        Vector((+0.056, chest_y(+0.056, 1.395, 0.008), 1.395)),
        Vector((+0.026, chest_y(+0.026, 1.310, 0.009), 1.310)),
        Vector((-0.006, chest_y(-0.006, 1.225, 0.010), 1.225)),
        Vector((badge_cx, badge_cy + 0.002, badge_cz + 0.044)),
        Vector((-0.044, chest_y(-0.044, 1.225, 0.010), 1.225)),
        Vector((-0.064, chest_y(-0.064, 1.310, 0.009), 1.310)),
        Vector((-0.074, chest_y(-0.074, 1.395, 0.008), 1.395)),
        Vector((-0.074, chest_y(-0.074, 1.460, 0.007), 1.460)),
        Vector((-0.068, +0.020, 1.495)),
    ]

    strap_w = 0.011
    prev_pair = None
    for idx, p in enumerate(path):
        tang = (path[min(idx + 1, len(path) - 1)] - path[max(idx - 1, 0)]).normalized()
        normal = Vector((p.x * 0.5, -1.0, 0.15)).normalized()
        side = tang.cross(normal).normalized()
        vl = bm.verts.new(p - side * (strap_w * 0.5))
        vr = bm.verts.new(p + side * (strap_w * 0.5))
        if prev_pair is not None:
            f = bm.faces.new((prev_pair[0], vl, vr, prev_pair[1]))
            f.smooth = True
            f.material_index = 0
            for lp, uv in zip(f.loops, [(0.55, 0.05), (0.55, 0.45), (0.78, 0.45), (0.78, 0.05)]):
                lp[uv_layer].uv = uv
        prev_pair = (vl, vr)

    # Metal clip
    clip_rot = Euler((0.06, 0.10, 0.12), "XYZ").to_matrix().to_4x4()
    clip_m = Matrix.Translation(Vector((badge_cx, badge_cy, badge_cz + 0.038))) @ clip_rot
    c_verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.transform(bm, matrix=clip_m @ Matrix.Diagonal((0.014, 0.006, 0.017, 1.0)), verts=c_verts)
    for f in {f for v in c_verts for f in v.link_faces}:
        f.material_index = 0
        for lp in f.loops:
            lp[uv_layer].uv = (0.92, 0.25)

    # Plastic ID badge
    card_rot = Euler((0.07, 0.11, 0.14), "XYZ").to_matrix().to_4x4()
    card_m = Matrix.Translation(Vector((badge_cx, badge_cy, badge_cz))) @ card_rot
    b_verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.transform(bm, matrix=card_m @ Matrix.Diagonal((0.080, 0.004, 0.056, 1.0)), verts=b_verts)
    inv_card = card_m.inverted()
    for f in {f for v in b_verts for f in v.link_faces}:
        f.material_index = 0
        for lp in f.loops:
            loc = inv_card @ lp.vert.co
            uu = 0.52 + (loc.x / 0.080 + 0.5) * 0.46
            vv = 0.52 + (loc.z / 0.056 + 0.5) * 0.46
            lp[uv_layer].uv = (max(0.51, min(0.99, uu)), max(0.51, min(0.99, vv)))

    bmesh.ops.transform(bm, matrix=arm.matrix_world.inverted(), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Custodian_Lanyard")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(props_mat)
    ob = bpy.data.objects.new("Custodian_Lanyard", mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)

    def lanyard_w(p: Vector) -> list[tuple[str, float]]:
        t = float(smoothstep(1.16, 1.40, p.z))
        return [("Spine2", 1.0 - t * 0.75), ("Spine3", t * 0.75)]

    apply_weights_to_object(ob, arm, lanyard_w)
    return ob


# ---------------------------------------------------------------------------
# 6. Voxel-Remeshed Continuous Sculpted Gaunt Hands (ZERO Detached Fingers!)
# ---------------------------------------------------------------------------

def synthesize_hand_skin_material() -> bpy.types.Material:
    h, w = 512, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / float(w)
    v = 1.0 - yy / float(h)
    n1 = fbm(h, w, 12, 12, 5, seed=941)
    n2 = fbm(h, w, 40, 40, 4, seed=953)
    vein = smoothstep(0.050, 0.008, np.abs(fbm(h, w, 14, 10, 4, seed=967) - 0.5))

    # Warm-ashen clammy hand complexion matching head skin!
    alb = np.stack([
        0.54 + 0.06 * n1 - 0.08 * vein,
        0.48 + 0.05 * n1 - 0.04 * vein,
        0.42 + 0.04 * n1 + 0.01 * vein,
    ], axis=-1)
    tip_grime = smoothstep(0.24, 0.02, v) * (0.45 + 0.55 * n2)
    alb *= (1.0 - 0.38 * tip_grime[..., None])
    rough = np.clip(0.56 - 0.12 * n1 + 0.14 * tip_grime, 0.36, 0.84).astype(np.float32)
    nor = height_to_normal(0.50 * n2 + 0.30 * vein + 0.20 * n1, strength=1.4)
    return build_pbr_mat(
        "Custodian_Hands_Skin",
        albedo=np.clip(alb, 0.0, 1.0),
        roughness=rough,
        metallic=0.0,
        normal_rgb=nor,
        specular_ior=0.45,
        coat_weight=0.06,
        coat_roughness=0.34,
    )


def build_unified_hands(
    arm: bpy.types.Object,
    hand_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build continuous voxel-remeshed sculpted palms + thumb webs + 5 articulated fingers per hand."""
    hand_objects = []
    all_finger_segs: dict[str, list[tuple[str, Vector, Vector]]] = {}

    for side_sign, prefix in [(+1.0, "Left"), (-1.0, "Right")]:
        bm = bmesh.new()
        p_fore = bone_world_pos(arm, f"{prefix}ForeArm")
        p_wrist = bone_world_pos(arm, f"{prefix}Hand")
        p_idx1 = bone_world_pos(arm, f"{prefix}HandIndex1")
        p_mid1 = bone_world_pos(arm, f"{prefix}HandMiddle1")
        p_rng1 = bone_world_pos(arm, f"{prefix}HandRing1")
        p_pnk1 = bone_world_pos(arm, f"{prefix}HandPinky1")
        p_th1 = bone_world_pos(arm, f"{prefix}HandThumb1")
        p_th2 = bone_world_pos(arm, f"{prefix}HandThumb2")

        along = (p_mid1 - p_wrist).normalized()
        across = (p_idx1 - p_pnk1).normalized()
        dorsal = along.cross(across).normalized()
        if dorsal.x * side_sign < 0:
            dorsal.negate()

        # 1) Sculpted wrist extending 4.5cm inside sleeve cuff + wide metacarpal palm + fleshy thenar bridge!
        p_entry = p_wrist.lerp(p_fore, 0.24)
        palm_c = (p_idx1 + p_mid1 + p_rng1 + p_pnk1) * 0.25
        add_ellipsoid_limb_chain(
            bm,
            [
                (p_entry, 0.036, 0.030),
                (p_wrist, 0.035, 0.025),
                (p_wrist.lerp(palm_c, 0.40), 0.044, 0.022),
                (p_wrist.lerp(palm_c, 0.80), 0.047, 0.019),
                (palm_c + along * 0.008, 0.043, 0.016),
            ],
            n_rad=16,
            cap_ends=True,
        )
        # Fleshy thenar thumb-web bridge connecting wrist/palm cleanly into Thumb1 -> Thumb2!
        add_ellipsoid_limb_chain(
            bm,
            [
                (p_wrist.lerp(p_idx1, 0.25), 0.024, 0.020),
                (p_th1.lerp(p_wrist, 0.25), 0.022, 0.019),
                (p_th1.lerp(p_th2, 0.35), 0.016, 0.015),
            ],
            n_rad=12,
            cap_ends=True,
        )

        # 2) Five tapered fingers rooted smoothly inside the palm/thenar web
        f_specs = [
            ([f"{prefix}HandThumb1", f"{prefix}HandThumb2", f"{prefix}HandThumb3"], 0.0125, 0.0088, 0.022),
            ([f"{prefix}HandIndex1", f"{prefix}HandIndex2", f"{prefix}HandIndex3"], 0.0102, 0.0072, 0.021),
            ([f"{prefix}HandMiddle1", f"{prefix}HandMiddle2", f"{prefix}HandMiddle3"], 0.0105, 0.0075, 0.023),
            ([f"{prefix}HandRing1", f"{prefix}HandRing2", f"{prefix}HandRing3"], 0.0098, 0.0070, 0.021),
            ([f"{prefix}HandPinky1", f"{prefix}HandPinky2", f"{prefix}HandPinky3"], 0.0088, 0.0062, 0.018),
        ]
        segs_side: list[tuple[str, Vector, Vector]] = []
        for bnames, r0, r1, tip_ext in f_specs:
            j0 = bone_world_pos(arm, bnames[0])
            j1 = bone_world_pos(arm, bnames[1])
            j2 = bone_world_pos(arm, bnames[2])
            d_end = (j2 - j1).normalized()
            j3 = j2 + d_end * tip_ext
            j_in = j0 - (j1 - j0).normalized() * 0.016
            add_ellipsoid_limb_chain(
                bm,
                [
                    (j_in, r0 * 1.15, r0 * 1.05),
                    (j0, r0 * 1.02, r0 * 0.96),
                    (j1, r0 * 0.94, r0 * 0.88),
                    (j2, r0 * 0.84, r0 * 0.78),
                    (j3, r1 * 0.78, r1 * 0.70),
                ],
                n_rad=12,
                cap_ends=True,
            )
            segs_side.append((bnames[0], j0, j1))
            segs_side.append((bnames[1], j1, j2))
            segs_side.append((bnames[2], j2, j3))
        all_finger_segs[prefix] = segs_side

        hm = bpy.data.meshes.new(f"HandTmp_{prefix}")
        bm.to_mesh(hm)
        bm.free()
        ho = bpy.data.objects.new(f"HandTmp_{prefix}", hm)
        bpy.context.scene.collection.objects.link(ho)
        # Voxel remesh fuses wrist + palm + thenar thumb web + all 5 fingers into ONE seamless organic hand (~2.2k tris total)!
        voxel_remesh_and_smooth(ho, voxel_size=0.0036, smooth_iterations=6, smooth_factor=0.50, decimate_ratio=0.07)
        hand_objects.append((prefix, ho, p_fore, p_wrist, palm_c, along))

    # Merge both hands into single `Custodian_Hands` with clean isotropic dorsal-palmar UVs (ZERO stretched stripes!)
    bm_all = bmesh.new()
    uv_layer = bm_all.loops.layers.uv.verify()
    for prefix, ho, p_fore, p_wrist, palm_c, along in hand_objects:
        p_idx1 = bone_world_pos(arm, f"{prefix}HandIndex1")
        p_pnk1 = bone_world_pos(arm, f"{prefix}HandPinky1")
        across = (p_idx1 - p_pnk1).normalized()
        bm_tmp = bmesh.new()
        bm_tmp.from_mesh(ho.data)
        uv_t = bm_tmp.loops.layers.uv.verify()
        for f in bm_tmp.faces:
            f.smooth = True
            f.material_index = 0
            for lp in f.loops:
                p = lp.vert.co
                rel = p - p_wrist
                # Isotropic planar coordinates in hand anatomical frame (1:1 aspect ratio, zero horizontal stripes!)
                s_across = rel.dot(across)
                s_along = rel.dot(along)
                uu = max(0.04, min(0.96, 0.50 + s_across / 0.16))
                vv = max(0.04, min(0.96, 0.90 - s_along / 0.20))
                lp[uv_t].uv = (uu, vv)
        # Copy into bm_all
        vmap = {v.index: bm_all.verts.new(v.co) for v in bm_tmp.verts}
        for f in bm_tmp.faces:
            nf = bm_all.faces.new([vmap[v.index] for v in f.verts])
            nf.smooth = True
            nf.material_index = 0
            for lp_n, lp_o in zip(nf.loops, f.loops):
                lp_n[uv_layer].uv = lp_o[uv_t].uv
        bm_tmp.free()
        bpy.data.objects.remove(ho, do_unlink=True)

    bmesh.ops.transform(bm_all, matrix=arm.matrix_world.inverted(), verts=bm_all.verts)
    bmesh.ops.recalc_face_normals(bm_all, faces=bm_all.faces)
    mesh = bpy.data.meshes.new("Custodian_Hands")
    bm_all.to_mesh(mesh)
    bm_all.free()
    mesh.materials.append(hand_mat)
    ob = bpy.data.objects.new("Custodian_Hands", mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)

    def hand_weights(p: Vector) -> list[tuple[str, float]]:
        prefix = "Left" if p.x >= 0 else "Right"
        p_fore = bone_world_pos(arm, f"{prefix}ForeArm")
        p_wrist = bone_world_pos(arm, f"{prefix}Hand")
        p_mid1 = bone_world_pos(arm, f"{prefix}HandMiddle1")
        along = (p_mid1 - p_wrist).normalized()
        s_along = (p - p_wrist).dot(along)
        # Wrist proximal to hand joint stays 100% ForeArm (tucked cleanly inside ForeArm sleeve cuff!),
        # smoothly blending to Hand right across the wrist crease (-1.5cm..+1.5cm)
        if s_along < 0.016:
            t_w = float(smoothstep(-0.015, 0.016, s_along))
            return [(f"{prefix}ForeArm", 1.0 - t_w), (f"{prefix}Hand", t_w)]

        # Find closest finger bone segment
        best_d = 1e9
        best_bn = f"{prefix}Hand"
        best_t = 0.0
        for bname, a, b in all_finger_segs[prefix]:
            d, t = dist_point_to_segment(p, a, b)
            if d < best_d:
                best_d = d
                best_bn = bname
                best_t = t

        # Fingers only take over past MCP knuckles or close to thumb
        is_thumb = "Thumb" in best_bn
        if best_d < (0.019 if is_thumb else 0.016):
            if best_bn.endswith("1") and best_t < 0.28:
                bt = float(smoothstep(0.0, 0.28, best_t))
                return [(f"{prefix}Hand", 1.0 - bt * 0.85), (best_bn, bt * 0.85)]
            if best_bn.endswith("2") and best_t < 0.25:
                parent_bn = best_bn[:-1] + "1"
                bt = float(smoothstep(0.0, 0.25, best_t))
                return [(parent_bn, 0.45 * (1.0 - bt)), (best_bn, 0.55 + 0.45 * bt)]
            if best_bn.endswith("3") and best_t < 0.25:
                parent_bn = best_bn[:-1] + "2"
                bt = float(smoothstep(0.0, 0.25, best_t))
                return [(parent_bn, 0.45 * (1.0 - bt)), (best_bn, 0.55 + 0.45 * bt)]
            return [(best_bn, 1.0)]
        return [(f"{prefix}Hand", 1.0)]

    apply_weights_to_object(ob, arm, hand_weights)
    return ob


# ---------------------------------------------------------------------------
# 7. Chunky Rounded-Toe Rugged Work Boots
# ---------------------------------------------------------------------------

def build_work_boots_clean(
    arm: bpy.types.Object,
    props_mat: bpy.types.Material,
) -> bpy.types.Object:
    """Build chunky rounded-toe leather & lugged rubber work boots planted flat at z=0.0."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    for side_sign, prefix in [(+1.0, "Left"), (-1.0, "Right")]:
        p_foot = bone_world_pos(arm, f"{prefix}Foot")
        p_toe = bone_world_pos(arm, f"{prefix}ToeBase")
        p_heel = bone_world_pos(arm, f"{prefix}FootHeel")

        fwd = Vector((p_toe.x - p_heel.x, p_toe.y - p_heel.y, 0.0)).normalized()
        right = Vector((-fwd.y, fwd.x, 0.0)).normalized()
        up = Vector((0.0, 0.0, 1.0))
        origin = Vector((p_foot.x * 0.55 + p_toe.x * 0.45, p_heel.y * 0.44 + p_toe.y * 0.56, 0.0))

        # Rounded chunky work-boot footprint (wider, rounder steel-toe cap!)
        n_fp = 24
        fp_pts: list[tuple[float, float]] = []
        for k in range(n_fp):
            ang = (k / n_fp) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            if ca >= 0:
                af = 0.022 + ca * 0.146
                # Broad rounded steel-toe work boot profile (NOT pointy loafer!)
                hw = 0.059 * (1.0 - 0.12 * (ca ** 4.0))
            else:
                af = 0.022 + ca * 0.118
                arch_pinch = 0.10 * math.sin(-ca * math.pi)
                hw = 0.050 * (1.0 - arch_pinch)
            lat = sa * hw * (1.03 if sa * side_sign < 0 else 0.97)
            fp_pts.append((af, lat))

        boot_layers = [
            (0.000, 1.03, 1.04, 0.04, 0.000),  # rubber outsole bottom (flat on z=0.0)
            (0.020, 1.06, 1.07, 0.15, 0.000),  # thick rugged lugged sole wall
            (0.032, 1.08, 1.09, 0.23, 0.000),  # stitched welt lip
            (0.040, 0.99, 1.00, 0.30, 0.000),  # lower leather vamp
            (0.078, 0.93, 0.94, 0.52, -0.010), # tall rounded steel-toe box crown
            (0.118, 0.68, 0.85, 0.74, -0.044), # instep / laces
            (0.165, 0.54, 0.80, 0.92, -0.062), # padded ankle collar inside trouser cuff
        ]
        rings = []
        for li, (zb, sf, sl, uv_v, back_s) in enumerate(boot_layers):
            ring = []
            for af, lat in fp_pts:
                if li >= 4:
                    af_cur = max(-0.094, af * sf + back_s) if af >= 0 else max(-0.094, af * 0.92)
                else:
                    af_cur = af * sf
                lat_cur = lat * sl
                z_cur = zb + (0.003 * max(0.0, af_cur - 0.10) / 0.07 if li == 0 else 0.0)
                if li == 4 and af_cur > 0.05:
                    z_cur -= 0.010 * min(1.0, (af_cur - 0.05) / 0.10)
                elif li == 5 and af_cur > 0.0:
                    z_cur -= 0.024 * min(1.0, af_cur / 0.09)
                ring.append(bm.verts.new(origin + fwd * af_cur + right * lat_cur + up * z_cur))
            rings.append(ring)

        for li in range(len(rings) - 1):
            v0, v1 = boot_layers[li][3], boot_layers[li + 1][3]
            for k in range(n_fp):
                k2 = (k + 1) % n_fp
                f = bm.faces.new((rings[li][k], rings[li][k2], rings[li + 1][k2], rings[li + 1][k]))
                f.smooth = (li >= 3)
                f.material_index = 0
                u0 = 0.02 + 0.46 * (k / n_fp)
                u1 = 0.02 + 0.46 * ((k + 1) / n_fp)
                for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    lp[uv_layer].uv = uv

        sole_c = bm.verts.new(origin + fwd * 0.02)
        top_c = bm.verts.new(origin + fwd * (-0.040) + up * 0.165)
        for k in range(n_fp):
            k2 = (k + 1) % n_fp
            f0 = bm.faces.new((sole_c, rings[0][k2], rings[0][k]))
            f0.smooth = False
            f0.material_index = 0
            for lp in f0.loops:
                lp[uv_layer].uv = (0.25, 0.10)
            f1 = bm.faces.new((rings[-1][k], rings[-1][k2], top_c))
            f1.smooth = True
            f1.material_index = 0
            for lp in f1.loops:
                lp[uv_layer].uv = (0.25, 0.85)

        rot_b = Matrix((
            (right.x, fwd.x, 0.0, 0.0),
            (right.y, fwd.y, 0.0, 0.0),
            (0.0, 0.0, 1.0, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        for li in range(4):
            t_l = li / 3.0
            p_l = origin + fwd * (0.050 - 0.044 * t_l) + up * (0.080 + 0.052 * t_l)
            l_verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
            bmesh.ops.transform(bm, matrix=Matrix.Translation(p_l) @ rot_b @ Matrix.Diagonal((0.048, 0.009, 0.0055, 1.0)), verts=l_verts)
            for f in {f for v in l_verts for f in v.link_faces}:
                f.material_index = 0
                for lp in f.loops:
                    lp[uv_layer].uv = (0.65, 0.25)

    bmesh.ops.transform(bm, matrix=arm.matrix_world.inverted(), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Custodian_Boots")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(props_mat)
    ob = bpy.data.objects.new("Custodian_Boots", mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = arm
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)

    def boot_weights(p: Vector) -> list[tuple[str, float]]:
        prefix = "Left" if p.x >= 0 else "Right"
        p_toe = bone_world_pos(arm, f"{prefix}ToeBase")
        if p.z > 0.135:
            return [(f"{prefix}Foot", 0.72), (f"{prefix}Leg", 0.28)]
        if p.y < p_toe.y + 0.025:
            t = float(smoothstep(p_toe.y + 0.025, p_toe.y - 0.06, p.y))
            return [(f"{prefix}Foot", 1.0 - 0.65 * t), (f"{prefix}ToeBase", 0.65 * t)]
        return [(f"{prefix}Foot", 1.0)]

    apply_weights_to_object(ob, arm, boot_weights)
    return ob


# ---------------------------------------------------------------------------
# 8. QA Render Suite
# ---------------------------------------------------------------------------

def render_qa_suite(
    arm: bpy.types.Object,
    out_dir: Path,
) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 36
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except TypeError:
        pass

    world = bpy.data.worlds.new("CustodianQAWorld")
    scene.world = world
    bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = (0.014, 0.017, 0.020, 1.0)
        bg.inputs["Strength"].default_value = 0.65

    bm_f = bmesh.new()
    bmesh.ops.create_grid(bm_f, x_segments=1, y_segments=1, size=6.0)
    fm = bpy.data.meshes.new("QAFloor")
    bm_f.to_mesh(fm)
    bm_f.free()
    fmat = bpy.data.materials.new("QAFloorMat")
    bsdf = next(n for n in fmat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.043, 0.045, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    fm.materials.append(fmat)
    floor_ob = bpy.data.objects.new("QAFloor", fm)
    floor_ob.location = (0.0, 0.0, -0.002)
    scene.collection.objects.link(floor_ob)

    cam_d = bpy.data.cameras.new("QACam")
    cam_ob = bpy.data.objects.new("QACam", cam_d)
    scene.collection.objects.link(cam_ob)
    scene.camera = cam_ob

    key_d = bpy.data.lights.new("BodycamFlash", "SPOT")
    key_d.color = (1.0, 0.96, 0.90)
    key_d.spot_size = math.radians(50.0)
    key_d.spot_blend = 0.35
    key_d.shadow_soft_size = 0.04
    key_ob = bpy.data.objects.new("BodycamFlash", key_d)
    scene.collection.objects.link(key_ob)

    rim_d = bpy.data.lights.new("CorridorRim", "AREA")
    rim_d.color = (0.55, 0.72, 0.85)
    rim_d.size = 1.2
    rim_ob = bpy.data.objects.new("CorridorRim", rim_d)
    scene.collection.objects.link(rim_ob)

    fill_d = bpy.data.lights.new("BounceFill", "AREA")
    fill_d.color = (0.76, 0.82, 0.88)
    fill_d.size = 1.6
    fill_ob = bpy.data.objects.new("BounceFill", fill_d)
    scene.collection.objects.link(fill_ob)

    def aim(ob: bpy.types.Object, target: Vector) -> None:
        ob.rotation_euler = (target - ob.location).to_track_quat("-Z", "Y").to_euler()

    rendered: list[str] = []

    def shoot(
        fname: str,
        cam_pos: tuple[float, float, float],
        target: tuple[float, float, float],
        lens: float,
        key_pos: tuple[float, float, float],
        key_energy: float,
        rim_pos: tuple[float, float, float],
        rim_energy: float,
        fill_energy: float = 16.0,
        res: tuple[int, int] = (768, 960),
        action_name: str | None = None,
        frame: int = 0,
    ) -> None:
        if action_name and action_name in bpy.data.actions:
            if not arm.animation_data:
                arm.animation_data_create()
            arm.animation_data.action = bpy.data.actions[action_name]
            scene.frame_set(frame)
        else:
            if arm.animation_data:
                arm.animation_data.action = None
            for pb in arm.pose.bones:
                pb.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()

        scene.render.resolution_x = res[0]
        scene.render.resolution_y = res[1]
        cam_d.lens = lens
        tgt = Vector(target)
        cam_ob.location = Vector(cam_pos)
        aim(cam_ob, tgt)
        key_ob.location = Vector(key_pos)
        key_d.energy = key_energy
        aim(key_ob, tgt)
        rim_ob.location = Vector(rim_pos)
        rim_d.energy = rim_energy
        aim(rim_ob, tgt)
        fill_ob.location = Vector((-key_pos[0] * 0.9, key_pos[1] * 0.8, key_pos[2] + 0.3))
        fill_d.energy = fill_energy
        aim(fill_ob, tgt)

        fp = str(out_dir / fname)
        scene.render.filepath = fp
        bpy.ops.render.render(write_still=True)
        rendered.append(fp)

    shoot("01_front_full.png", (0.0, -2.85, 0.98), (0.0, 0.0, 0.92), 52.0, (0.65, -2.5, 1.85), 250.0, (-1.4, 1.6, 1.9), 70.0, 26.0)
    shoot("02_three_quarter_idle.png", (1.55, -2.35, 1.02), (0.0, -0.05, 0.92), 52.0, (1.9, -1.9, 1.85), 250.0, (-1.6, 1.4, 1.85), 75.0, 24.0, action_name="idle", frame=12)
    shoot("03_back_full.png", (0.35, 2.75, 1.00), (0.0, 0.0, 0.92), 52.0, (1.2, 2.3, 1.85), 230.0, (-1.2, -1.5, 1.9), 60.0, 22.0)
    shoot("04_closeup_head_bodycam_flash.png", (0.05, -0.66, 1.66), (0.0, -0.04, 1.65), 68.0, (0.14, -0.76, 1.76), 44.0, (-0.65, 0.45, 1.88), 20.0, 4.0, res=(960, 768))
    shoot("05_closeup_neck_collar_raking.png", (0.42, -0.74, 1.56), (0.0, -0.04, 1.54), 60.0, (-0.58, -0.68, 1.82), 70.0, (0.65, 0.55, 1.85), 26.0, 5.5, res=(864, 864))
    shoot("06_walk_stride_hands_boots.png", (1.35, -1.85, 0.85), (0.0, -0.05, 0.78), 48.0, (1.55, -1.65, 1.65), 210.0, (-1.3, 1.2, 1.6), 60.0, 22.0, res=(800, 960), action_name="walk", frame=7)

    if arm.animation_data:
        arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    for ob in (floor_ob, cam_ob, key_ob, rim_ob, fill_ob):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.worlds.remove(world, do_unlink=True)
    return rendered


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------

def build_infected_hero(
    out_glb: Path | None = None,
    qa_dir: Path | None = None,
) -> dict:
    out_glb = out_glb or (ROOT / "assets/infected/custodian_hero.glb")
    qa_dir = qa_dir or Path("/tmp/latchlight-r2/infected/blender-renders")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    donor_path = ROOT / "assets/infected/peter_d/model.glb"
    bpy.ops.import_scene.gltf(filepath=str(donor_path))

    arm = bpy.data.objects["Root"]
    clean_face = bpy.data.objects["Porter face"]
    eye_donor = bpy.data.objects["DoorPorterFace"]

    porter_skin_img = bpy.data.images["Porter skin"]
    relief_img = bpy.data.images["Door resident surface relief"]

    skin_mat, eye_mat, mouth_mat = synthesize_head_materials(porter_skin_img, relief_img)
    hair_mat = synthesize_hair_material()
    coverall_mat, undershirt_mat, props_mat = synthesize_coverall_materials()
    hand_mat = synthesize_hand_skin_material()

    head_ob = build_seamless_head_and_neck(arm, clean_face, eye_donor, skin_mat, eye_mat, mouth_mat)
    hair_ob = build_hair_mesh(arm, head_ob, hair_mat)
    coverall_ob = build_unified_coverall(arm, coverall_mat, undershirt_mat)
    lanyard_ob = build_lanyard_mesh(arm, coverall_ob, props_mat)
    hands_ob = build_unified_hands(arm, hand_mat)
    boots_ob = build_work_boots_clean(arm, props_mat)

    hero_meshes = [head_ob, hair_ob, coverall_ob, lanyard_ob, hands_ob, boots_ob]

    keep_names = {
        "RootNode",
        "Root_$AssimpFbx$_PreRotation",
        "Root_$AssimpFbx$_Scaling",
        "Root",
        *(m.name for m in hero_meshes),
    }
    for ob in list(bpy.data.objects):
        if ob.name not in keep_names:
            bpy.data.objects.remove(ob, do_unlink=True)

    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)

    for a in bpy.data.actions:
        if a.name in ("attack", "death", "idle", "run", "walk"):
            a.use_fake_user = True

    arm.data.bones["PorterRightEye"]["clouded"] = True
    arm.data.bones["PorterLeftEye"]["clouded"] = False

    qa_files = render_qa_suite(arm, qa_dir)

    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in bpy.data.objects:
        ob.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_all_influences=False,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_extras=True,
        export_yup=True,
    )

    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    mesh_stats = {}
    for ob in hero_meshes:
        ev = ob.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris = len(me.loop_triangles)
        total_tris += tris
        mesh_stats[ob.name] = {
            "verts": len(me.vertices),
            "tris": tris,
            "dims": [round(float(x), 4) for x in ob.dimensions],
        }
        ev.to_mesh_clear()

    size_bytes = out_glb.stat().st_size
    summary = {
        "file": str(out_glb),
        "bytes": size_bytes,
        "mb": round(size_bytes / (1024 * 1024), 3),
        "total_tris": total_tris,
        "actions": sorted(a.name for a in bpy.data.actions),
        "meshes": mesh_stats,
        "qa_renders": qa_files,
    }
    print("@@JSON@@", json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    build_infected_hero()
