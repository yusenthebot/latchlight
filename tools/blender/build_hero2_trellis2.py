"""Reproducible headless Blender 5.2 LTS character pipeline for Hero #2 (Upstairs Infected).

Takes a high-resolution 1024^3 O-Voxel watertight GLB generated locally on Apple Silicon MLX
via Microsoft TRELLIS.2-4B (MIT license) from the staged A-pose concept image, and builds a
commercial-grade real-time horror character GLB (`assets/infected/hero_upstairs.glb`):
  1. Normalize height to 1.68 m, feet grounded at Z=0, facing -Y (glTF +Z).
  2. Clean facial/scalp voxel smoothing + QuadriFlow quad retopology (~40k-46k tris total)
     with Shrinkwrap surface projection back onto the 1024^3 O-Voxel mesh.
  3. Cycles Metal GPU 2K/4K PBR baking (Albedo, Tangent-Space Normal, AO) + seamless
     orthographic front-projection facial bruising/blood/pore detail blend + automatic
     wet-blood vs dry-cloth roughness contrast.
  4. Seven cleanly separated materials for Track 2 TSL shaders & blood-soak receivers:
     Hero_Skin, Hero_Eye, Hero_Teeth, Hero_Hair, Hero_Cloth_Smock, Hero_Cloth_Trousers, Hero_Boots.
  5. Separate glossy wet corneal eyeballs (`Hero_Eye`) seated in carved orbital sockets,
     recessed dark wet oral cavity + uneven stained upper/lower teeth (`Hero_Teeth`), and
     full sculpted matted greasy shoulder-length hair (`Hero_Hair`, albedo >= #1c1613).
  6. All 16 exact FACS morph targets (blink_L .. headTwitchOffset) with TMJ jaw articulation.
  7. Exact 31-bone cmu_mb humanoid rig + heat weights + weight polish + all 10 CMU/Quaternius
     optical mocap clips retargeted cleanly.
  8. 5 harsh-flashlight (5600K) Cycles Metal GPU QA renders for mandatory visual audit.

Run strictly headless:
  /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_hero2_trellis2.py
"""

from __future__ import annotations

import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Any

import bmesh
import bpy
import mathutils
import numpy as np

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import mocap_retarget  # noqa: E402

WORK_DIR = Path("/tmp/latchlight-m2/hero2-trellis2")
RAW_AI_GLB = WORK_DIR / "raw_trellis2_1024_clean.glb"
CONCEPT_IMG = WORK_DIR / "hero2-concept-apose.jpg"
TEX_DIR = WORK_DIR / "baked_textures"
OUT_GLB = REPO_ROOT / "assets" / "infected" / "hero_upstairs.glb"
REPORT_JSON = WORK_DIR / "build-report.json"

MOCAP_DIR = "/tmp/latchlight-r3/assets/mocap"
QUATERNIUS_GLTF = "/tmp/latchlight-r3/assets/quaternius/AnimationLibrary_Godot_Standard.gltf"

TARGET_HEIGHT = 1.68
BAKE_RES = 2048  # Crisp 2K baked PBR maps (WebP-packed -> ~7-11 MB final GLB)

# Measured anatomical landmarks on normalized 1.68m Hero #2 mesh (facing -Y, +X = char Left)
EYE_L_POS = mathutils.Vector((0.0300, -0.0852, 1.572))
EYE_R_POS = mathutils.Vector((-0.0300, -0.0852, 1.572))
EYE_RADIUS = 0.0108
NOSE_TIP = mathutils.Vector((0.0, -0.123, 1.540))
MOUTH_CENTER = mathutils.Vector((0.0, -0.102, 1.505))
JAW_HINGE = mathutils.Vector((0.0, -0.025, 1.552))
HEAD_CENTER = mathutils.Vector((0.0, -0.012, 1.568))

FACS_NAMES = [
    "blink_L",
    "blink_R",
    "eyeWide_L",
    "eyeWide_R",
    "browDown_L",
    "browDown_R",
    "browInnerUp",
    "noseSneer_L",
    "noseSneer_R",
    "cheekSquint_L",
    "cheekSquint_R",
    "jawOpen",
    "mouthSnarl",
    "mouthOpenFrown",
    "painWince",
    "headTwitchOffset",
]


# ---------------------------------------------------------------------------
# Utility helpers
# ---------------------------------------------------------------------------

def set_active(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def setup_cycles_metal(scene: bpy.types.Scene, samples: int = 64) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dev in prefs.devices:
            dev.use = True
        scene.cycles.device = "GPU"
    except Exception as ex:
        print(f"  [Warn] Metal GPU fallback to CPU: {ex}", flush=True)
        scene.cycles.device = "CPU"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.render.image_settings.file_format = "PNG"


def smoothstep(edge0: float, edge1: float, x: np.ndarray | float) -> np.ndarray | float:
    t = np.clip((x - edge0) / max(1e-8, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def save_np_image(arr_rgba: np.ndarray, path: Path, colorspace: str = "sRGB") -> bpy.types.Image:
    """Save a (H, W, 4) float32 [0..1] top-down array to PNG and return loaded Blender image."""
    path.parent.mkdir(parents=True, exist_ok=True)
    H, W, C = arr_rgba.shape
    assert C == 4
    img = bpy.data.images.new(path.stem, width=W, height=H, alpha=True)
    img.colorspace_settings.name = colorspace
    # Blender stores pixels bottom-to-top
    flipped = np.ascontiguousarray(np.clip(arr_rgba[::-1, :, :], 0.0, 1.0), dtype=np.float32)
    img.pixels.foreach_set(flipped.ravel())
    img.update()
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    img.pack()
    return img


def load_image_np_topdown(path: Path, colorspace: str = "Non-Color") -> np.ndarray:
    """Load an image via Blender into a (H, W, 4) float32 [0..1] top-down numpy array.
    Use Non-Color (raw encoded pixel values) for exact math on position/normal/sRGB blending."""
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = colorspace
    W, H = img.size
    buf = np.empty(W * H * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    arr = buf.reshape(H, W, 4)[::-1, :, :].copy()
    bpy.data.images.remove(img)
    return arr


def _find_principled(mat: bpy.types.Material) -> bpy.types.Node:
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    raise RuntimeError(f"No Principled BSDF in {mat.name}")


# ---------------------------------------------------------------------------
# Step 1: Import, normalize, clean & QuadriFlow retopologize TRELLIS.2 mesh
# ---------------------------------------------------------------------------

def import_and_normalize_raw_ai(glb_path: Path) -> bpy.types.Object:
    t0 = time.time()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects in {glb_path}")

    # Join if multiple meshes exist
    if len(meshes) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for m in meshes:
            m.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
    raw = meshes[0]
    raw.name = "Hero2_HighPoly"

    # Unparent cleanly preserving world transform
    bpy.context.view_layer.update()
    mw = raw.matrix_world.copy()
    raw.parent = None
    raw.matrix_world = mw
    set_active(raw)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Remove empty objects left from glTF import
    for o in list(bpy.data.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)

    # Normalize to exact TARGET_HEIGHT (1.68m), grounded at Z=0, centered X/Y
    v_co = np.empty(len(raw.data.vertices) * 3, dtype=np.float32)
    raw.data.vertices.foreach_get("co", v_co)
    pts = v_co.reshape(-1, 3)
    zmin, zmax = float(pts[:, 2].min()), float(pts[:, 2].max())
    cx = 0.5 * (float(pts[:, 0].min()) + float(pts[:, 0].max()))
    cy = 0.5 * (float(pts[:, 1].min()) + float(pts[:, 1].max()))
    scale = TARGET_HEIGHT / max(1e-4, zmax - zmin)
    pts[:, 0] = (pts[:, 0] - cx) * scale
    pts[:, 1] = (pts[:, 1] - cy) * scale
    pts[:, 2] = (pts[:, 2] - zmin) * scale
    raw.data.vertices.foreach_set("co", pts.ravel())
    raw.data.update()

    # Note: raw_trellis2_1024_clean.glb is already single-body watertight (body_count=1);
    # do NOT delete UV-seam islands on high_poly so all 392k faces & UV seams remain intact for baking!
    raw.data.polygons.foreach_set("use_smooth", [True] * len(raw.data.polygons))
    print(f"[1] Imported & normalized high-poly AI mesh: {len(raw.data.polygons):,} faces in {time.time()-t0:.1f}s", flush=True)
    return raw


def clean_voxel_artifacts_on_head(obj: bpy.types.Object) -> None:
    """Smooth head/forehead/cheek/mouth topology cleanly while keeping mesh 100% watertight & outward-facing."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()

    # Gently pull any indented right-forehead crease vertices forward to the smooth anatomical forehead arc
    for v in bm.verts:
        p = v.co
        if 1.580 < p.z < 1.668 and -0.058 < p.x < 0.058 and p.y < -0.045:
            ideal_y = -0.102 + 2.4 * (p.x * p.x) + 1.8 * max(0.0, p.z - 1.62) ** 2
            if p.y > ideal_y + 0.002:
                p.y = p.y * 0.15 + ideal_y * 0.85

    head_verts = []
    strong_smooth_verts = []
    for v in bm.verts:
        p = v.co
        if p.z < 1.40:
            continue
        if (
            (p.y > 0.008 and p.z > 1.42)
            or (p.z > 1.578)
            or (abs(p.x) > 0.032 and p.z > 1.44)
            or (p.z < 1.525 and p.z > 1.455 and abs(p.x) < 0.058)
        ):
            strong_smooth_verts.append(v)
        elif (p - NOSE_TIP).length > 0.014:
            head_verts.append(v)

    if strong_smooth_verts:
        for _ in range(20):
            bmesh.ops.smooth_vert(bm, verts=strong_smooth_verts, factor=0.68, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    if head_verts:
        for _ in range(8):
            bmesh.ops.smooth_vert(bm, verts=head_verts, factor=0.45, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def build_retopo_body(high_poly: bpy.types.Object) -> bpy.types.Object:
    """Create clean ~34k-tri curvature-preserving quad-dominant body with PROTECTED high-res head (~6.5k tris).
    Two-pass vertex-group Decimate + Tris-to-Quads preserves BOTH all 10 razor-sharp splayed fingers AND
    a silky-smooth, high-density anatomical face for close-up harsh-flashlight & FACS deformation."""
    t0 = time.time()
    low = high_poly.copy()
    low.data = high_poly.data.copy()
    low.name = "HeroUpstairs_Body"
    low.data.name = "HeroUpstairs_BodyMesh"
    bpy.context.collection.objects.link(low)

    # Clear imported materials on low-poly & weld UV-split seam vertices so topology is 100% watertight manifold
    low.data.materials.clear()
    bm_w = bmesh.new()
    bm_w.from_mesh(low.data)
    bmesh.ops.remove_doubles(bm_w, verts=bm_w.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
    bm_w.to_mesh(low.data)
    bm_w.free()
    low.data.update()

    # Pass A: Decimate ONLY body below neck (Z < 1.43) down to ~27,500 tris while keeping head 100% untouched!
    vg_body = low.vertex_groups.new(name="_DecBody")
    body_indices = [v.index for v in low.data.vertices if v.co.z < 1.435]
    vg_body.add(body_indices, 1.0, "REPLACE")
    body_faces = sum(1 for p in low.data.polygons if p.center.z < 1.435)
    head_faces = len(low.data.polygons) - body_faces
    # Target ratio applies to whole mesh in Blender Decimate: desired_total = 27500 + head_faces
    dec_a = low.modifiers.new("RetopoBody", "DECIMATE")
    dec_a.decimate_type = "COLLAPSE"
    dec_a.vertex_group = vg_body.name
    dec_a.ratio = min(1.0, (27500 + head_faces) / max(1, len(low.data.polygons)))
    dec_a.use_collapse_triangulate = False
    set_active(low)
    bpy.ops.object.modifier_apply(modifier=dec_a.name)
    vg_rem = low.vertex_groups.get("_DecBody")
    if vg_rem is not None:
        low.vertex_groups.remove(vg_rem)

    # Pass B: Decimate ONLY head/neck (Z >= 1.425) smoothly down to ~6,500 tris -> silky-smooth close-up face!
    vg_head = low.vertex_groups.new(name="_DecHead")
    head_indices = [v.index for v in low.data.vertices if v.co.z >= 1.425]
    vg_head.add(head_indices, 1.0, "REPLACE")
    cur_body_faces = sum(1 for p in low.data.polygons if p.center.z < 1.425)
    dec_b = low.modifiers.new("RetopoHead", "DECIMATE")
    dec_b.decimate_type = "COLLAPSE"
    dec_b.vertex_group = vg_head.name
    dec_b.ratio = min(1.0, (cur_body_faces + 6500) / max(1, len(low.data.polygons)))
    dec_b.use_collapse_triangulate = False
    set_active(low)
    bpy.ops.object.modifier_apply(modifier=dec_b.name)
    vg_rem = low.vertex_groups.get("_DecHead")
    if vg_rem is not None:
        low.vertex_groups.remove(vg_rem)

    # Convert planar/smooth triangle pairs cleanly to quads for clean deformation & shading
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.tris_convert_to_quads(face_threshold=math.radians(42.0), shape_threshold=math.radians(42.0))
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Smooth voxel step artifacts on our dense 6.5k-tri head (buttery-smooth forehead, cheeks, brow, chin!)
    clean_voxel_artifacts_on_head(low)

    # Carve clean orbital sockets (for recessed wet corneal eyeballs) and recessed mouth cavity (for teeth + jawOpen)
    carve_eyes_and_mouth_cavity(low)

    # Ensure strictly consistent outward normals (verify front chest/back point outward, flip all if inverted!)
    bm_n = bmesh.new()
    bm_n.from_mesh(low.data)
    bmesh.ops.recalc_face_normals(bm_n, faces=bm_n.faces)
    outward_score = sum(
        f.normal.dot(mathutils.Vector((f.calc_center_median().x, f.calc_center_median().y, 0.0)))
        for f in bm_n.faces
        if 0.65 < f.calc_center_median().z < 1.30
    )
    if outward_score < 0.0:
        bmesh.ops.reverse_faces(bm_n, faces=bm_n.faces)
    bm_n.to_mesh(low.data)
    bm_n.free()
    low.data.polygons.foreach_set("use_smooth", [True] * len(low.data.polygons))
    low.data.update()
    final_tris = sum(len(p.vertices) - 2 for p in low.data.polygons)
    head_tris = sum(len(p.vertices) - 2 for p in low.data.polygons if p.center.z >= 1.43)
    print(f"  [Retopo] Two-pass protected body: {len(low.data.vertices):,} verts, {final_tris:,} tris (head={head_tris:,} tris) in {time.time()-t0:.1f}s", flush=True)
    return low


def carve_eyes_and_mouth_cavity(body: bpy.types.Object) -> None:
    """Cut REAL anatomical eye apertures (wrapping heavy lids cleanly around glossy eyeballs)
    and a REAL open mouth slit (extruded inward into a lip rim so jawOpen & mouthSnarl open
    a genuine hollow mouth exposing stained teeth with ZERO stretched flesh curtain!)."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # 1. Shape smooth heavy-lidded orbital rims around the recessed eyeballs BEFORE cutting apertures
    for eye_c in (EYE_L_POS, EYE_R_POS):
        for v in bm.verts:
            p = v.co
            if p.y > -0.060:
                continue
            dx = (p.x - eye_c.x) / 0.0128
            dz = (p.z - (eye_c.z - 0.0006)) / 0.0044
            r = math.hypot(dx, dz)
            if 0.85 <= r < 2.4:
                lid_ring = math.sin(min(1.0, (r - 0.85) / 1.55) * math.pi)
                lid_front = eye_c.y - EYE_RADIUS - (0.0046 if p.z >= eye_c.z - 0.001 else 0.0024)
                p.y = p.y * (1.0 - 0.85 * lid_ring) + min(p.y, lid_front) * (0.85 * lid_ring)

    # 2. Shape smooth anatomical upper & lower lips around the mouth slit
    for v in bm.verts:
        p = v.co
        if p.y > -0.055:
            continue
        dx = (p.x - MOUTH_CENTER.x) / 0.0225
        dz = (p.z - MOUTH_CENTER.z) / 0.0038
        r = math.hypot(dx, dz)
        if 0.85 <= r < 2.5:
            lip_ring = math.sin(min(1.0, (r - 0.85) / 1.65) * math.pi)
            lip_front = -0.1095 if p.z >= MOUTH_CENTER.z else -0.1072
            p.y = p.y * (1.0 - 0.80 * lip_ring) + min(p.y, lip_front) * (0.80 * lip_ring)

    # 3. Cut REAL openings inside the eye almond apertures and mouth slit (delete only inner aperture faces!)
    del_faces = []
    for f in bm.faces:
        c = f.calc_center_median()
        if c.y > -0.068:
            continue
        # Eye apertures (almond opening strictly inside eyelids -> glossy eyeballs shine cleanly!)
        in_eye = False
        for eye_c in (EYE_L_POS, EYE_R_POS):
            if math.hypot((c.x - eye_c.x) / 0.0112, (c.z - (eye_c.z - 0.0006)) / 0.0042) < 1.0:
                in_eye = True
                break
        # Mouth opening (narrow natural parted lip slit ~6mm tall x 40mm wide -> opens cleanly on jawOpen!)
        in_mouth = math.hypot((c.x - MOUTH_CENTER.x) / 0.0205, (c.z - MOUTH_CENTER.z) / 0.0032) < 1.0
        if in_eye or in_mouth:
            del_faces.append(f)

    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context="FACES")

    # 4. Extrude open eye & mouth boundary loops cleanly inward (+Y) to create realistic thick eyelid & lip rims!
    bm.edges.ensure_lookup_table()
    border_edges = [
        e for e in bm.edges
        if e.is_boundary and e.verts[0].co.y < -0.060 and 1.47 < e.verts[0].co.z < 1.60
    ]
    if border_edges:
        res = bmesh.ops.extrude_edge_only(bm, edges=border_edges)
        ext_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        for v in ext_verts:
            # Push inner lip/eyelid rim 9mm back toward skull/oral interior so there's real anatomical thickness!
            v.co.y += 0.009
            if v.co.z < 1.535:
                # Pull inner lip rim slightly toward mouth center Z so neutral lips look naturally full & closed
                v.co.z = v.co.z * 0.72 + MOUTH_CENTER.z * 0.28

    # Smooth gently around the sculpted face and ensure strictly consistent outward normals!
    bm.verts.ensure_lookup_table()
    rim_verts = [
        v for v in bm.verts
        if not v.is_boundary and v.co.y < -0.060 and 1.470 < v.co.z < 1.605 and abs(v.co.x) < 0.058
    ]
    for _ in range(3):
        bmesh.ops.smooth_vert(bm, verts=rim_verts, factor=0.30, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(body.data)
    bm.free()
    body.data.update()


# ---------------------------------------------------------------------------
# Step 2: UV unwrap, Cycles Metal GPU bake & photorealistic horror PBR maps
# ---------------------------------------------------------------------------

def unwrap_low_poly(body: bpy.types.Object) -> None:
    t0 = time.time()
    set_active(body)
    if not body.data.uv_layers:
        body.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(56.0), island_margin=0.004, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"  [UV] Smart UV Project completed in {time.time()-t0:.1f}s", flush=True)


def bake_from_high_poly(high_poly: bpy.types.Object, low_poly: bpy.types.Object) -> dict[str, Path]:
    """Cycles Metal GPU bake: Albedo (via pure EMIT for zero metallic attenuation), Tangent Normal, and AO."""
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    setup_cycles_metal(scene, samples=32)
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = 0.055
    scene.render.bake.max_ray_distance = 0.12
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"

    # Temporarily rewire high_poly's Base Color texture straight into Emission so EMIT bake
    # captures 100% pure unattenuated sRGB albedo (immune to Metallic=1.0 darkening in DIFFUSE bake!).
    hp_orig_mats = list(high_poly.data.materials)
    hp_emit_mat = None
    hp_base_img = None
    for m in hp_orig_mats:
        if m and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == "BSDF_PRINCIPLED":
                    inp = n.inputs["Base Color"]
                    if inp.is_linked and inp.links[0].from_node.type == "TEX_IMAGE":
                        hp_base_img = inp.links[0].from_node.image
                        break
    if hp_base_img is not None:
        hp_emit_mat = bpy.data.materials.new("_TmpHighEmit")
        nt_e = hp_emit_mat.node_tree
        nt_e.nodes.clear()
        out_e = nt_e.nodes.new("ShaderNodeOutputMaterial")
        em_e = nt_e.nodes.new("ShaderNodeEmission")
        tx_e = nt_e.nodes.new("ShaderNodeTexImage")
        tx_e.image = hp_base_img
        nt_e.links.new(tx_e.outputs["Color"], em_e.inputs["Color"])
        nt_e.links.new(em_e.outputs["Emission"], out_e.inputs["Surface"])

    # Give low_poly a temporary bake material with target Image Texture node
    tmp_mat = bpy.data.materials.new("_TmpBakeMat")
    nt = tmp_mat.node_tree
    img_node = nt.nodes.new("ShaderNodeTexImage")
    low_poly.data.materials.clear()
    low_poly.data.materials.append(tmp_mat)

    def _run_bake(bake_type: str, filename: str, colorspace: str, pass_filter: set[str] | None = None, samples: int = 32) -> Path:
        t0 = time.time()
        scene.cycles.samples = samples
        img = bpy.data.images.new(filename, width=BAKE_RES, height=BAKE_RES, alpha=False)
        img.colorspace_settings.name = colorspace
        img_node.image = img
        nt.nodes.active = img_node

        bpy.ops.object.select_all(action="DESELECT")
        high_poly.select_set(True)
        low_poly.select_set(True)
        bpy.context.view_layer.objects.active = low_poly

        kwargs: dict[str, Any] = {"type": bake_type}
        if pass_filter is not None:
            kwargs["pass_filter"] = pass_filter
        bpy.ops.object.bake(**kwargs)

        out_path = TEX_DIR / filename
        img.filepath_raw = str(out_path)
        img.file_format = "PNG"
        img.save()
        bpy.data.images.remove(img)
        print(f"  [Bake] {bake_type:8s} -> {out_path.name} ({BAKE_RES}px) in {time.time()-t0:.1f}s", flush=True)
        return out_path

    if hp_emit_mat is not None:
        high_poly.data.materials.clear()
        high_poly.data.materials.append(hp_emit_mat)
        albedo_path = _run_bake("EMIT", "bake_albedo_raw.png", "sRGB", samples=4)
        high_poly.data.materials.clear()
        for m in hp_orig_mats:
            high_poly.data.materials.append(m)
        bpy.data.materials.remove(hp_emit_mat)
    else:
        albedo_path = _run_bake("DIFFUSE", "bake_albedo_raw.png", "sRGB", pass_filter={"COLOR"}, samples=8)

    normal_path = _run_bake("NORMAL", "bake_normal_raw.png", "Non-Color", samples=8)
    ao_path = _run_bake("AO", "bake_ao_raw.png", "Non-Color", samples=32)

    # Also bake exact 32-bit float position & world-normal arrays directly in memory (zero PNG gamma distortion!)
    pos_np, nrm_w_np = _bake_position_and_world_normal_np(low_poly)

    low_poly.data.materials.clear()
    bpy.data.materials.remove(tmp_mat)
    return {
        "albedo_raw": albedo_path,
        "normal_raw": normal_path,
        "ao_raw": ao_path,
        "pos_np": pos_np,
        "nrm_np": nrm_w_np,
    }


def _bake_position_and_world_normal_np(low_poly: bpy.types.Object) -> tuple[np.ndarray, np.ndarray]:
    """Self-bake exact 32-bit float object position & world normal into UV space directly in memory."""
    scene = bpy.context.scene
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"
    scene.cycles.samples = 4

    def _emit_bake_np(mode: str) -> np.ndarray:
        mat = bpy.data.materials.new(f"_Tmp_{mode}")
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        emit = nt.nodes.new("ShaderNodeEmission")
        geom = nt.nodes.new("ShaderNodeNewGeometry")

        if mode == "POS":
            sep = nt.nodes.new("ShaderNodeSeparateXYZ")
            comb = nt.nodes.new("ShaderNodeCombineXYZ")
            nt.links.new(geom.outputs["Position"], sep.inputs["Vector"])
            for axis, lo, hi in (("X", -0.7, 0.7), ("Y", -0.3, 0.3), ("Z", 0.0, 1.8)):
                mr = nt.nodes.new("ShaderNodeMapRange")
                mr.clamp = True
                mr.inputs["From Min"].default_value = lo
                mr.inputs["From Max"].default_value = hi
                mr.inputs["To Min"].default_value = 0.0
                mr.inputs["To Max"].default_value = 1.0
                nt.links.new(sep.outputs[axis], mr.inputs["Value"])
                nt.links.new(mr.outputs["Result"], comb.inputs[axis])
            nt.links.new(comb.outputs["Vector"], emit.inputs["Color"])
        else:
            vec_mul = nt.nodes.new("ShaderNodeVectorMath")
            vec_mul.operation = "MULTIPLY_ADD"
            vec_mul.inputs[1].default_value = (0.5, 0.5, 0.5)
            vec_mul.inputs[2].default_value = (0.5, 0.5, 0.5)
            nt.links.new(geom.outputs["Normal"], vec_mul.inputs[0])
            nt.links.new(vec_mul.outputs["Vector"], emit.inputs["Color"])

        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

        img = bpy.data.images.new(f"_mem_{mode}", width=BAKE_RES, height=BAKE_RES, alpha=False, float_buffer=True)
        img.colorspace_settings.name = "Non-Color"
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.nodes.active = tex

        low_poly.data.materials.clear()
        low_poly.data.materials.append(mat)
        set_active(low_poly)
        bpy.ops.object.bake(type="EMIT")

        buf = np.empty(BAKE_RES * BAKE_RES * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        arr = buf.reshape(BAKE_RES, BAKE_RES, 4)[::-1, :, :3].copy()
        bpy.data.images.remove(img)
        bpy.data.materials.remove(mat)
        return arr

    return _emit_bake_np("POS"), _emit_bake_np("NRM")


def synthesize_commercial_pbr_maps(baked: dict[str, Any]) -> dict[str, Path]:
    """Enhance baked TRELLIS.2 maps with:
      1. Front-projected photorealistic facial bruising, dried blood, gaunt hollows & smock bloodstains
         from hero2-concept-apose.jpg (smoothly cosine-blended on front-facing surfaces only!).
      2. Clean back-of-head color healing (removes any dark voxel pit spot under the hair).
      3. High-contrast PBR Roughness map:
         - Hero_Skin: clammy 0.25-0.65 (wetter nose/brow/blood, drier cheeks/hands)
         - Hero_Cloth_*: dry weathered fabric 0.80-0.92 vs wet crimson bloodstains 0.15-0.28!
         - Hero_Boots: scuffed leather 0.38-0.72 vs muddy soles 0.18-0.30!
      4. Micro-detail Normal map enhancement (skin pores, cloth weave, blood bump) blended onto
         the Cycles-baked tangent-space normal map!
    """
    t0 = time.time()
    albedo = load_image_np_topdown(baked["albedo_raw"], "Non-Color")[:, :, :3]
    normal_ts = load_image_np_topdown(baked["normal_raw"], "Non-Color")[:, :, :3]
    ao = load_image_np_topdown(baked["ao_raw"], "Non-Color")[:, :, 0]
    pos_enc = baked["pos_np"]
    nrm_enc = baked["nrm_np"]
    concept = load_image_np_topdown(CONCEPT_IMG, "Non-Color")[:, :, :3]

    # Decode exact 3D position & world normal per UV texel
    px = pos_enc[:, :, 0] * 1.4 - 0.7
    py = pos_enc[:, :, 1] * 0.6 - 0.3
    pz = pos_enc[:, :, 2] * 1.8
    nx = nrm_enc[:, :, 0] * 2.0 - 1.0
    ny = nrm_enc[:, :, 1] * 2.0 - 1.0
    nz = nrm_enc[:, :, 2] * 2.0 - 1.0

    # Front-facing weight (character faces -Y -> front has ny < 0)
    front_w = smoothstep(0.18, 0.72, -ny)

    # Exact orthographic projection from 3D (px, pz) -> concept photo pixel (u_c, v_c)
    # Anchored to measured eyes: X=±0.0305 <-> px=449.5±20.5, Z=1.572 <-> py=138 (scale = 0.001512 m/px)
    cH, cW, _ = concept.shape
    scale_m_per_px = 0.001512
    # Face/upper-body uses exact eye-anchored projection; lower body uses overall bbox alignment
    u_face = 449.5 + px / scale_m_per_px
    v_face = 138.0 + (1.572 - pz) / scale_m_per_px

    # Bilinear sample concept image
    u0 = np.clip(np.floor(u_face).astype(np.int32), 0, cW - 2)
    v0 = np.clip(np.floor(v_face).astype(np.int32), 0, cH - 2)
    du = np.clip(u_face - u0, 0.0, 1.0)[..., None]
    dv = np.clip(v_face - v0, 0.0, 1.0)[..., None]
    c_samp = (
        concept[v0, u0] * (1.0 - du) * (1.0 - dv)
        + concept[v0, u0 + 1] * du * (1.0 - dv)
        + concept[v0 + 1, u0] * (1.0 - du) * dv
        + concept[v0 + 1, u0 + 1] * du * dv
    )

    # Reject studio backdrop pixels (neutral gray ~0.48 with tiny saturation) from projection
    c_sat = c_samp.max(axis=-1) - c_samp.min(axis=-1)
    c_bg_dist = np.linalg.norm(c_samp - np.array([0.478, 0.478, 0.478], dtype=np.float32), axis=-1)
    valid_concept = smoothstep(0.035, 0.085, c_bg_dist)

    # 1. Strong, crystal-sharp face/neck projection (Z in [1.34, 1.635], |X| < 0.11, front-facing)
    face_zone = (
        smoothstep(1.32, 1.38, pz)
        * (1.0 - smoothstep(1.615, 1.648, pz))
        * (1.0 - smoothstep(0.058, 0.095, np.abs(px)))
        * front_w
        * valid_concept
    )
    # Darken carved oral cavity interior so mouth depth looks genuinely wet and dark
    mouth_interior = (
        (1.0 - smoothstep(0.014, 0.028, np.abs(px)))
        * (1.0 - smoothstep(0.004, 0.011, np.abs(pz - MOUTH_CENTER.z)))
        * smoothstep(-0.098, -0.078, py)
    )
    # Darken deep orbital socket interior behind eyeballs
    eye_l_d = np.hypot((px - EYE_L_POS.x) / 0.015, (pz - EYE_L_POS.z) / 0.0085)
    eye_r_d = np.hypot((px - EYE_R_POS.x) / 0.015, (pz - EYE_R_POS.z) / 0.0085)
    eye_socket_in = (1.0 - smoothstep(0.75, 1.15, np.minimum(eye_l_d, eye_r_d))) * smoothstep(-0.102, -0.091, py)

    # Also project crisp chest/smock bloodstain & collar detail (Z in [0.95, 1.38], |X| < 0.25)
    chest_zone = (
        smoothstep(0.92, 1.02, pz)
        * (1.0 - smoothstep(1.36, 1.42, pz))
        * (1.0 - smoothstep(0.20, 0.28, np.abs(px)))
        * smoothstep(0.35, 0.80, -ny)
        * valid_concept
    ) * 0.58

    # Blend concept photo detail seamlessly onto Cycles-baked TRELLIS.2 albedo!
    proj_w = np.clip(face_zone * 0.90 + chest_zone, 0.0, 0.92)[..., None]
    out_albedo = albedo * (1.0 - proj_w) + c_samp * proj_w

    # Heal back-of-head / scalp dark artifact into cohesive filthy dark hair-scalp base (#2a231e >= #1c1613)
    scalp_zone = (
        smoothstep(1.52, 1.56, pz) * smoothstep(-0.01, 0.04, py)
        + smoothstep(1.625, 1.655, pz)
        + smoothstep(1.44, 1.49, pz) * smoothstep(0.015, 0.055, py)
    )
    scalp_zone = np.clip(scalp_zone, 0.0, 1.0)[..., None]
    scalp_base = np.array([0.16, 0.13, 0.11], dtype=np.float32)  # sRGB ~#29211c (well above #1c1613)
    out_albedo = out_albedo * (1.0 - scalp_zone * 0.78) + scalp_base * (scalp_zone * 0.78)

    # Deepen eye socket interior & recessed dark wet mouth cavity
    out_albedo = out_albedo * (1.0 - mouth_interior[..., None] * 0.88) + np.array([0.07, 0.018, 0.018], dtype=np.float32) * (mouth_interior[..., None] * 0.88)
    out_albedo = out_albedo * (1.0 - eye_socket_in[..., None] * 0.65) + np.array([0.09, 0.055, 0.052], dtype=np.float32) * (eye_socket_in[..., None] * 0.65)

    # Subtle AO crevice grounding (suppress raw high-poly forehead crease AO on front forehead!)
    forehead_ao_clean = smoothstep(1.575, 1.605, pz) * front_w * (1.0 - smoothstep(0.045, 0.075, np.abs(px)))
    ao_clean = ao * (1.0 - forehead_ao_clean) + 1.0 * forehead_ao_clean
    ao_factor = 0.78 + 0.22 * np.clip(ao_clean, 0.0, 1.0)
    out_albedo = np.clip(out_albedo * ao_factor[..., None], 0.0, 1.0)

    # Detect crimson/dried bloodstain pixels across face, neck, and smock for wet-blood specular contrast!
    r_c, g_c, b_c = out_albedo[:, :, 0], out_albedo[:, :, 1], out_albedo[:, :, 2]
    blood_score = smoothstep(0.06, 0.18, r_c - np.maximum(g_c, b_c) * 1.18) * smoothstep(0.05, 0.22, r_c) * (1.0 - smoothstep(0.55, 0.75, g_c))

    # Deterministic multi-frequency micro-noise for skin pores, fabric weave, and leather grain
    H, W = pz.shape
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    # Fast deterministic hash-free multi-sine organic grain (zero tiling seams in 3D space!)
    n1 = np.sin(px * 410.0 + py * 370.0) * np.cos(pz * 430.0 - px * 290.0)
    n2 = np.sin(px * 1180.0 - pz * 1090.0) * np.cos(py * 1240.0 + pz * 970.0)
    n3 = np.sin(xx * 0.55) * np.cos(yy * 0.55)  # fine cotton weave
    micro = 0.5 * n1 + 0.35 * n2 + 0.15 * n3

    # Build region-aware PBR Roughness map (strictly honoring horror flashlight contrast targets!):
    # - Skin (head/neck/forearms/hands): clammy 0.28..0.62 (oilier forehead/nose/bruises/sweat, drier hands)
    # - Smock & Trousers: dry matte fabric 0.80..0.92, dropping to WET 0.16..0.28 on bloodstains & muddy hems!
    # - Boots: worn leather 0.40..0.68, wet muddy soles 0.20..0.30!
    is_head_neck = smoothstep(1.37, 1.42, pz) * (1.0 - scalp_zone.squeeze())
    is_hand_forearm = smoothstep(0.31, 0.36, np.abs(px)) * smoothstep(0.76, 0.82, pz)
    is_skin = np.clip(is_head_neck + is_hand_forearm, 0.0, 1.0)
    is_boots = 1.0 - smoothstep(0.20, 0.24, pz)
    is_hair_scalp = scalp_zone.squeeze()

    # Base dry fabric roughness 0.82..0.92
    rough = 0.86 + 0.05 * micro
    # Clammy matte-satin skin roughness: 0.42..0.66 (never waxy plastic under harsh 5600K flashlight!)
    t_zone = np.exp(-((px / 0.045) ** 2 + ((pz - 1.56) / 0.055) ** 2)) * front_w
    skin_rough = np.clip(0.60 - 0.16 * t_zone + 0.07 * micro, 0.34, 0.68)
    rough = rough * (1.0 - is_skin) + skin_rough * is_skin
    # Boots: worn scuffed leather 0.42..0.68, wet mud at soles (Z < 0.06)
    boot_sole_wet = 1.0 - smoothstep(0.03, 0.08, pz)
    boot_rough = np.clip(0.56 - 0.32 * boot_sole_wet + 0.10 * micro, 0.18, 0.72)
    rough = rough * (1.0 - is_boots) + boot_rough * is_boots
    # Scalp hair: greasy 0.40..0.55
    rough = rough * (1.0 - is_hair_scalp) + (0.46 + 0.06 * micro) * is_hair_scalp
    # Wet glistening bloodstains & wet mouth cavity: drop roughness sharply to 0.16-0.24!
    wet_blood = np.clip(blood_score * 0.95 + mouth_interior, 0.0, 1.0)
    rough = rough * (1.0 - wet_blood) + (0.17 + 0.04 * np.abs(micro)) * wet_blood
    rough = np.clip(rough, 0.15, 0.93)

    # Enhance tangent-space normal map with subtle micro-relief (pores on face, fabric weave on cloth, blood edges)
    # Compute luminance gradient from final albedo + micro noise for crisp tactile normal bump under raking flashlight!
    luma = 0.299 * out_albedo[:, :, 0] + 0.587 * out_albedo[:, :, 1] + 0.114 * out_albedo[:, :, 2]
    bump_h = luma * 0.45 + micro * (0.045 * is_skin + 0.035 * (1.0 - is_skin))
    gx = np.zeros_like(bump_h)
    gy = np.zeros_like(bump_h)
    gx[:, 1:-1] = (bump_h[:, 2:] - bump_h[:, :-2]) * 0.5
    gy[1:-1, :] = (bump_h[2:, :] - bump_h[:-2, :]) * 0.5
    bump_strength = 1.45 * is_skin + 1.85 * (1.0 - is_skin)

    # Suppress high-poly forehead/mouth-corner voxel scar in baked normal map on head (replace with clean micro-pore relief!)
    nts = normal_ts * 2.0 - 1.0
    head_flat = smoothstep(1.43, 1.48, pz)
    flat_n = np.zeros_like(nts)
    flat_n[:, :, 2] = 1.0
    nts = nts * (1.0 - head_flat[..., None] * 0.88) + flat_n * (head_flat[..., None] * 0.88)
    nts[:, :, 0] = np.clip(nts[:, :, 0] - gx * bump_strength, -0.95, 0.95)
    nts[:, :, 1] = np.clip(nts[:, :, 1] + gy * bump_strength, -0.95, 0.95)
    nlen = np.maximum(1e-5, np.linalg.norm(nts, axis=-1, keepdims=True))
    out_normal = (nts / nlen) * 0.5 + 0.5

    # Save final maps
    albedo_out = TEX_DIR / "hero2_albedo.png"
    normal_out = TEX_DIR / "hero2_normal.png"
    rough_out = TEX_DIR / "hero2_roughness.png"
    ao_out = TEX_DIR / "hero2_ao.png"

    ones = np.ones((H, W, 1), dtype=np.float32)
    save_np_image(np.concatenate([out_albedo, ones], axis=-1), albedo_out, "sRGB")
    save_np_image(np.concatenate([out_normal, ones], axis=-1), normal_out, "Non-Color")
    save_np_image(np.concatenate([rough[..., None], rough[..., None], rough[..., None], ones], axis=-1), rough_out, "Non-Color")
    save_np_image(np.concatenate([ao[..., None], ao[..., None], ao[..., None], ones], axis=-1), ao_out, "Non-Color")

    print(
        f"  [PBR] Synthesized 2K maps in {time.time()-t0:.1f}s | blood_px={(blood_score > 0.3).mean()*100:.2f}% | "
        f"rough_range=[{rough.min():.2f}, {rough.max():.2f}]",
        flush=True,
    )
    return {
        "albedo": albedo_out,
        "normal": normal_out,
        "roughness": rough_out,
        "ao": ao_out,
    }


def assign_body_materials(body: bpy.types.Object, maps: dict[str, Path]) -> dict[str, bpy.types.Material]:
    """Create and assign 5 region-separated PBR materials on HeroUpstairs_Body:
    Hero_Skin, Hero_Hair, Hero_Cloth_Smock, Hero_Cloth_Trousers, Hero_Boots."""
    img_albedo = bpy.data.images.load(str(maps["albedo"]), check_existing=False)
    img_albedo.colorspace_settings.name = "sRGB"
    img_albedo.pack()

    img_normal = bpy.data.images.load(str(maps["normal"]), check_existing=False)
    img_normal.colorspace_settings.name = "Non-Color"
    img_normal.pack()

    img_rough = bpy.data.images.load(str(maps["roughness"]), check_existing=False)
    img_rough.colorspace_settings.name = "Non-Color"
    img_rough.pack()

    def make_mat(name: str, normal_strength: float, spec_ior: float, coat_weight: float = 0.0, coat_rough: float = 0.25) -> bpy.types.Material:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = _find_principled(mat)
        bsdf.inputs["Metallic"].default_value = 0.0
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = spec_ior
        if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
            bsdf.inputs["Coat Weight"].default_value = coat_weight
            bsdf.inputs["Coat Roughness"].default_value = coat_rough

        t_alb = nt.nodes.new("ShaderNodeTexImage")
        t_alb.image = img_albedo
        nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])

        t_rgh = nt.nodes.new("ShaderNodeTexImage")
        t_rgh.image = img_rough
        nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])

        t_nrm = nt.nodes.new("ShaderNodeTexImage")
        t_nrm.image = img_normal
        nrm_map = nt.nodes.new("ShaderNodeNormalMap")
        nrm_map.inputs["Strength"].default_value = normal_strength
        nt.links.new(t_nrm.outputs["Color"], nrm_map.inputs["Color"])
        nt.links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    mats = {
        "Hero_Skin": make_mat("Hero_Skin", normal_strength=0.85, spec_ior=0.45, coat_weight=0.03, coat_rough=0.32),
        "Hero_Hair": make_mat("Hero_Hair", normal_strength=0.85, spec_ior=0.40, coat_weight=0.04, coat_rough=0.42),
        "Hero_Cloth_Smock": make_mat("Hero_Cloth_Smock", normal_strength=1.05, spec_ior=0.35),
        "Hero_Cloth_Trousers": make_mat("Hero_Cloth_Trousers", normal_strength=1.05, spec_ior=0.32),
        "Hero_Boots": make_mat("Hero_Boots", normal_strength=1.0, spec_ior=0.48),
    }

    body.data.materials.clear()
    slot_names = ["Hero_Skin", "Hero_Hair", "Hero_Cloth_Smock", "Hero_Cloth_Trousers", "Hero_Boots"]
    for sname in slot_names:
        body.data.materials.append(mats[sname])

    # Classify every polygon cleanly into its anatomical/garment material slot!
    # Keep entire front forehead up to Z=1.665 as Hero_Skin so there is ZERO boxy polygon seam on forehead!
    counts = [0] * 5
    for poly in body.data.polygons:
        c = poly.center
        ax = abs(c.x)
        if c.z < 0.225:
            idx = 4  # Hero_Boots
        elif c.z < 0.605:
            idx = 3  # Hero_Cloth_Trousers (below torn smock hem)
        elif c.z > 1.385:
            # Only rear/top scalp strictly behind forehead (c.y > 0.025) gets Hero_Hair on body;
            # front forehead stays Hero_Skin seamlessly underneath the sculpted 3D HeroUpstairs_Hair!
            if (c.z > 1.50 and c.y > 0.025) or (c.z > 1.44 and c.y > 0.040):
                idx = 1  # Hero_Hair
            else:
                idx = 0  # Hero_Skin (face, forehead & neck)
        elif c.z > 0.78 and ax > 0.325:
            # Forearms & hands (note left sleeve is torn high ~0.27, right sleeve rolled ~0.34)
            if (c.x > 0.295) or (c.x < -0.355):
                idx = 0  # Hero_Skin (exposed scarred forearms + splayed hands)
            else:
                idx = 2  # Hero_Cloth_Smock
        elif c.z < 0.80 and ax < 0.08 and c.y < 0.02:
            # Center gap between coat panels exposing dark trousers
            idx = 3  # Hero_Cloth_Trousers
        else:
            idx = 2  # Hero_Cloth_Smock
        poly.material_index = idx
        counts[idx] += 1

    print(
        "  [Materials] Body face assignment: "
        + ", ".join(f"{n}={c}" for n, c in zip(slot_names, counts)),
        flush=True,
    )
    return mats


# ---------------------------------------------------------------------------
# Step 3: Separate Wet Corneal Eyes, Recessed Oral Cavity + Teeth, and Matted Hair
# ---------------------------------------------------------------------------

def create_eye_texture() -> bpy.types.Image:
    """Generate photorealistic sunken dead human eye texture: muted clouded-gray bloodshot sclera
    (organic corner erythema, NO cartoony radial spokes), realistic large dark iris, and deep pupil."""
    W = H = 512
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = (xx / (W - 1)) * 2.0 - 1.0
    v = (yy / (H - 1)) * 2.0 - 1.0
    r = np.hypot(u, v)
    ang = np.arctan2(v, u)

    # Organic blotchy capillary redness only toward outer corners (horizontal |u| > 0.55)
    corner = smoothstep(0.45, 0.92, np.abs(u)) * (1.0 - smoothstep(0.15, 0.65, np.abs(v)))
    blotch = 0.5 + 0.5 * np.sin(u * 19.0 + np.cos(v * 23.0) * 1.7) * np.cos(v * 29.0 - u * 11.0)
    vein_soft = corner * smoothstep(0.35, 0.85, blotch)

    # Muted dim dead sclera (NOT bright white — reads naturally under harsh 5600K flashlight!)
    sclera = np.zeros((H, W, 3), dtype=np.float32)
    shadow_edge = smoothstep(0.50, 0.98, r)
    # Upper eyelid cast shadow baked softly onto top of sclera (v < 0 is top of image!)
    lid_shadow = smoothstep(0.15, -0.65, v) * 0.42
    sclera[:, :, 0] = (0.46 - 0.16 * shadow_edge + 0.08 * vein_soft) * (1.0 - lid_shadow)
    sclera[:, :, 1] = (0.43 - 0.17 * shadow_edge - 0.11 * vein_soft) * (1.0 - lid_shadow)
    sclera[:, :, 2] = (0.39 - 0.16 * shadow_edge - 0.11 * vein_soft) * (1.0 - lid_shadow)

    # Realistic human iris proportion (r in [0.20, 0.48]): clouded dark slate-hazel with fine stroma + dark limbus
    fibers = 0.5 + 0.30 * np.sin(ang * 54.0 + np.sin(r * 26.0)) + 0.20 * np.cos(ang * 91.0 - r * 14.0)
    limbus = smoothstep(0.38, 0.48, r)
    iris = np.zeros((H, W, 3), dtype=np.float32)
    iris[:, :, 0] = (0.14 + 0.08 * fibers) * (1.0 - 0.72 * limbus) * (1.0 - lid_shadow * 0.5)
    iris[:, :, 1] = (0.13 + 0.07 * fibers) * (1.0 - 0.72 * limbus) * (1.0 - lid_shadow * 0.5)
    iris[:, :, 2] = (0.12 + 0.06 * fibers) * (1.0 - 0.72 * limbus) * (1.0 - lid_shadow * 0.5)

    pupil_m = 1.0 - smoothstep(0.185, 0.220, r)
    iris_m = 1.0 - smoothstep(0.465, 0.495, r)

    rgb = sclera * (1.0 - iris_m[..., None]) + iris * iris_m[..., None]
    rgb = rgb * (1.0 - pupil_m[..., None]) + np.array([0.012, 0.011, 0.012], dtype=np.float32) * pupil_m[..., None]
    rgb = np.clip(rgb, 0.0, 1.0)
    rgba = np.concatenate([rgb, np.ones((H, W, 1), dtype=np.float32)], axis=-1)
    return save_np_image(rgba, TEX_DIR / "hero2_eye_albedo.png", "sRGB")


def build_wet_corneal_eyes() -> tuple[bpy.types.Object, bpy.types.Material]:
    """Create separate left & right glossy wet corneal eyeballs (`Hero_Eye`)."""
    eye_img = create_eye_texture()
    mat = bpy.data.materials.new("Hero_Eye")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = _find_principled(mat)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.04
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.44
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.90
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.02

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = eye_img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    for eye_c in (EYE_L_POS, EYE_R_POS):
        res = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=EYE_RADIUS)
        verts = res["verts"]
        # Subtle slight dead-stare divergence (~3 deg) for unsettling horror look
        for v in verts:
            # Slightly bulge front cornea (-Y) for realistic wet glint catchlight
            if v.co.y < -EYE_RADIUS * 0.5:
                v.co.y -= 0.0014 * ((-v.co.y / EYE_RADIUS - 0.5) / 0.5)
            v.co += eye_c
        # Assign front-projected radial UVs so iris faces straight -Y!
        vert_set = set(verts)
        for f in bm.faces:
            if f.verts[0] not in vert_set:
                continue
            for loop in f.loops:
                rel = loop.vert.co - eye_c
                # Front (-Y) maps to center (0.5, 0.5)
                if rel.y <= 0.0:
                    u = 0.5 + (rel.x / (EYE_RADIUS * 1.02)) * 0.48
                    v_coord = 0.5 + (rel.z / (EYE_RADIUS * 1.02)) * 0.48
                else:
                    # Back of eyeball -> sclera border
                    u = 0.96
                    v_coord = 0.5
                loop[uv_layer].uv = (max(0.01, min(0.99, u)), max(0.01, min(0.99, v_coord)))

    mesh = bpy.data.meshes.new("HeroUpstairs_EyesMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("HeroUpstairs_Eyes", mesh)
    bpy.context.collection.objects.link(obj)
    print(f"  [Eyes] Built glossy wet corneal eyeballs: {sum(len(p.vertices)-2 for p in mesh.polygons)} tris", flush=True)
    return obj, mat


def build_oral_cavity_and_teeth() -> tuple[bpy.types.Object, bpy.types.Material]:
    """Create recessed dark wet oral cavity + uneven stained upper/lower teeth (`Hero_Teeth`)."""
    # Create procedural teeth + wet dark gums/cavity texture (top half = stained teeth, bottom half = dark wet gums/cavity)
    W = H = 256
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / (W - 1)
    v = yy / (H - 1)  # 0=top (stained yellow-ivory enamel), 1=bottom (dark wet crimson cavity)
    stain = 0.5 + 0.5 * np.sin(u * 38.0) * np.cos(v * 22.0)

    # Top half (v < 0.48): stained plaque/blood-rimmed teeth
    enamel = np.zeros((H, W, 3), dtype=np.float32)
    enamel[:, :, 0] = 0.62 - 0.18 * stain - 0.16 * smoothstep(0.32, 0.48, v)
    enamel[:, :, 1] = 0.56 - 0.22 * stain - 0.30 * smoothstep(0.32, 0.48, v)
    enamel[:, :, 2] = 0.42 - 0.20 * stain - 0.28 * smoothstep(0.32, 0.48, v)

    # Bottom half (v >= 0.48): dark wet crimson-black interior oral cavity & gums
    cavity = np.zeros((H, W, 3), dtype=np.float32)
    cavity[:, :, 0] = 0.14 - 0.08 * smoothstep(0.62, 0.95, v)
    cavity[:, :, 1] = 0.035 - 0.025 * smoothstep(0.62, 0.95, v)
    cavity[:, :, 2] = 0.035 - 0.025 * smoothstep(0.62, 0.95, v)

    m = smoothstep(0.45, 0.52, v)[..., None]
    rgb = np.clip(enamel * (1.0 - m) + cavity * m, 0.0, 1.0)
    teeth_img = save_np_image(np.concatenate([rgb, np.ones((H, W, 1), dtype=np.float32)], axis=-1), TEX_DIR / "hero2_teeth_albedo.png", "sRGB")

    mat = bpy.data.materials.new("Hero_Teeth")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = _find_principled(mat)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.20
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.85
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = teeth_img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    # Track vertex group membership: lower jaw teeth/gums move cleanly with jawOpen!
    deform_layer = bm.verts.layers.deform.new()

    def tag_uv(verts_list, u_range, v_range):
        vset = set(verts_list)
        for f in bm.faces:
            if f.verts[0] not in vset:
                continue
            for loop in f.loops:
                loop[uv_layer].uv = (
                    0.5 * (u_range[0] + u_range[1]),
                    0.5 * (v_range[0] + v_range[1]),
                )

    # 1. Open C-shaped dark wet oral cavity pocket seated BEHIND the teeth (delete front face so it NEVER blocks teeth!)
    cav = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=1.0)
    cav_del = []
    cav_keep = []
    for v in cav["verts"]:
        if v.co.y < -0.25:
            cav_del.append(v)
            continue
        v.co = mathutils.Vector((
            v.co.x * 0.024,
            MOUTH_CENTER.y + 0.024 + v.co.y * 0.018,
            MOUTH_CENTER.z + v.co.z * 0.018,
        ))
        cav_keep.append(v)
    if cav_del:
        bmesh.ops.delete(bm, geom=cav_del, context="VERTS")
    cav_set = set(cav_keep)
    cav_faces = [f for f in bm.faces if f.verts[0] in cav_set]
    bmesh.ops.reverse_faces(bm, faces=cav_faces)
    for f in cav_faces:
        for loop in f.loops:
            loop[uv_layer].uv = (0.5, 0.12)

    # 2. Upper & Lower dental arches recessed cleanly BEHIND neutral lips -> flash vividly on snarl/jawOpen!
    rng = np.random.default_rng(77)
    for arch_idx, (z_off, is_lower) in enumerate([(0.0042, False), (-0.0052, True)]):
        for i in range(10):
            t = (i / 9.0) * 2.0 - 1.0
            ang = t * math.radians(60.0)
            tx = math.sin(ang) * 0.0178
            ty = MOUTH_CENTER.y + 0.0142 + (1.0 - math.cos(ang)) * 0.012
            tooth_w = 0.0018 if abs(t) < 0.35 else 0.0016
            tooth_h = (0.0038 if abs(t) < 0.35 else 0.0034) * float(rng.uniform(0.86, 1.10))
            tooth_d = 0.0018
            tres = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=1.0)
            tverts = tres["verts"]
            rot_z = mathutils.Matrix.Rotation(-ang, 3, "Z")
            tilt = float(rng.uniform(-0.10, 0.10))
            rot_y = mathutils.Matrix.Rotation(tilt, 3, "Y")
            for v in tverts:
                local = mathutils.Vector((v.co.x * tooth_w, v.co.y * tooth_d, v.co.z * tooth_h))
                world_p = rot_z @ (rot_y @ local) + mathutils.Vector((tx, ty, MOUTH_CENTER.z + z_off))
                v.co = world_p
                if is_lower:
                    v[deform_layer][0] = 1.0  # tag as lower-jaw tooth for FACS!
            tset = set(tverts)
            for f in bm.faces:
                if f.verts[0] not in tset:
                    continue
                for loop in f.loops:
                    # Tip of tooth = cleaner enamel (V=0.88), gumline = stained/bloody (V=0.58)
                    vz = loop.vert.co.z - (MOUTH_CENTER.z + z_off)
                    gum_t = 1.0 if (vz > 0 and not is_lower) or (vz < 0 and is_lower) else 0.0
                    loop[uv_layer].uv = (float(0.15 + 0.7 * (i / 9.0)), 0.60 if gum_t else 0.86)

    mesh = bpy.data.meshes.new("HeroUpstairs_MouthMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("HeroUpstairs_Mouth", mesh)
    bpy.context.collection.objects.link(obj)
    # Create matching vertex group slot 0 for lower jaw identification during FACS creation
    obj.vertex_groups.new(name="_LowerJawTeeth")
    print(f"  [Mouth] Built recessed oral cavity + 20 stained teeth: {sum(len(p.vertices)-2 for p in mesh.polygons)} tris", flush=True)
    return obj, mat


def build_matted_horror_hair(body: bpy.types.Object) -> tuple[bpy.types.Object, bpy.types.Material]:
    """Build organic sculpted matted greasy shoulder-length hair (`Hero_Hair`, lifted >= #1c1613)
    framing temples, gaunt cheeks, back of skull, and draping cleanly past the collar."""
    # Generate strand-streaked greasy dark brown-gray hair albedo (>= #241d19, well above #1c1613 floor!)
    W = H = 512
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / (W - 1)
    v = yy / (H - 1)  # v=0 root, v=1 matted tips
    strands = (
        0.5
        + 0.28 * np.sin(u * 140.0 + np.sin(v * 9.0) * 1.4)
        + 0.22 * np.sin(u * 310.0 - v * 6.0)
    )
    grime = 0.5 + 0.5 * np.sin(u * 23.0 + v * 17.0)
    # Darker realistic greasy unwashed brown-gray hair (#231c18..#3d342c, strictly >= #1c1613!)
    gray_streak = smoothstep(0.78, 0.95, np.sin(u * 53.0 + 0.7) * 0.5 + 0.5) * 0.11
    rgb = np.zeros((H, W, 3), dtype=np.float32)
    rgb[:, :, 0] = 0.135 + 0.075 * strands + 0.025 * grime + gray_streak
    rgb[:, :, 1] = 0.112 + 0.062 * strands + 0.020 * grime + gray_streak
    rgb[:, :, 2] = 0.095 + 0.052 * strands + 0.016 * grime + gray_streak
    tip_dust = smoothstep(0.60, 1.0, v) * 0.035
    rgb = np.clip(rgb + tip_dust[..., None], 0.115, 0.65)
    hair_alb = save_np_image(np.concatenate([rgb, np.ones((H, W, 1), dtype=np.float32)], axis=-1), TEX_DIR / "hero2_hair_albedo.png", "sRGB")

    # Strand-aligned normal map + greasy roughness map (0.36..0.56)
    gx = np.zeros_like(strands)
    gx[:, 1:-1] = (strands[:, 2:] - strands[:, :-2]) * 3.8
    hn = np.zeros((H, W, 3), dtype=np.float32)
    hn[:, :, 0] = np.clip(-gx, -0.7, 0.7) * 0.5 + 0.5
    hn[:, :, 1] = 0.5
    hn[:, :, 2] = np.sqrt(np.maximum(0.1, 1.0 - np.clip(gx, -0.7, 0.7) ** 2)) * 0.5 + 0.5
    hair_nrm = save_np_image(np.concatenate([hn, np.ones((H, W, 1), dtype=np.float32)], axis=-1), TEX_DIR / "hero2_hair_normal.png", "Non-Color")

    hr = np.clip(0.50 + 0.16 * (1.0 - strands) - 0.06 * grime, 0.42, 0.68)
    hair_rgh = save_np_image(np.concatenate([hr[..., None], hr[..., None], hr[..., None], ones], axis=-1) if False else np.concatenate([hr[..., None], hr[..., None], hr[..., None], np.ones((H, W, 1), dtype=np.float32)], axis=-1), TEX_DIR / "hero2_hair_roughness.png", "Non-Color")

    mat = bpy.data.materials.new("Hero_Hair")
    existing = bpy.data.materials.get("Hero_Hair")
    if existing is not None and existing is not mat:
        bpy.data.materials.remove(mat)
        mat = existing
        mat.node_tree.nodes.clear()
        out_node = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        mat.node_tree.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    else:
        bsdf = _find_principled(mat)

    nt = mat.node_tree
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.36
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.05
        bsdf.inputs["Coat Roughness"].default_value = 0.45
    t_alb = nt.nodes.new("ShaderNodeTexImage")
    t_alb.image = hair_alb
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])
    t_rgh = nt.nodes.new("ShaderNodeTexImage")
    t_rgh.image = hair_rgh
    nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    t_nrm = nt.nodes.new("ShaderNodeTexImage")
    t_nrm.image = hair_nrm
    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = 0.80
    nt.links.new(t_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    # Build BVH of body mesh so every hair strand hugs the EXACT skull/neck/collar surface cleanly!
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bvhtree = mathutils.bvhtree.BVHTree.FromObject(body, depsgraph)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rng = np.random.default_rng(2026)

    # 1. Smooth fitted rear/top scalp under-cap strictly BEHIND the forehead hairline (zero boxy forehead seam!)
    cap = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=1.0)
    cap_del = []
    for v in cap["verts"]:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        # Keep only rear & top crown strictly behind forehead (ny >= -0.02 or nz >= 0.65)
        if (ny < -0.02 and nz < 0.65) or nz < -0.75:
            cap_del.append(v)
            continue
        p = mathutils.Vector((nx * 0.072, 0.012 + ny * 0.084, 1.592 + nz * 0.086))
        front_tuck = float(smoothstep(0.05, -0.35, ny))
        hit_loc, hit_nrm, _, _ = bvhtree.find_nearest(p)
        if hit_loc is not None:
            clearance = 0.0025 * (1.0 - front_tuck) - 0.004 * front_tuck
            if (p - hit_loc).dot(hit_nrm) < clearance:
                p = hit_loc + hit_nrm * clearance
        v.co = p
    if cap_del:
        bmesh.ops.delete(bm, geom=cap_del, context="VERTS")
    for f in bm.faces:
        for loop in f.loops:
            p = loop.vert.co
            u_c = (math.atan2(p.x, p.y) / (2.0 * math.pi)) % 1.0
            v_c = max(0.05, min(0.95, (p.z - 1.48) / 0.22))
            loop[uv_layer].uv = (u_c, v_c)

    def add_hair_lock(points: list[mathutils.Vector], widths: list[float], thicknesses: list[float], u_off: float) -> None:
        """Create a smooth organic flat-ribbon hair sheet/clump with curved dome profile."""
        n_seg = len(points)
        rings = []
        for i, p in enumerate(points):
            if i == 0:
                tang = (points[1] - points[0]).normalized()
            elif i == n_seg - 1:
                tang = (points[-1] - points[-2]).normalized()
            else:
                tang = (points[i + 1] - points[i - 1]).normalized()
            out_dir = p - mathutils.Vector((0.0, 0.004, min(p.z, 1.585)))
            out_dir.z *= 0.25
            if out_dir.length < 1e-4:
                out_dir = mathutils.Vector((0.0, 1.0, 0.0))
            out_dir.normalize()
            side = tang.cross(out_dir)
            if side.length < 1e-4:
                side = mathutils.Vector((1.0, 0.0, 0.0))
            side.normalize()
            out_dir = side.cross(tang).normalized()

            w = widths[i] * 0.5
            th = thicknesses[i] * 0.5
            ring = [
                bm.verts.new(p - side * w),
                bm.verts.new(p + out_dir * th),
                bm.verts.new(p + side * w),
                bm.verts.new(p - out_dir * th * 0.25),
            ]
            rings.append(ring)

        for i in range(n_seg - 1):
            r0 = rings[i]
            r1 = rings[i + 1]
            v0 = i / max(1, n_seg - 1)
            v1 = (i + 1) / max(1, n_seg - 1)
            for k in range(4):
                kn = (k + 1) % 4
                try:
                    f = bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
                    u0 = (u_off + k * 0.22) % 1.0
                    u1 = (u_off + (k + 1) * 0.22) % 1.0
                    for loop, uv in zip(f.loops, [(u0, 1.0 - v0), (u1, 1.0 - v0), (u1, 1.0 - v1), (u0, 1.0 - v1)]):
                        loop[uv_layer].uv = uv
                except ValueError:
                    pass
        tip_v = bm.verts.new(points[-1] + (points[-1] - points[-2]).normalized() * 0.010)
        for k in range(4):
            kn = (k + 1) % 4
            try:
                f = bm.faces.new((rings[-1][k], rings[-1][kn], tip_v))
                for loop in f.loops:
                    loop[uv_layer].uv = (u_off, 0.02)
            except ValueError:
                pass

    # 2. Generate 34 broad overlapping matted hair sheets + Catmull-Clark Subsurf (level 1)
    #    with horizontal rounded crown tangents (ZERO sharp A-frame peak!) and smooth cheek framing (ZERO kink!).
    num_locks = 36
    for idx in range(num_locks):
        layer = idx % 3
        frac = idx / num_locks
        # Start at phi=0.84 rad (~48 deg) so ALL vertical drape locks frame strictly OUTSIDE the temples/cheeks!
        phi = 0.84 + frac * (2.0 * math.pi - 1.68)
        phi += float(rng.uniform(-0.04, 0.04))

        backness = (1.0 - math.cos(phi)) * 0.5
        part_side = 1.0 if math.sin(phi) >= 0 else -1.0

        # Smooth rounded parting line on crown (horizontal tangent across X=0 -> zero A-frame tent peak!)
        root_x = part_side * float(rng.uniform(0.000, 0.004))
        root_y = -0.044 + backness * 0.072 + float(rng.uniform(-0.006, 0.006))

        end_z = 1.405 - backness * 0.025 + float(rng.uniform(-0.040, 0.048))
        if backness < 0.25:
            end_z = float(rng.uniform(1.395, 1.460))

        n_pts = 7
        pts: list[mathutils.Vector] = []
        widths: list[float] = []
        thicks: list[float] = []
        base_w = (0.068 if layer == 0 else (0.046 if layer == 1 else 0.022)) * float(rng.uniform(0.86, 1.18))
        base_t = (0.0075 if layer == 0 else (0.0055 if layer == 1 else 0.0038))
        wave_freq = float(rng.uniform(2.4, 3.8))
        wave_phase = float(rng.uniform(0.0, 6.28))
        wave_x = float(rng.uniform(0.004, 0.011)) * (1.2 if layer == 2 else 0.7)
        flare_out = float(rng.uniform(0.004, 0.016))

        crown_c = mathutils.Vector((0.0, 0.006, 1.592))
        rx_skull = 0.077 + 0.005 * layer
        ry_skull = 0.090 + 0.005 * layer
        rz_skull = 0.085 + 0.003 * layer

        for s in range(n_pts):
            t = s / (n_pts - 1)
            if t <= 0.50:
                u_arc = t / 0.50
                elev = (math.pi * 0.5) * (1.0 - u_arc)
                ce, se = math.cos(elev), math.sin(elev)
                px = root_x * (1.0 - ce) + math.sin(phi) * rx_skull * ce
                py = root_y * (1.0 - ce) + (crown_c.y - math.cos(phi) * ry_skull) * ce
                pz = crown_c.z + rz_skull * se
            else:
                u_drop = (t - 0.50) / 0.50
                ang = phi + math.sin(u_drop * wave_freq + wave_phase) * 0.12
                r_flare = 1.0 + (0.14 + flare_out * 3.5) * (u_drop ** 1.35)
                px = math.sin(ang) * rx_skull * r_flare + math.sin(u_drop * wave_freq + wave_phase) * wave_x
                py = crown_c.y - math.cos(ang) * ry_skull * r_flare + math.cos(u_drop * wave_freq + wave_phase) * (wave_x * 0.5)
                pz = crown_c.z * (1.0 - u_drop) + end_z * u_drop

            # Smooth cheek-clearance push: keep ALL framing strands cleanly outside cheekbones (|X| >= 0.074)!
            if py < -0.025 and pz < 1.635:
                push = float(smoothstep(-0.025, -0.065, py)) * float(smoothstep(1.635, 1.565, pz))
                min_x = 0.074 + 0.004 * layer
                if abs(px) < min_x:
                    target_px = math.copysign(min_x, px if abs(px) > 1e-4 else part_side)
                    px = px * (1.0 - push) + target_px * push

            p = mathutils.Vector((px, py, pz))
            hit_loc, hit_nrm, _, _ = bvhtree.find_nearest(p)
            if hit_loc is not None:
                clearance = 0.003 + 0.0028 * layer
                if (p - hit_loc).dot(hit_nrm) < clearance:
                    p = hit_loc + hit_nrm * clearance
            pts.append(p)
            taper = (1.0 - 0.90 * (t ** 1.75)) * (0.60 + 0.40 * math.sin(min(1.0, t * 3.0) * math.pi * 0.5))
            widths.append(base_w * max(0.08, taper))
            thicks.append(base_t * max(0.15, 1.0 - 0.80 * t))

        add_hair_lock(pts, widths, thicks, u_off=float(rng.uniform(0.0, 1.0)))

    # 3. Soft rounded forehead-temple parting ribbons hugging skull contour smoothly into temple hair (no wing flare!)
    for side in (-1.0, 1.0):
        for j, (y_off, z_end, w_s) in enumerate([(-0.058, 1.565, 0.028), (-0.042, 1.515, 0.024)]):
            pts = []
            widths = []
            thicks = []
            for s in range(7):
                t = s / 6.0
                px = side * (0.002 + 0.078 * math.sin(t * math.pi * 0.50))
                py = y_off * math.cos(t * math.pi * 0.48) + (-0.015 + 0.015 * j) * math.sin(t * math.pi * 0.50)
                pz = (1.672 - 0.004 * j) * math.cos(t * math.pi * 0.35) + z_end * (1.0 - math.cos(t * math.pi * 0.35))
                p = mathutils.Vector((px, py, pz))
                hit_loc, hit_nrm, _, _ = bvhtree.find_nearest(p)
                if hit_loc is not None and (p - hit_loc).dot(hit_nrm) < 0.003:
                    p = hit_loc + hit_nrm * 0.003
                pts.append(p)
                widths.append(w_s * (1.0 - 0.72 * (t ** 1.4)))
                thicks.append(0.0045 * (1.0 - 0.65 * t))
            add_hair_lock(pts, widths, thicks, u_off=0.18 + 0.25 * j)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("HeroUpstairs_HairMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("HeroUpstairs_Hair", mesh)
    bpy.context.collection.objects.link(obj)
    # Apply 1 level of Catmull-Clark Subdivision so crown curves & matted strands are organic & smooth!
    sub = obj.modifiers.new("SmoothHair", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    set_active(obj)
    bpy.ops.object.modifier_apply(modifier=sub.name)
    obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
    print(f"  [Hair] Built sculpted smooth matted shoulder-length hair: {sum(len(p.vertices)-2 for p in obj.data.polygons)} tris", flush=True)
    return obj, mat


# ---------------------------------------------------------------------------
# Step 4: Author ALL 16 Exact FACS Morph Targets
# ---------------------------------------------------------------------------

def author_16_facs_shapekeys(body: bpy.types.Object, mouth: bpy.types.Object) -> None:
    """Author all 16 exact FACS shape keys on HeroUpstairs_Body (and jaw-synced morphs on HeroUpstairs_Mouth)."""
    v_co = np.empty(len(body.data.vertices) * 3, dtype=np.float32)
    body.data.vertices.foreach_get("co", v_co)
    base = v_co.reshape(-1, 3).copy()
    x, y, z = base[:, 0], base[:, 1], base[:, 2]

    # Front-face mask so facial morphs NEVER pull back-of-head vertices
    face_front = smoothstep(-0.045, -0.075, -y) * smoothstep(1.42, 1.46, z)  # note -y > 0.075 means y < -0.075

    def gauss3(cx: float, cy: float, cz: float, sx: float, sy: float, sz: float) -> np.ndarray:
        return np.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2 + ((z - cz) / sz) ** 2))

    # Precompute clean anatomical facial falloff masks
    # Note: +X is character Left (_L), -X is character Right (_R)!
    def eye_upper_mask(ex: float) -> np.ndarray:
        return gauss3(ex, EYE_L_POS.y - 0.008, EYE_L_POS.z + 0.007, 0.017, 0.024, 0.009) * face_front

    def eye_lower_mask(ex: float) -> np.ndarray:
        return gauss3(ex, EYE_L_POS.y - 0.008, EYE_L_POS.z - 0.009, 0.018, 0.024, 0.008) * face_front

    def brow_mask(ex: float) -> np.ndarray:
        return gauss3(ex, EYE_L_POS.y - 0.010, EYE_L_POS.z + 0.024, 0.025, 0.030, 0.016) * face_front

    def cheek_mask(ex: float) -> np.ndarray:
        return gauss3(ex * 1.15, EYE_L_POS.y - 0.005, EYE_L_POS.z - 0.032, 0.026, 0.032, 0.024) * face_front

    def sneer_mask(sx: float) -> np.ndarray:
        return gauss3(sx * 0.017, NOSE_TIP.y + 0.010, NOSE_TIP.z - 0.008, 0.017, 0.028, 0.018) * face_front

    # Lower-jaw rotation mask (below mouth slit Z=1.505, smoothly tapering across cheeks to TMJ hinge!)
    jaw_below = 1.0 - smoothstep(MOUTH_CENTER.z - 0.003, MOUTH_CENTER.z + 0.008, z)
    jaw_front = smoothstep(-0.020, -0.068, -y)  # front jaw/chin
    jaw_lat = 1.0 - smoothstep(0.038, 0.068, np.abs(x))
    jaw_neck_stop = smoothstep(1.430, 1.462, z)
    jaw_w = jaw_below * jaw_front * jaw_lat * jaw_neck_stop

    # Upper lip mask (above mouth slit Z=1.505, below nose base Z=1.530)
    upper_lip_w = (
        smoothstep(MOUTH_CENTER.z - 0.002, MOUTH_CENTER.z + 0.005, z)
        * (1.0 - smoothstep(MOUTH_CENTER.z + 0.016, MOUTH_CENTER.z + 0.030, z))
        * (1.0 - smoothstep(0.020, 0.038, np.abs(x)))
        * smoothstep(0.075, 0.095, -y)
    )

    # Mouth corners mask
    corner_l = gauss3(0.026, MOUTH_CENTER.y, MOUTH_CENTER.z, 0.015, 0.024, 0.014) * face_front
    corner_r = gauss3(-0.026, MOUTH_CENTER.y, MOUTH_CENTER.z, 0.015, 0.024, 0.014) * face_front

    def rotate_jaw(pts_arr: np.ndarray, weights: np.ndarray, angle_deg: float) -> np.ndarray:
        """Rotate vertices smoothly around TMJ hinge (X-axis pitch opening downward and slightly back)."""
        ang = math.radians(angle_deg)
        ca, sa = math.cos(ang), math.sin(ang)
        rel = pts_arr - np.array([JAW_HINGE.x, JAW_HINGE.y, JAW_HINGE.z], dtype=np.float32)
        # Positive rotation around +X tilts front (-Y) downward (-Z)!
        # Let's check right-hand rule around +X: y' = y*cos - z*sin, z' = y*sin + z*cos.
        # For y = -0.08 (front), sin(+ang) > 0 => z' = y*sin < 0 (DOWNWARD)! Exact!
        ry = rel[:, 1] * ca - rel[:, 2] * sa
        rz = rel[:, 1] * sa + rel[:, 2] * ca
        delta = np.zeros_like(pts_arr)
        delta[:, 1] = (ry - rel[:, 1]) * weights
        delta[:, 2] = (rz - rel[:, 2]) * weights
        return delta

    deltas: dict[str, np.ndarray] = {}

    # 1-2. blink_L / blink_R
    for side, ex in [("L", EYE_L_POS.x), ("R", EYE_R_POS.x)]:
        d = np.zeros_like(base)
        mu = eye_upper_mask(ex)
        ml = eye_lower_mask(ex)
        d[:, 2] += -0.0115 * mu + 0.0042 * ml
        d[:, 1] += -0.0028 * mu  # curve over eyeball cornea instead of clipping into it!
        deltas[f"blink_{side}"] = d

    # 3-4. eyeWide_L / eyeWide_R
    for side, ex in [("L", EYE_L_POS.x), ("R", EYE_R_POS.x)]:
        d = np.zeros_like(base)
        mu = eye_upper_mask(ex)
        mb = brow_mask(ex)
        d[:, 2] += 0.0095 * mu + 0.0045 * mb
        d[:, 1] += 0.0025 * mu
        deltas[f"eyeWide_{side}"] = d

    # 5-6. browDown_L / browDown_R
    for side, ex, sgn in [("L", EYE_L_POS.x, 1.0), ("R", EYE_R_POS.x, -1.0)]:
        d = np.zeros_like(base)
        mb = brow_mask(ex)
        d[:, 2] += -0.0115 * mb
        d[:, 0] += -sgn * 0.0055 * mb  # furrow inward toward glabella
        d[:, 1] += -0.0055 * mb  # brow overhangs eyes menacingly
        deltas[f"browDown_{side}"] = d

    # 7. browInnerUp
    d = np.zeros_like(base)
    glab = gauss3(0.0, EYE_L_POS.y - 0.012, EYE_L_POS.z + 0.026, 0.024, 0.028, 0.016) * face_front
    d[:, 2] += 0.011 * glab
    d[:, 1] += -0.002 * glab
    deltas["browInnerUp"] = d

    # 8-9. noseSneer_L / noseSneer_R
    for side, sgn in [("L", 1.0), ("R", -1.0)]:
        d = np.zeros_like(base)
        ms = sneer_mask(sgn)
        d[:, 2] += 0.011 * ms
        d[:, 0] += sgn * 0.004 * ms
        d[:, 1] += -0.003 * ms
        deltas[f"noseSneer_{side}"] = d

    # 10-11. cheekSquint_L / cheekSquint_R
    for side, ex in [("L", EYE_L_POS.x), ("R", EYE_R_POS.x)]:
        d = np.zeros_like(base)
        mc = cheek_mask(ex)
        ml = eye_lower_mask(ex)
        d[:, 2] += 0.0085 * mc + 0.0055 * ml
        d[:, 1] += -0.0045 * mc
        deltas[f"cheekSquint_{side}"] = d

    # 12. jawOpen (clean 17-deg TMJ hinge opening + slight lower lip rollout, zero chin over-stretch!)
    d_jaw = rotate_jaw(base, jaw_w, angle_deg=17.0)
    d_jaw[:, 2] -= 0.004 * (corner_l + corner_r)
    deltas["jawOpen"] = d_jaw

    # 13. mouthSnarl (feral upper lip curl exposing upper stained teeth cleanly + flared sneer + corner stretch!)
    d_snarl = np.zeros_like(base)
    d_snarl[:, 2] += 0.0145 * upper_lip_w
    d_snarl[:, 1] += -0.0045 * upper_lip_w
    d_snarl[:, 0] += 0.0070 * corner_l - 0.0070 * corner_r
    d_snarl[:, 2] -= 0.0030 * (corner_l + corner_r)
    d_snarl += 0.45 * (deltas["noseSneer_L"] + deltas["noseSneer_R"])
    d_snarl += rotate_jaw(base, jaw_w, angle_deg=5.0)
    deltas["mouthSnarl"] = d_snarl

    # 14. mouthOpenFrown (slack hollow groan: 13-deg jaw drop + heavy downturned mouth corners)
    d_frown = rotate_jaw(base, jaw_w, angle_deg=13.0)
    d_frown[:, 2] -= 0.013 * (corner_l + corner_r)
    d_frown[:, 0] += -0.003 * corner_l + 0.003 * corner_r
    deltas["mouthOpenFrown"] = d_frown

    # 15. painWince (asymmetric flinch grimace)
    d_wince = (
        0.85 * deltas["blink_L"]
        + 0.75 * deltas["blink_R"]
        + 0.70 * deltas["browDown_L"]
        + 0.50 * deltas["browDown_R"]
        + 0.85 * deltas["cheekSquint_L"]
        + 0.65 * deltas["noseSneer_L"]
    )
    d_wince[:, 0] += 0.008 * corner_l + 0.003 * corner_r
    d_wince[:, 2] += 0.006 * corner_l - 0.004 * corner_r
    deltas["painWince"] = d_wince

    # 16. headTwitchOffset (eerie micro-tilt/shear of head/jaw for horror idle twitch)
    head_w = smoothstep(1.425, 1.485, z)
    d_twitch = np.zeros_like(base)
    rel_h = base - np.array([HEAD_CENTER.x, HEAD_CENTER.y, 1.45], dtype=np.float32)
    ang_t = math.radians(6.5)
    ct, st = math.cos(ang_t), math.sin(ang_t)
    # Roll head around Y-axis slightly
    rx = rel_h[:, 0] * ct + rel_h[:, 2] * st
    rz = -rel_h[:, 0] * st + rel_h[:, 2] * ct
    d_twitch[:, 0] = (rx - rel_h[:, 0]) * head_w
    d_twitch[:, 2] = (rz - rel_h[:, 2]) * head_w
    deltas["headTwitchOffset"] = d_twitch

    # Write Basis + all 16 shape keys onto HeroUpstairs_Body
    body.shape_key_clear()
    body.shape_key_add(name="Basis", from_mix=False)
    for kname in FACS_NAMES:
        sk = body.shape_key_add(name=kname, from_mix=False)
        sk.slider_min = 0.0
        sk.slider_max = 1.0
        pos_new = (base + deltas[kname]).astype(np.float32)
        sk.data.foreach_set("co", pos_new.ravel())

    # Also author synchronized jaw morphs on HeroUpstairs_Mouth so lower teeth track jawOpen/mouthSnarl/mouthOpenFrown!
    m_co = np.empty(len(mouth.data.vertices) * 3, dtype=np.float32)
    mouth.data.vertices.foreach_get("co", m_co)
    m_base = m_co.reshape(-1, 3).copy()
    lower_w = np.zeros(len(mouth.data.vertices), dtype=np.float32)
    vg_lj = mouth.vertex_groups.get("_LowerJawTeeth")
    if vg_lj is not None:
        for i, v in enumerate(mouth.data.vertices):
            for g in v.groups:
                if g.group == vg_lj.index:
                    lower_w[i] = g.weight
        mouth.vertex_groups.remove(vg_lj)

    mouth.shape_key_clear()
    mouth.shape_key_add(name="Basis", from_mix=False)
    for kname in FACS_NAMES:
        sk = mouth.shape_key_add(name=kname, from_mix=False)
        sk.slider_min = 0.0
        sk.slider_max = 1.0
        if kname == "jawOpen":
            dm = rotate_jaw(m_base, lower_w, 22.0)
        elif kname == "mouthSnarl":
            dm = rotate_jaw(m_base, lower_w, 5.5)
        elif kname == "mouthOpenFrown":
            dm = rotate_jaw(m_base, lower_w, 12.0)
        elif kname == "headTwitchOffset":
            rel_m = m_base - np.array([HEAD_CENTER.x, HEAD_CENTER.y, 1.45], dtype=np.float32)
            ang_t = math.radians(6.5)
            ct, st = math.cos(ang_t), math.sin(ang_t)
            dm = np.zeros_like(m_base)
            dm[:, 0] = (rel_m[:, 0] * ct + rel_m[:, 2] * st) - rel_m[:, 0]
            dm[:, 2] = (-rel_m[:, 0] * st + rel_m[:, 2] * ct) - rel_m[:, 2]
        else:
            dm = np.zeros_like(m_base)
        sk.data.foreach_set("co", (m_base + dm).astype(np.float32).ravel())

    print(f"  [FACS] Authored all {len(FACS_NAMES)} exact FACS morph targets on Body & Mouth.", flush=True)


# ---------------------------------------------------------------------------
# Step 5: Build 31-Bone cmu_mb Humanoid Rig, Smooth Skin Weights & Retarget 10 Clips
# ---------------------------------------------------------------------------

def build_cmu_mb_armature() -> tuple[bpy.types.Object, dict[str, mathutils.Quaternion]]:
    """Create the exact 31-bone cmu_mb armature fitted to Hero #2's 1.68m A-pose joints,
    and return (armature_obj, dst_tpose_world_rots) for exact mocap_retarget alignment."""
    arm_data = bpy.data.armatures.new("HeroUpstairs_Rig")
    arm_obj = bpy.data.objects.new("HeroUpstairs_Rig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    set_active(arm_obj)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    # Exact A-pose joint positions measured directly on normalized 1.68m Hero #2 mesh!
    # Character faces -Y; Left is +X, Right is -X.
    # Spine / Center
    hips_h = (0.0, 0.008, 0.875)
    lback_h = (0.0, 0.012, 0.960)
    spine_h = (0.0, 0.016, 1.090)
    spine1_h = (0.0, 0.018, 1.225)
    neck_h = (0.0, 0.002, 1.365)
    neck1_h = (0.0, -0.004, 1.415)
    head_h = (0.0, -0.008, 1.465)
    head_t = (0.0, -0.010, 1.635)

    # Legs (symmetric X = ±0.105 .. ±0.122)
    def leg_pts(s: float):
        return {
            "hipjoint_h": (s * 0.005, 0.008, 0.875),
            "upleg_h": (s * 0.102, 0.010, 0.845),
            "leg_h": (s * 0.110, 0.012, 0.455),
            "foot_h": (s * 0.114, 0.025, 0.098),
            "toe_h": (s * 0.124, -0.072, 0.036),
            "toe_t": (s * 0.128, -0.155, 0.024),
        }

    # Arms (strict A-pose measured on Hero #2: shoulder->elbow->wrist->hand->fingers)
    def arm_pts(s: float):
        return {
            "sh_h": (s * 0.032, 0.014, 1.315),
            "arm_h": (s * 0.185, 0.018, 1.320),
            "fore_h": (s * 0.352, 0.000, 1.095),
            "hand_h": (s * 0.482, -0.028, 0.945),
            "fbase_h": (s * 0.518, -0.036, 0.915),
            "fidx_h": (s * 0.556, -0.044, 0.892),
            "fidx_t": (s * 0.592, -0.050, 0.875),
            "thumb_h": (s * 0.498, -0.042, 0.950),
            "thumb_t": (s * 0.548, -0.055, 0.962),
        }

    def add_bone(name: str, head: tuple[float, float, float], tail: tuple[float, float, float], parent_name: str | None = None, connected: bool = False) -> bpy.types.EditBone:
        b = eb.new(name)
        b.head = mathutils.Vector(head)
        b.tail = mathutils.Vector(tail)
        if parent_name:
            b.parent = eb[parent_name]
            b.use_connect = connected
        return b

    # Build 31-bone cmu_mb hierarchy
    add_bone("Hips", hips_h, lback_h, None)
    add_bone("LowerBack", lback_h, spine_h, "Hips", True)
    add_bone("Spine", spine_h, spine1_h, "LowerBack", True)
    add_bone("Spine1", spine1_h, neck_h, "Spine", True)
    add_bone("Neck", neck_h, neck1_h, "Spine1", True)
    add_bone("Neck1", neck1_h, head_h, "Neck", True)
    add_bone("Head", head_h, head_t, "Neck1", True)

    for prefix, tpref, s in [("Left", "L", 1.0), ("Right", "R", -1.0)]:
        lp = leg_pts(s)
        add_bone(f"{tpref}HipJoint", lp["hipjoint_h"], lp["upleg_h"], "Hips", False)
        add_bone(f"{prefix}UpLeg", lp["upleg_h"], lp["leg_h"], f"{tpref}HipJoint", True)
        add_bone(f"{prefix}Leg", lp["leg_h"], lp["foot_h"], f"{prefix}UpLeg", True)
        add_bone(f"{prefix}Foot", lp["foot_h"], lp["toe_h"], f"{prefix}Leg", True)
        add_bone(f"{prefix}ToeBase", lp["toe_h"], lp["toe_t"], f"{prefix}Foot", True)

        ap = arm_pts(s)
        add_bone(f"{prefix}Shoulder", ap["sh_h"], ap["arm_h"], "Spine1", False)
        add_bone(f"{prefix}Arm", ap["arm_h"], ap["fore_h"], f"{prefix}Shoulder", True)
        add_bone(f"{prefix}ForeArm", ap["fore_h"], ap["hand_h"], f"{prefix}Arm", True)
        add_bone(f"{prefix}Hand", ap["hand_h"], ap["fbase_h"], f"{prefix}ForeArm", True)
        add_bone(f"{prefix}FingerBase", ap["fbase_h"], ap["fidx_h"], f"{prefix}Hand", True)
        add_bone(f"{prefix}HandFinger1", ap["fidx_h"], ap["fidx_t"], f"{prefix}FingerBase", True)
        add_bone(f"{tpref}Thumb", ap["thumb_h"], ap["thumb_t"], f"{prefix}Hand", False)

    # Consistent clean bone rolls: spine/head/legs align Z toward -Y (front), arms align Z toward +Z (up)
    for b in eb:
        if any(k in b.name for k in ("Shoulder", "Arm", "ForeArm", "Hand", "Finger", "Thumb")):
            b.align_roll(mathutils.Vector((0.0, 0.0, 1.0)))
        else:
            b.align_roll(mathutils.Vector((0.0, -1.0, 0.0)))

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Compute EXACT T-pose world rotations for our A-pose armature!
    # In rest pose, legs/spine/head are ALREADY in vertical T-pose; only arms slope downward in A-pose.
    # Rotate LeftArm / RightArm upward around world Y-axis so the arm points straight horizontal (+/-X)!
    mocap_retarget._reset_pose(arm_obj)
    for side, sgn in [("Left", 1.0), ("Right", -1.0)]:
        b_arm = arm_obj.data.bones[f"{side}Arm"]
        arm_vec = (b_arm.tail_local - b_arm.head_local).normalized()
        target_vec = mathutils.Vector((sgn, 0.0, 0.0))
        q_world = arm_vec.rotation_difference(target_vec)
        # Convert world rotation delta into bone pose local quaternion
        rest_w = b_arm.matrix_local.to_3x3().normalized().to_quaternion()
        pb = arm_obj.pose.bones[f"{side}Arm"]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (rest_w.inverted() @ q_world @ rest_w).normalized()

    bpy.context.view_layer.update()
    arm_rot3 = arm_obj.matrix_world.to_3x3().normalized()
    dst_tpose_rots: dict[str, mathutils.Quaternion] = {}
    for pb in arm_obj.pose.bones:
        wrot = (arm_rot3 @ pb.matrix.to_3x3().normalized()).to_quaternion().normalized()
        dst_tpose_rots[pb.name] = wrot

    # Reset back to clean A-pose rest
    mocap_retarget._reset_pose(arm_obj)
    bpy.context.view_layer.update()

    print(f"  [Rig] Built 31-bone cmu_mb armature & exact A-to-T pose world calibration.", flush=True)
    return arm_obj, dst_tpose_rots


def skin_character_meshes(
    arm_obj: bpy.types.Object,
    body: bpy.types.Object,
    eyes: bpy.types.Object,
    mouth: bpy.types.Object,
    hair: bpy.types.Object,
) -> None:
    """Bind all character meshes to HeroUpstairs_Rig using anatomical domain-isolated smooth
    capsule weights (prevents armpit bat-wing pull and leg-to-leg coat webbing in extreme poses)."""
    t0 = time.time()

    # 1. Parent HeroUpstairs_Body to HeroUpstairs_Rig with Armature modifier
    body.parent = arm_obj
    mod_b = body.modifiers.new("Armature", "ARMATURE")
    mod_b.object = arm_obj
    body.vertex_groups.clear()

    # Precompute bone segments
    bones_info: dict[str, tuple[mathutils.Vector, mathutils.Vector]] = {
        b.name: (b.head_local.copy(), b.tail_local.copy()) for b in arm_obj.data.bones
    }
    vgroups: dict[str, bpy.types.VertexGroup] = {
        b.name: body.vertex_groups.new(name=b.name) for b in arm_obj.data.bones
    }

    LEFT_ARM_BONES = ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftFingerBase", "LeftHandFinger1", "LThumb"]
    RIGHT_ARM_BONES = ["RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightFingerBase", "RightHandFinger1", "RThumb"]
    TORSO_BONES = ["Hips", "LowerBack", "Spine", "Spine1"]
    HEAD_BONES = ["Spine1", "Neck", "Neck1", "Head"]
    LEFT_LEG_BONES = ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"]
    RIGHT_LEG_BONES = ["RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]

    def seg_dist(p: mathutils.Vector, bname: str) -> float:
        h, t = bones_info[bname]
        ab = t - h
        l2 = max(1e-8, ab.length_squared)
        u = max(0.0, min(1.0, (p - h).dot(ab) / l2))
        return (p - (h + ab * u)).length

    def add_soft_weights(vi: int, p: mathutils.Vector, candidates: list[str], sigma: float = 0.065) -> None:
        dists = [(b, seg_dist(p, b)) for b in candidates]
        dmin = min(d for _, d in dists)
        raw = [(b, math.exp(-((d - dmin) / sigma) ** 2)) for b, d in dists]
        raw.sort(key=lambda kv: kv[1], reverse=True)
        top = raw[:4]
        tot = sum(w for _, w in top)
        for b, w in top:
            if w / tot > 0.01:
                vgroups[b].add([vi], w / tot, "REPLACE")

    for v in body.data.vertices:
        p = v.co
        ax = abs(p.x)
        # Strict anatomical domain routing — eliminates armpit bat-wing & coat-to-arm sticking!
        if p.z >= 1.462:
            # Head: 100% rigid Head bone (keeps eyes/mouth/FACS undistorted)
            vgroups["Head"].add([v.index], 1.0, "REPLACE")
        elif p.z >= 1.355 and ax < 0.105:
            # Neck transition
            add_soft_weights(v.index, p, HEAD_BONES, sigma=0.045)
        elif ax >= 0.210 and p.z >= 0.780:
            # Clearly on the outstretched A-pose arms / sleeves / hands!
            arm_list = LEFT_ARM_BONES if p.x > 0 else RIGHT_ARM_BONES
            # Near shoulder deltoid cap (ax < 0.255, z > 1.18), include Spine1 subtly for smooth deltoid roll
            if ax < 0.255 and p.z > 1.18:
                add_soft_weights(v.index, p, arm_list[:2] + ["Spine1"], sigma=0.060)
            else:
                add_soft_weights(v.index, p, arm_list, sigma=0.045)
        elif p.z >= 1.18 and ax >= 0.165:
            # Shoulder / upper sleeve transition zone (above armpit crease Z=1.18!)
            arm_list = ["LeftShoulder", "LeftArm", "Spine1"] if p.x > 0 else ["RightShoulder", "RightArm", "Spine1"]
            add_soft_weights(v.index, p, arm_list, sigma=0.055)
        elif p.z >= 0.855:
            # Pure Torso & Upper Smock (NEVER touches Arm/ForeArm bones!)
            add_soft_weights(v.index, p, TORSO_BONES + (["LeftShoulder"] if p.x > 0.06 and p.z > 1.24 else (["RightShoulder"] if p.x < -0.06 and p.z > 1.24 else [])), sigma=0.075)
        elif p.z >= 0.560:
            # Lower smock skirt + pelvis/upper thighs: match side strictly (L vs R) + Hips so coat splits naturally with stride!
            leg_b = ["Hips", "LowerBack", "LeftUpLeg", "LeftLeg"] if p.x >= 0 else ["Hips", "LowerBack", "RightUpLeg", "RightLeg"]
            add_soft_weights(v.index, p, leg_b, sigma=0.085)
        else:
            # Lower legs, knees, ankles, boots: strictly isolated Left vs Right leg!
            leg_list = LEFT_LEG_BONES if p.x >= 0 else RIGHT_LEG_BONES
            add_soft_weights(v.index, p, leg_list, sigma=0.055)

    # Smooth transitions gently across joint loops (shoulders, elbows, hips, knees) without bleeding across armpit!
    set_active(body)
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.45, repeat=3, expand=0.0)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # 2. Rigidly skin Eyes and Mouth 100% to Head bone
    for sub in (eyes, mouth):
        sub.parent = arm_obj
        mod = sub.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
        vg = sub.vertex_groups.new(name="Head")
        vg.add(list(range(len(sub.data.vertices))), 1.0, "REPLACE")

    # 3. Skin Hair cleanly to Head + gentle Neck1/Spine1 blend on long shoulder-draping tips!
    hair.parent = arm_obj
    mod_h = hair.modifiers.new("Armature", "ARMATURE")
    mod_h.object = arm_obj
    vh = hair.vertex_groups.new(name="Head")
    vn = hair.vertex_groups.new(name="Neck1")
    vs = hair.vertex_groups.new(name="Spine1")
    for v in hair.data.vertices:
        z = v.co.z
        if z >= 1.47:
            vh.add([v.index], 1.0, "REPLACE")
        elif z >= 1.40:
            t = (z - 1.40) / 0.07
            vh.add([v.index], 0.45 + 0.55 * t, "REPLACE")
            vn.add([v.index], 0.55 * (1.0 - t), "REPLACE")
        else:
            t = max(0.0, (z - 1.34) / 0.06)
            vh.add([v.index], 0.20 + 0.25 * t, "REPLACE")
            vn.add([v.index], 0.45, "REPLACE")
            vs.add([v.index], 0.35 - 0.25 * t, "REPLACE")

    print(f"  [Skin] Bound & anatomically weighted all 4 character meshes in {time.time()-t0:.1f}s", flush=True)


def retarget_all_10_mocap_clips(
    arm_obj: bpy.types.Object,
    dst_tpose_rots: dict[str, mathutils.Quaternion],
    hero_meshes: list[bpy.types.Object],
) -> list[dict[str, Any]]:
    """Retarget all 10 optical CMU BVH + Quaternius CC0 clips onto HeroUpstairs_Rig using mocap_retarget."""
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1.0

    dst_local_rest = mocap_retarget._compute_bone_local_rest_rots(arm_obj)
    dst_hips_rest_z = (arm_obj.matrix_world @ arm_obj.data.bones["Hips"].head_local).z
    print(f"  [Mocap] Retargeting 10 clips (dst_hips_rest_z={dst_hips_rest_z:.3f}m)...", flush=True)

    # Clear existing NLA tracks
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    for tr in list(arm_obj.animation_data.nla_tracks):
        arm_obj.animation_data.nla_tracks.remove(tr)

    # Pre-import Quaternius glTF once for hit_head, hit_chest, collapse_death
    before_objs = set(bpy.data.objects)
    before_acts = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=QUATERNIUS_GLTF)
    q_objs = [o for o in bpy.data.objects if o not in before_objs]
    q_acts = [a for a in bpy.data.actions if a not in before_acts]
    quat_arm = next(o for o in q_objs if o.type == "ARMATURE")
    quat_tpose_rots = mocap_retarget._compute_rest_world_rots(quat_arm)
    quat_hips_z = (quat_arm.matrix_world @ quat_arm.data.bones["DEF-hips"].head_local).z
    quat_actions = {a.name: a for a in q_acts}

    reports: list[dict[str, Any]] = []
    baked_actions: list[tuple[str, bpy.types.Action]] = []

    for spec in mocap_retarget.CLIP_SPECS:
        t0 = time.time()
        cname = spec["name"]
        if spec["source"] == "cmu":
            bvh_path = os.path.join(MOCAP_DIR, spec["file"])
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
            src_arm = next(o for o in b_objs if o.type == "ARMATURE")
            scene.frame_set(1)
            bpy.context.view_layer.update()
            src_tpose_rots = {b.name: mocap_retarget._get_bone_world_rot(src_arm, b.name) for b in src_arm.data.bones}
            lf_head_z = mocap_retarget._get_bone_world_pos(src_arm, "LeftFoot").z
            hips_head_z = mocap_retarget._get_bone_world_pos(src_arm, "Hips").z
            src_hips_z = max(0.55, abs(hips_head_z - lf_head_z) + 0.08)

            start_f = max(4, int(spec["start_frame"]))
            end_f = int(spec["end_frame"])
            stride = int(spec.get("stride", 4))
            if spec.get("auto_loop_gait", False):
                start_f, end_f = mocap_retarget._find_best_gait_loop(src_arm, start_f, end_f, stride)
            frames = list(range(start_f, end_f + 1, stride))
            act, rep = mocap_retarget._retarget_clip_core(
                dst_arm=arm_obj,
                src_arm=src_arm,
                bone_map=mocap_retarget.CMU_TO_MPFB,
                dst_tpose_rots=dst_tpose_rots,
                dst_local_rest=dst_local_rest,
                src_tpose_rots=src_tpose_rots,
                frames=frames,
                clip_spec=spec,
                hero_meshes=hero_meshes,
                dst_hips_rest_z=dst_hips_rest_z,
                src_hips_rest_z=src_hips_z,
            )
            for o in b_objs:
                bpy.data.objects.remove(o, do_unlink=True)
            for a in b_acts:
                if a.users == 0:
                    bpy.data.actions.remove(a)
        else:
            q_act = quat_actions.get(spec["action"])
            if q_act is None:
                raise RuntimeError(f"Quaternius action {spec['action']} not found in {QUATERNIUS_GLTF}")
            if quat_arm.animation_data is None:
                quat_arm.animation_data_create()
            quat_arm.animation_data.action = q_act
            f0, f1 = int(round(q_act.frame_range[0])), int(round(q_act.frame_range[1]))
            frames = list(range(f0, f1 + 1))
            act, rep = mocap_retarget._retarget_clip_core(
                dst_arm=arm_obj,
                src_arm=quat_arm,
                bone_map=mocap_retarget.QUATERNIUS_TO_MPFB,
                dst_tpose_rots=dst_tpose_rots,
                dst_local_rest=dst_local_rest,
                src_tpose_rots=quat_tpose_rots,
                frames=frames,
                clip_spec=spec,
                hero_meshes=hero_meshes,
                dst_hips_rest_z=dst_hips_rest_z,
                src_hips_rest_z=quat_hips_z,
            )
        baked_actions.append((cname, act))
        reports.append(rep)
        print(f"    clip {cname:16s} frames={rep['frames']:3d} dur={rep['duration_s']:.2f}s min_z={rep['final_min_z_m']:.3f}m ({time.time()-t0:.1f}s)", flush=True)

    # Remove Quaternius helper objects & unreferenced actions
    for o in q_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in q_acts:
        if a.users == 0:
            bpy.data.actions.remove(a)

    # Push all 10 actions onto NLA tracks (glTF exporter exports every NLA track cleanly!)
    arm_obj.animation_data.action = None
    mocap_retarget._reset_pose(arm_obj)
    for cname, act in baked_actions:
        tr = arm_obj.animation_data.nla_tracks.new()
        tr.name = cname
        strip = tr.strips.new(name=cname, start=0, action=act)
        strip.action_frame_start = 0
        strip.action_frame_end = act.frame_range[1]
        tr.mute = True

    mocap_retarget._reset_pose(arm_obj)
    bpy.context.view_layer.update()
    return reports


# ---------------------------------------------------------------------------
# Step 6: Export optimized GLB & Render 5 Mandatory Harsh-Flashlight Cycles QA Shots
# ---------------------------------------------------------------------------

def export_hero_glb(arm_obj: bpy.types.Object, hero_meshes: list[bpy.types.Object]) -> float:
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in hero_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    # Reset all FACS weights to 0 and pose to rest before export
    mocap_retarget._reset_pose(arm_obj)
    for m in hero_meshes:
        if m.data.shape_keys:
            for kb in m.data.shape_keys.key_blocks:
                kb.value = 0.0
    bpy.context.view_layer.update()

    # Export using WebP image compression for crisp 2K textures inside ~6-12 MB GLB
    kwargs: dict[str, Any] = {
        "filepath": str(OUT_GLB),
        "export_format": "GLB",
        "use_selection": True,
        "export_yup": True,
        "export_apply": False,
        "export_texcoords": True,
        "export_normals": True,
        "export_tangents": False,
        "export_materials": "EXPORT",
        "export_image_format": "WEBP",
        "export_image_quality": 86,
        "export_skins": True,
        "export_all_influences": False,
        "export_morph": True,
        "export_morph_normal": True,
        "export_animations": True,
        "export_animation_mode": "NLA_TRACKS",
        "export_nla_strips_merged_animation_name": "",
        "export_optimize_animation_size": True,
        "export_anim_single_armature": True,
        "export_def_bones": False,
    }
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError:
        # Handle Blender 5.2 minor kwarg differences safely
        kwargs.pop("export_image_quality", None)
        kwargs.pop("export_nla_strips_merged_animation_name", None)
        bpy.ops.export_scene.gltf(**kwargs)

    sz_mb = OUT_GLB.stat().st_size / (1024 * 1024)
    print(f"[Export] Wrote {OUT_GLB} ({sz_mb:.2f} MB)", flush=True)
    return sz_mb


def render_5_harsh_flashlight_qa(
    arm_obj: bpy.types.Object,
    body: bpy.types.Object,
    mouth: bpy.types.Object,
) -> list[str]:
    """Render all 5 mandatory harsh 5600K directional flashlight Cycles Metal GPU QA shots."""
    scene = bpy.context.scene
    setup_cycles_metal(scene, samples=64)
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024

    # Dim cold hospital ambient fill (matches Latchlight bodycam corridor atmosphere!)
    world = bpy.data.worlds.new("HospitalQAWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.045, 0.055, 0.068, 1.0)
        bg.inputs[1].default_value = 0.55

    # Ground plane so grounded boots & contact shadows read honestly
    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "_QAFloor"
    fmat = bpy.data.materials.new("_QAFloorMat")
    fmat.use_nodes = True
    fbsdf = _find_principled(fmat)
    fbsdf.inputs["Base Color"].default_value = (0.06, 0.065, 0.07, 1.0)
    fbsdf.inputs["Roughness"].default_value = 0.72
    floor.data.materials.append(fmat)

    # Harsh 5600K directional bodycam flashlight (Spot light attached near camera!) + subtle cool rim
    flash_data = bpy.data.lights.new("_QAFlashlight", "SPOT")
    flash_data.color = (0.94, 0.97, 1.0)  # 5600K cold white LED
    flash_data.spot_size = math.radians(48.0)
    flash_data.spot_blend = 0.45
    flash_data.shadow_soft_size = 0.04  # harsh small flashlight lens!
    flash_obj = bpy.data.objects.new("_QAFlashlight", flash_data)
    bpy.context.collection.objects.link(flash_obj)

    fill_data = bpy.data.lights.new("_QAHospitalFill", "AREA")
    fill_data.color = (0.55, 0.70, 0.85)  # dim emergency corridor bounce
    fill_data.energy = 18.0
    fill_data.size = 2.0
    fill_obj = bpy.data.objects.new("_QAHospitalFill", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_obj.location = (-1.8, -1.6, 2.3)
    fill_obj.rotation_euler = (mathutils.Vector((0, 0, 1.1)) - fill_obj.location).to_track_quat("-Z", "Y").to_euler()

    rim_data = bpy.data.lights.new("_QABackRim", "AREA")
    rim_data.color = (0.60, 0.72, 0.88)
    rim_data.energy = 32.0
    rim_data.size = 1.4
    rim_obj = bpy.data.objects.new("_QABackRim", rim_data)
    bpy.context.collection.objects.link(rim_obj)
    rim_obj.location = (1.2, 2.0, 1.9)
    rim_obj.rotation_euler = (mathutils.Vector((0, 0, 1.2)) - rim_obj.location).to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("_QACam")
    cam = bpy.data.objects.new("_QACam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    def aim(obj, loc, target):
        obj.location = mathutils.Vector(loc)
        obj.rotation_euler = (mathutils.Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()

    def set_facs(values: dict[str, float]):
        for m in (body, mouth):
            if m.data.shape_keys:
                for kb in m.data.shape_keys.key_blocks:
                    if kb.name != "Basis":
                        kb.value = values.get(kb.name, 0.0)

    def render_shot(filename: str, cam_loc, target, lens: float, flash_energy: float, flash_offset=(0.10, 0.0, -0.06)) -> str:
        cam_data.lens = lens
        aim(cam, cam_loc, target)
        floc = (cam_loc[0] + flash_offset[0], cam_loc[1] + flash_offset[1], cam_loc[2] + flash_offset[2])
        flash_data.energy = flash_energy
        aim(flash_obj, floc, target)
        out_p = str(WORK_DIR / filename)
        scene.render.filepath = out_p
        bpy.ops.render.render(write_still=True)
        print(f"  [QA] Rendered {filename}", flush=True)
        return out_p

    out_paths: list[str] = []

    # Shot 1: 01_closeup_face_neutral.png (0.8m face close-up)
    mocap_retarget._reset_pose(arm_obj)
    set_facs({})
    bpy.context.view_layer.update()
    out_paths.append(render_shot("01_closeup_face_neutral.png", (0.04, -0.82, 1.56), (0.0, -0.05, 1.54), lens=72, flash_energy=36.0))

    # Shot 2: 02_closeup_face_snarl_facs.png (0.8m close-up with terrifying snarl FACS!)
    set_facs({
        "jawOpen": 0.85,
        "mouthSnarl": 0.85,
        "browDown_L": 0.90,
        "browDown_R": 0.90,
        "noseSneer_L": 0.70,
        "noseSneer_R": 0.70,
        "eyeWide_L": 0.45,
        "eyeWide_R": 0.45,
    })
    bpy.context.view_layer.update()
    out_paths.append(render_shot("02_closeup_face_snarl_facs.png", (0.05, -0.82, 1.55), (0.0, -0.05, 1.525), lens=72, flash_energy=36.0))

    # Shot 3: 03_fullbody_threequarter.png (2.5m three-quarter standing bodycam view)
    set_facs({"browDown_L": 0.35, "browDown_R": 0.35, "jawOpen": 0.20})
    bpy.context.view_layer.update()
    out_paths.append(render_shot("03_fullbody_threequarter.png", (1.25, -2.25, 1.12), (0.0, 0.0, 0.86), lens=44, flash_energy=255.0))

    # Shot 4: 04_pose_stalk_lunge.png (mid-stride lunge_reach optical mocap pose!)
    lunge_act = bpy.data.actions.get("lunge_reach")
    if lunge_act is not None:
        arm_obj.animation_data.action = lunge_act
        mid_f = int(lunge_act.frame_range[0] + (lunge_act.frame_range[1] - lunge_act.frame_range[0]) * 0.48)
        scene.frame_set(mid_f)
    set_facs({"jawOpen": 0.75, "mouthSnarl": 0.80, "browDown_L": 0.85, "browDown_R": 0.85, "noseSneer_L": 0.60, "noseSneer_R": 0.60})
    bpy.context.view_layer.update()
    # Aim camera at posed hips/chest position
    hips_w = arm_obj.matrix_world @ arm_obj.pose.bones["Hips"].head
    out_paths.append(render_shot(
        "04_pose_stalk_lunge.png",
        (hips_w.x + 1.35, hips_w.y - 2.15, 1.18),
        (hips_w.x, hips_w.y, max(0.72, hips_w.z)),
        lens=44,
        flash_energy=255.0,
    ))

    # Shot 5: 05_side_profile_back.png (1.5m side/back profile verifying hair/collar/back-smock continuity)
    arm_obj.animation_data.action = None
    mocap_retarget._reset_pose(arm_obj)
    set_facs({})
    bpy.context.view_layer.update()
    out_paths.append(render_shot(
        "05_side_profile_back.png",
        (-1.15, 1.65, 1.24),
        (0.0, 0.0, 1.02),
        lens=46,
        flash_energy=185.0,
        flash_offset=(-0.12, 0.0, -0.05),
    ))

    return out_paths


# ---------------------------------------------------------------------------
# Main entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    t_start = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # 1. Import high-poly TRELLIS.2 watertight mesh & build clean QuadriFlow retopo body
    high_poly = import_and_normalize_raw_ai(RAW_AI_GLB)
    body = build_retopo_body(high_poly)

    # 2. UV unwrap & Cycles Metal GPU bake high-poly -> low-poly
    unwrap_low_poly(body)
    baked = bake_from_high_poly(high_poly, body)

    # Remove high-poly now that baking is complete
    bpy.data.objects.remove(high_poly, do_unlink=True)

    # 3. Synthesize enhanced PBR textures (face concept projection + wet-blood roughness + micro-normals)
    pbr_maps = synthesize_commercial_pbr_maps(baked)
    assign_body_materials(body, pbr_maps)

    # 4. Build separate glossy wet corneal eyes, recessed oral cavity + teeth, and sculpted matted hair
    eyes, _ = build_wet_corneal_eyes()
    mouth, _ = build_oral_cavity_and_teeth()
    hair, _ = build_matted_horror_hair(body)
    hero_meshes = [body, eyes, mouth, hair]

    # 5. Author all 16 exact FACS morph targets
    author_16_facs_shapekeys(body, mouth)

    # 6. Build 31-bone cmu_mb rig, heat-skin & polish weights, and retarget all 10 optical mocap clips
    arm_obj, dst_tpose_rots = build_cmu_mb_armature()
    skin_character_meshes(arm_obj, body, eyes, mouth, hair)
    clip_reports = retarget_all_10_mocap_clips(arm_obj, dst_tpose_rots, hero_meshes)

    # 7. Export final optimized GLB
    sz_mb = export_hero_glb(arm_obj, hero_meshes)

    # 8. Render all 5 mandatory harsh-flashlight Cycles QA PNGs
    qa_paths = render_5_harsh_flashlight_qa(arm_obj, body, mouth)

    # 9. Write build report
    total_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in hero_meshes)
    per_mesh_tris = {m.name: sum(len(p.vertices) - 2 for p in m.data.polygons) for m in hero_meshes}
    mats_used = sorted({m.name for obj in hero_meshes for m in obj.data.materials if m is not None})
    report = {
        "glb": str(OUT_GLB),
        "size_mb": round(sz_mb, 3),
        "total_tris": total_tris,
        "per_mesh_tris": per_mesh_tris,
        "height_m": TARGET_HEIGHT,
        "materials": mats_used,
        "bones": [b.name for b in arm_obj.data.bones],
        "facs_morphs": FACS_NAMES,
        "clips": clip_reports,
        "qa_renders": qa_paths,
        "elapsed_s": round(time.time() - t_start, 1),
    }
    REPORT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\n[DONE] Hero #2 built in {report['elapsed_s']}s | tris={total_tris:,} | size={sz_mb:.2f} MB | mats={mats_used}", flush=True)


if __name__ == "__main__":
    main()
