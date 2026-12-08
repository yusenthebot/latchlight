#!/usr/bin/env python3
"""
Latchlight Milestone M2 Hero #2 (Upstairs Staff Infected) - Path-C Hybrid Pipeline
Reproducible headless Blender 5.2 LTS build script.

Architecture (100% commercial-clean, zero MakeHuman/MPFB2):
  1. Neck-down body/smock/trousers/boots/10 splayed fingers from native Apple Silicon MLX
     Microsoft TRELLIS.2-4B (MIT, 1024^3 O-Voxel watertight mesh), cleanly retopologized
     (~17.5k tris) with smoothed smock collar opening and repaired back-smock bake maps.
  2. Grafted Ten24 Studio Photogrammetry SubD-2 animation-ready quad head & neck
     (commercial with credit), sculpted into a clearly distinct gaunt middle-aged FEMALE
     hospital/facility technician: -15% bigonial jaw & chin width, slimmer nose bridge &
     softer tip, softer/higher arched female brow ridge, hollowed gaunt cheeks & temples,
     slimmer female neck seamlessly tucked inside the TRELLIS.2 smock collar, smoothed
     cranium dome, clean almond 3D eye sockets, traced 20-edge lip seam & dark wet cavity.
  3. Dedicated 2K cropped beard-free female horror Ten24 skin PBR maps (healed beard,
     mustache, sideburns, and knit collar preserving real photogrammetry pores & fine
     wrinkles, pale livid grade, deep sunken bruised eye hollows, dried dark-brown blood
     trickling from nose & mouth corner down chin/neck).
  4. Separate glossy wet corneal eyeballs (Hero_Eye), sculpted female dental arches with
     dark damp matte gums & worn stained teeth + tongue (Hero_Teeth), and 3-layer alpha-
     masked shoulder-length matted hair cards (Hero_Hair, lifted >= #1c1613, zero center
     scalp gap, zero noodle-tube ridges).
  5. All 16 exact FACS morph targets on the clean Ten24 facial loops (synced to teeth,
     eyes & hair), exact 31-bone cmu_mb rig, smooth domain-isolated skinning, and all 10
     retargeted CMU optical mocap + Quaternius CC0 animation clips.
  6. Exports assets/infected/hero_upstairs.glb (WebP PBR GLB) and renders all 5 harsh
     5600K directional flashlight Cycles Metal GPU QA shots to /tmp/latchlight-m2/hero2-trellis2/.

Usage:
  blender --background --python tools/blender/build_hero2_trellis2.py
"""

from __future__ import annotations

from collections import deque
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time
from typing import Any

import bmesh
import bpy
import mathutils
from mathutils.bvhtree import BVHTree
import numpy as np

# Ensure sibling tools/blender/mocap_retarget.py is importable
SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import mocap_retarget  # noqa: E402

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------

WORK_DIR = Path("/tmp/latchlight-m2/hero2-trellis2")
RAW_AI_GLB = WORK_DIR / "raw_trellis2_1024_clean.glb"
CONCEPT_IMG = WORK_DIR / "hero2-concept-apose.jpg"
TEX_DIR = WORK_DIR / "textures"

TEN24_DIR = Path("/tmp/latchlight-m2/ten24")
TEN24_OBJ = TEN24_DIR / "extracted/OBJ Package/OBJ/Export SubD/Ten24_Sample_OBJ_SubD_Level2.OBJ"
TEN24_COLOR_8K = TEN24_DIR / "extracted/OBJ Package/Colour Maps/JPG/Colour_8k.jpg"
TEN24_NORMAL_PSD = TEN24_DIR / "extracted/OBJ Package/Normal Maps/Level_02_Normal.PSD"
TEN24_COLOR_4K = TEN24_DIR / "colour_4k.png"
TEN24_NORMAL_4K = TEN24_DIR / "normal_4k.png"

OUT_GLB = REPO_ROOT / "assets" / "infected" / "hero_upstairs.glb"
REPORT_JSON = WORK_DIR / "build-report.json"

MOCAP_DIR = "/tmp/latchlight-r3/assets/mocap"
QUATERNIUS_GLTF = "/tmp/latchlight-r3/assets/quaternius/AnimationLibrary_Godot_Standard.gltf"

TARGET_HEIGHT = 1.68       # Distinct gaunt female silhouette (vs 1.78m Hero #1)
TEN24_REF_HEIGHT = 1.78    # Canonical Ten24 SubD-2 coordinate space for landmarks
BODY_BAKE_RES = 2048
HEAD_TEX_RES = 2048
HAIR_TEX_RES = 1024

# Exact Ten24 head+neck UV island bounds (Blender bottom-to-top v)
HEAD_U0, HEAD_U1 = 0.505, 0.995
HEAD_V0, HEAD_V1 = 0.035, 0.360

# Canonical Ten24 1.78m facial landmarks (transformed into final 1.68m female space after sculpt)
TEN24_EYE_L = mathutils.Vector((+0.0322, -0.0150, 1.6632))
TEN24_EYE_R = mathutils.Vector((-0.0308, -0.0155, 1.6632))
TEN24_EYE_RADIUS = 0.0124
TEN24_TMJ_PIVOT = mathutils.Vector((0.0, 0.020, 1.635))
TEN24_LIP_SEAM_V = 0.1636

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
# General Helpers
# ---------------------------------------------------------------------------

def set_active(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def setup_cycles_metal(scene: bpy.types.Scene, samples: int = 64) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dev in prefs.devices:
            dev.use = True
        scene.cycles.device = "GPU"
    except Exception:
        scene.cycles.device = "CPU"


def smoothstep(edge0: float, edge1: float, x: np.ndarray | float) -> np.ndarray | float:
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def ellipse_mask(
    uu: np.ndarray,
    vv: np.ndarray,
    cu: float,
    cv: float,
    ru: float,
    rv: float,
    power: float = 2.0,
) -> np.ndarray:
    d = np.sqrt(((uu - cu) / ru) ** 2 + ((vv - cv) / rv) ** 2)
    return np.clip(1.0 - np.clip(d, 0.0, 1.0) ** power, 0.0, 1.0)


def box_blur_2d(img: np.ndarray, radius: int, passes: int = 2) -> np.ndarray:
    """Fast pure-NumPy separable box blur (handles 2D or HxWxC arrays)."""
    if radius <= 0:
        return img.copy()
    out = img.astype(np.float32, copy=True)
    k = 2 * radius + 1
    for _ in range(passes):
        # Horizontal
        pad_x = np.pad(out, ((0, 0), (radius, radius)) + (((0, 0),) if out.ndim == 3 else ()), mode="edge")
        cs = np.cumsum(pad_x, axis=1, dtype=np.float64)
        if out.ndim == 3:
            z = np.zeros((out.shape[0], 1, out.shape[2]), dtype=np.float64)
        else:
            z = np.zeros((out.shape[0], 1), dtype=np.float64)
        cs = np.concatenate([z, cs], axis=1)
        out = ((cs[:, k:] - cs[:, :-k]) / k).astype(np.float32)
        # Vertical
        pad_y = np.pad(out, ((radius, radius), (0, 0)) + (((0, 0),) if out.ndim == 3 else ()), mode="edge")
        cs = np.cumsum(pad_y, axis=0, dtype=np.float64)
        if out.ndim == 3:
            z = np.zeros((1, out.shape[1], out.shape[2]), dtype=np.float64)
        else:
            z = np.zeros((1, out.shape[1]), dtype=np.float64)
        cs = np.concatenate([z, cs], axis=0)
        out = ((cs[k:, :] - cs[:-k, :]) / k).astype(np.float32)
    return out


def value_noise_2d(h: int, w: int, grid: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    g = rng.random((grid + 1, grid + 1), dtype=np.float32)
    ys = np.linspace(0.0, grid, h, dtype=np.float32)
    xs = np.linspace(0.0, grid, w, dtype=np.float32)
    y0 = np.clip(np.floor(ys).astype(np.int32), 0, grid - 1)
    x0 = np.clip(np.floor(xs).astype(np.int32), 0, grid - 1)
    ty = (ys - y0)
    tx = (xs - x0)
    ty = ty * ty * (3.0 - 2.0 * ty)
    tx = tx * tx * (3.0 - 2.0 * tx)
    v00 = g[y0[:, None], x0[None, :]]
    v10 = g[y0[:, None], x0[None, :] + 1]
    v01 = g[y0[:, None] + 1, x0[None, :]]
    v11 = g[y0[:, None] + 1, x0[None, :] + 1]
    return (v00 * (1.0 - tx[None, :]) + v10 * tx[None, :]) * (1.0 - ty[:, None]) + (
        v01 * (1.0 - tx[None, :]) + v11 * tx[None, :]
    ) * ty[:, None]


def fbm_2d(h: int, w: int, octaves: list[tuple[int, float]], seed: int = 101) -> np.ndarray:
    acc = np.zeros((h, w), dtype=np.float32)
    tot = 0.0
    for idx, (grid, weight) in enumerate(octaves):
        acc += value_noise_2d(h, w, grid, seed + idx * 31) * weight
        tot += weight
    return np.clip(acc / max(tot, 1e-6), 0.0, 1.0)


def resize_bilinear(arr: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    in_h, in_w = arr.shape[:2]
    ys = np.linspace(0.0, in_h - 1.0, out_h, dtype=np.float32)
    xs = np.linspace(0.0, in_w - 1.0, out_w, dtype=np.float32)
    y0 = np.clip(np.floor(ys).astype(np.int32), 0, in_h - 2)
    x0 = np.clip(np.floor(xs).astype(np.int32), 0, in_w - 2)
    wy = (ys - y0)[:, None]
    wx = (xs - x0)[None, :]
    if arr.ndim == 3:
        wy = wy[:, :, None]
        wx = wx[:, :, None]
    return (
        arr[y0[:, None], x0[None, :]] * (1.0 - wx) * (1.0 - wy)
        + arr[y0[:, None], x0[None, :] + 1] * wx * (1.0 - wy)
        + arr[y0[:, None] + 1, x0[None, :]] * (1.0 - wx) * wy
        + arr[y0[:, None] + 1, x0[None, :] + 1] * wx * wy
    ).astype(np.float32)


def save_np_image(arr_rgba: np.ndarray, path: Path, colorspace: str = "sRGB", topdown: bool = True) -> bpy.types.Image:
    """Save HxWx3 or HxWx4 float32 [0..1] array to PNG via Blender image API."""
    h, w = arr_rgba.shape[:2]
    if arr_rgba.shape[2] == 3:
        alpha = np.ones((h, w, 1), dtype=np.float32)
        rgba = np.concatenate([arr_rgba, alpha], axis=-1)
    else:
        rgba = arr_rgba
    rgba = np.clip(rgba, 0.0, 1.0).astype(np.float32)
    buf = rgba[::-1, :, :] if topdown else rgba
    img = bpy.data.images.new(path.stem, width=w, height=h, alpha=(arr_rgba.shape[2] == 4))
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(buf.ravel())
    img.update()
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    return img


def load_image_np(path: Path, colorspace: str = "Non-Color", topdown: bool = True) -> np.ndarray:
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = colorspace
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    bpy.data.images.remove(img)
    arr = buf.reshape(h, w, 4)
    return arr[::-1, :, :].copy() if topdown else arr.copy()


def _find_principled(mat: bpy.types.Material) -> bpy.types.Node:
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    raise RuntimeError(f"No Principled BSDF in material {mat.name}")


def ensure_ten24_4k_maps() -> None:
    """Ensure 4K PNG exports of Ten24 8K colour and Level_02_Normal.PSD exist via macOS sips."""
    if not TEN24_COLOR_4K.exists():
        subprocess.run(
            ["sips", "-s", "format", "png", "-z", "4096", "4096", str(TEN24_COLOR_8K), "--out", str(TEN24_COLOR_4K)],
            check=True,
            capture_output=True,
        )
    if not TEN24_NORMAL_4K.exists():
        subprocess.run(
            ["sips", "-s", "format", "png", "-z", "4096", "4096", str(TEN24_NORMAL_PSD), "--out", str(TEN24_NORMAL_4K)],
            check=True,
            capture_output=True,
        )


# ---------------------------------------------------------------------------
# Step 1: Pure-NumPy Beard-Free 2K Female Ten24 Head Maps + 1K Hair-Card Maps
# ---------------------------------------------------------------------------

def generate_female_head_pbr_maps(size: int = HEAD_TEX_RES) -> dict[str, Path]:
    """Synthesize beard-free 2K female horror Ten24 head albedo, normal & ORM maps."""
    t0 = time.time()
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    ensure_ten24_4k_maps()

    # Load 4K Ten24 colour & normal in bottom-to-top UV layout (row 0 = v=0)
    col_4k = load_image_np(TEN24_COLOR_4K, "Non-Color", topdown=False)[:, :, :3]
    nrm_4k = load_image_np(TEN24_NORMAL_4K, "Non-Color", topdown=False)[:, :, :3]
    h4, w4 = col_4k.shape[:2]

    # Crop exact Ten24 head+neck UV island and resize to dedicated 2048x2048
    r0, r1 = int(round(HEAD_V0 * h4)), int(round(HEAD_V1 * h4))
    c0, c1 = int(round(HEAD_U0 * w4)), int(round(HEAD_U1 * w4))
    col = resize_bilinear(col_4k[r0:r1, c0:c1], size, size)
    nrm = resize_bilinear(nrm_4k[r0:r1, c0:c1], size, size)

    # Bottom-to-top original Ten24 UV coordinates
    u1d = np.linspace(HEAD_U0, HEAD_U1, size, dtype=np.float32)
    v1d = np.linspace(HEAD_V0, HEAD_V1, size, dtype=np.float32)
    uu, vv = np.meshgrid(u1d, v1d)

    def uv_slice_bt(u_a: float, u_b: float, v_a: float, v_b: float) -> tuple[slice, slice]:
        xa = int(np.clip((u_a - HEAD_U0) / (HEAD_U1 - HEAD_U0) * size, 0, size - 1))
        xb = int(np.clip((u_b - HEAD_U0) / (HEAD_U1 - HEAD_U0) * size, 0, size - 1))
        ya = int(np.clip((v_a - HEAD_V0) / (HEAD_V1 - HEAD_V0) * size, 0, size - 1))
        yb = int(np.clip((v_b - HEAD_V0) / (HEAD_V1 - HEAD_V0) * size, 0, size - 1))
        return slice(ya, yb), slice(xa, xb)

    # Sample clean stubble-free skin tone from upper cheek, forehead & side-neck
    ck_rs, ck_cs = uv_slice_bt(0.710, 0.734, 0.174, 0.193)
    clean_cheek_rgb = np.median(col[ck_rs, ck_cs].reshape(-1, 3), axis=0).astype(np.float32)
    fh_rs, fh_cs = uv_slice_bt(0.720, 0.788, 0.222, 0.240)
    clean_fh_rgb = np.median(col[fh_rs, fh_cs].reshape(-1, 3), axis=0).astype(np.float32)
    nk_rs, nk_cs = uv_slice_bt(0.618, 0.668, 0.095, 0.138)
    clean_neck_rgb = np.median(col[nk_rs, nk_cs].reshape(-1, 3), axis=0).astype(np.float32)

    # Seamless isotropic fine skin-pore detail for healed chin/jaw/neck (zero tile seams!)
    pore_lo = fbm_2d(size, size, [(128, 0.55), (256, 0.45)], seed=911)
    pore_hi = fbm_2d(size, size, [(384, 0.55), (512, 0.45)], seed=977)
    pore_field = (pore_lo * 0.45 + pore_hi * 0.55) - 0.5
    pore_ck_hf = np.clip(1.0 + pore_field[:, :, None] * 0.085, 0.92, 1.08)
    pore_nk_hf = np.clip(1.0 + pore_field[:, :, None] * 0.065, 0.94, 1.06)
    gx_p = np.gradient(pore_hi, axis=1) * 0.14
    gy_p = np.gradient(pore_hi, axis=0) * 0.14
    pore_nrm_hf = np.stack([gx_p, gy_p, np.zeros_like(gx_p)], axis=-1)

    # Surgical male beard, mustache, sideburn & knit-collar removal masks
    lips_protect = ellipse_mask(uu, vv, 0.755, 0.1636, 0.0215, 0.0068, 2.2)
    nostril_protect = ellipse_mask(uu, vv, 0.755, 0.1785, 0.013, 0.0055, 2.2)
    beard_core = (
        ellipse_mask(uu, vv, 0.755, 0.132, 0.088, 0.044, 1.7)
        + ellipse_mask(uu, vv, 0.755, 0.095, 0.092, 0.048, 1.8)
        + ellipse_mask(uu, vv, 0.755, 0.155, 0.056, 0.016, 1.8)
    )
    mustache = ellipse_mask(uu, vv, 0.755, 0.1715, 0.028, 0.0068, 1.8)
    jaw_l = ellipse_mask(uu, vv, 0.818, 0.160, 0.036, 0.028, 1.8)
    jaw_r = ellipse_mask(uu, vv, 0.692, 0.160, 0.036, 0.028, 1.8)
    beard_mask = np.clip((beard_core + mustache + jaw_l + jaw_r) * (1.0 - lips_protect) * (1.0 - nostril_protect), 0.0, 1.0)
    beard_mask = box_blur_2d(beard_mask, radius=10, passes=2)

    sideburn_mask = box_blur_2d(
        np.clip(
            ellipse_mask(uu, vv, 0.700, 0.186, 0.014, 0.026, 2.0)
            + ellipse_mask(uu, vv, 0.811, 0.186, 0.014, 0.026, 2.0),
            0.0,
            1.0,
        ),
        radius=6,
        passes=2,
    )

    lum_raw = 0.299 * col[:, :, 0] + 0.587 * col[:, :, 1] + 0.114 * col[:, :, 2]
    collar_raw = ((vv < 0.095) & (lum_raw < 0.34)) | (vv < 0.072)
    collar_mask = box_blur_2d(collar_raw.astype(np.float32), radius=12, passes=2)

    # Frequency-separated beard healing (removes cool-gray stubble cast & dots while keeping 3D shading!)
    col_macro = box_blur_2d(col, radius=32, passes=2)
    macro_lum = 0.299 * col_macro[:, :, 0] + 0.587 * col_macro[:, :, 1] + 0.114 * col_macro[:, :, 2]
    neck_t = smoothstep(0.155, 0.105, vv)[:, :, None]
    target_skin_rgb = clean_cheek_rgb[None, None, :] * (1.0 - neck_t) + clean_neck_rgb[None, None, :] * neck_t
    target_lum = float(0.299 * clean_cheek_rgb[0] + 0.587 * clean_cheek_rgb[1] + 0.114 * clean_cheek_rgb[2])

    rel_shade = np.clip(macro_lum / max(target_lum, 1e-4), 0.72, 1.08)
    healed_shade = 0.84 + 0.16 * (rel_shade - 0.72) / 0.36
    under_chin_ao = 1.0 - 0.11 * ellipse_mask(uu, vv, 0.755, 0.130, 0.068, 0.018, 1.6)
    healed_base = np.clip(target_skin_rgb * healed_shade[:, :, None] * under_chin_ao[:, :, None], 0.0, 1.0)
    healed_pores = pore_ck_hf * (1.0 - neck_t) + pore_nk_hf * neck_t
    healed_skin = np.clip(healed_base * healed_pores, 0.0, 1.0)

    col_healed = col * (1.0 - beard_mask[:, :, None]) + healed_skin * beard_mask[:, :, None]
    sb_skin = np.clip(clean_cheek_rgb[None, None, :] * 0.94 * pore_ck_hf, 0.0, 1.0)
    col_healed = col_healed * (1.0 - sideburn_mask[:, :, None]) + sb_skin * sideburn_mask[:, :, None]
    nk_skin = np.clip(clean_neck_rgb[None, None, :] * 0.92 * pore_nk_hf, 0.0, 1.0)
    col_healed = col_healed * (1.0 - collar_mask[:, :, None]) + nk_skin * collar_mask[:, :, None]

    # Soften & reshape lower/inner thick male eyebrow edge into thinner, higher arched female brows
    brow_trim = box_blur_2d(
        np.clip(
            ellipse_mask(uu, vv, 0.735, 0.2075, 0.016, 0.0042, 1.8)
            + ellipse_mask(uu, vv, 0.775, 0.2075, 0.016, 0.0042, 1.8)
            + ellipse_mask(uu, vv, 0.755, 0.212, 0.0085, 0.0055, 1.6) * 0.85,
            0.0,
            1.0,
        ),
        radius=5,
        passes=2,
    )
    fh_skin = np.clip(clean_fh_rgb[None, None, :] * 0.96 * pore_ck_hf, 0.0, 1.0)
    col_healed = col_healed * (1.0 - brow_trim[:, :, None] * 0.82) + fh_skin * (brow_trim[:, :, None] * 0.82)

    # Heal normal map whisker bumps in beard/sideburn/collar zones
    nrm_macro = box_blur_2d(nrm, radius=12, passes=2)
    nrm_clean_skin = np.clip(nrm_macro + pore_nrm_hf * (1.0 - neck_t * 0.25), 0.0, 1.0)
    nrm_heal_w = np.clip(beard_mask + sideburn_mask + collar_mask + brow_trim * 0.7, 0.0, 1.0)
    nrm_out = nrm * (1.0 - nrm_heal_w[:, :, None]) + nrm_clean_skin * nrm_heal_w[:, :, None]

    # Scalp hair mask vs skin mask
    in_face_box = (uu > 0.698) & (uu < 0.812) & (vv > 0.125) & (vv < 0.246)
    ear_r = ellipse_mask(uu, vv, 0.674, 0.188, 0.025, 0.026, 2.0) > 0.25
    ear_l = ellipse_mask(uu, vv, 0.836, 0.188, 0.025, 0.026, 2.0) > 0.25
    hair_raw = (~in_face_box) & (~ear_r) & (~ear_l) & (vv > 0.142) & (
        ((vv > 0.145) & (lum_raw < 0.36)) | (vv > 0.242) | ((uu < 0.650) & (vv > 0.145)) | ((uu > 0.860) & (vv > 0.145))
    )
    hair_mask = box_blur_2d(hair_raw.astype(np.float32), radius=10, passes=2)
    skin_mask = np.clip(1.0 - hair_mask, 0.0, 1.0)

    # Multi-scale organic horror noise fields
    n_mottle = fbm_2d(size, size, [(16, 0.45), (48, 0.35), (128, 0.20)], seed=211)
    n_fine = fbm_2d(size, size, [(96, 0.50), (256, 0.35), (512, 0.15)], seed=317)
    n_grime = fbm_2d(size, size, [(14, 0.40), (42, 0.35), (120, 0.25)], seed=409)
    n_vein = fbm_2d(size, size, [(44, 0.55), (132, 0.30), (310, 0.15)], seed=523)
    capillaries = np.clip(1.0 - np.abs(n_vein - 0.5) * 18.0, 0.0, 1.0) ** 2.4

    # Real micro-cavity from healed normal map
    nx = (nrm_out[:, :, 0] - 0.5) * 2.0
    ny = (nrm_out[:, :, 1] - 0.5) * 2.0
    div = np.gradient(nx, axis=1) + np.gradient(ny, axis=0)
    cavity_ao = np.clip(1.0 + div * 3.2, 0.58, 1.08)

    ch_blur = box_blur_2d(col_healed, radius=10, passes=2)
    ch_detail = np.clip((col_healed + 0.04) / (ch_blur + 0.04), 0.74, 1.26)

    # Pale sickly livid female skin grade (matched to TRELLIS.2 pale forearms/hands!)
    s_lum = (0.299 * col_healed[:, :, 0] + 0.587 * col_healed[:, :, 1] + 0.114 * col_healed[:, :, 2])[:, :, None]
    desat = col_healed * 0.48 + s_lum * 0.52
    pallor = np.empty_like(desat)
    pallor[:, :, 0] = desat[:, :, 0] * 0.87
    pallor[:, :, 1] = desat[:, :, 1] * 0.88
    pallor[:, :, 2] = desat[:, :, 2] * 0.83

    livid = smoothstep(0.40, 0.76, n_mottle) * 0.28
    livid_col = np.array([0.34, 0.36, 0.39], dtype=np.float32)[None, None, :]
    skin = pallor * (1.0 - livid[:, :, None]) + (pallor * livid_col * 1.48) * livid[:, :, None]
    skin = np.clip(skin * (0.58 + 0.42 * ch_detail), 0.0, 1.0)
    skin *= (0.78 + 0.22 * cavity_ao[:, :, None])

    # Deep dark sunken bruised periorbital eye hollows (matching hero2-concept-apose.jpg!)
    eye_bruise_l = ellipse_mask(uu, vv, 0.774, 0.198, 0.023, 0.017, 1.55)
    eye_bruise_r = ellipse_mask(uu, vv, 0.736, 0.198, 0.023, 0.017, 1.55)
    under_eye_l = ellipse_mask(uu, vv, 0.773, 0.190, 0.021, 0.012, 1.45)
    under_eye_r = ellipse_mask(uu, vv, 0.737, 0.190, 0.021, 0.012, 1.45)
    cheek_hol_l = ellipse_mask(uu, vv, 0.786, 0.168, 0.022, 0.023, 1.7)
    cheek_hol_r = ellipse_mask(uu, vv, 0.724, 0.168, 0.022, 0.023, 1.7)
    temple_l = ellipse_mask(uu, vv, 0.806, 0.212, 0.022, 0.024, 1.8)
    temple_r = ellipse_mask(uu, vv, 0.704, 0.212, 0.022, 0.024, 1.8)
    neck_hollow = ellipse_mask(uu, vv, 0.755, 0.108, 0.055, 0.036, 1.5) * (0.55 + 0.45 * n_mottle)

    bruise_w = np.clip(
        (eye_bruise_l + eye_bruise_r) * 0.82
        + (under_eye_l + under_eye_r) * 0.65
        + (cheek_hol_l + cheek_hol_r) * 0.42
        + (temple_l + temple_r) * 0.38
        + neck_hollow * 0.35,
        0.0,
        1.0,
    ) * (0.72 + 0.28 * n_fine)
    bruise_rgb = np.array([0.17, 0.115, 0.135], dtype=np.float32)[None, None, :]
    skin = skin * (1.0 - bruise_w[:, :, None] * 0.72) + bruise_rgb * (bruise_w[:, :, None] * 0.72)

    # Subtle broken capillaries near cheeks/nose
    cap_zone = ellipse_mask(uu, vv, 0.755, 0.184, 0.068, 0.048, 1.4)
    cap_w = capillaries * cap_zone * 0.20
    skin = skin * (1.0 - cap_w[:, :, None]) + np.array([0.34, 0.10, 0.11], dtype=np.float32)[None, None, :] * cap_w[:, :, None]

    # Pale dry cracked female lips (outer vermilion clearly readable, zero glossy lipstick)
    lip_mask = ellipse_mask(uu, vv, 0.755, 0.1636, 0.0205, 0.0062, 1.7)
    lip_tint = np.array([0.36, 0.23, 0.23], dtype=np.float32)[None, None, :]
    skin = skin * (1.0 - lip_mask[:, :, None] * 0.45) + lip_tint * (lip_mask[:, :, None] * 0.45)

    # Concept-accurate dried dark-brown/crimson blood trickling from nose & mouth corner down chin/neck
    wiggle_1 = (n_fine - 0.5) * 0.0022
    nose_trail_u = np.exp(-((uu - (0.7572 + wiggle_1)) / 0.0022) ** 2)
    nose_trail_v = smoothstep(0.1635, 0.166, vv) * (1.0 - smoothstep(0.176, 0.180, vv))
    nose_blood = nose_trail_u * nose_trail_v * (0.55 + 0.45 * smoothstep(0.25, 0.75, n_fine))

    mouth_crust = np.clip(
        ellipse_mask(uu, vv, 0.756, 0.1634, 0.0165, 0.0026, 1.4)
        + ellipse_mask(uu, vv, 0.761, 0.1615, 0.0065, 0.0038, 1.5),
        0.0,
        1.0,
    ) * (0.45 + 0.55 * smoothstep(0.25, 0.75, n_fine))

    wiggle_2 = (n_mottle - 0.5) * 0.0040 + (n_fine - 0.5) * 0.0018
    riv1_u = np.exp(-((uu - (0.7605 + wiggle_2)) / 0.0020) ** 2)
    riv1_v = smoothstep(0.072, 0.095, vv) * (1.0 - smoothstep(0.155, 0.162, vv))
    riv1 = riv1_u * riv1_v * smoothstep(0.26, 0.68, n_fine * 0.65 + n_mottle * 0.35)

    riv2_u = np.exp(-((uu - (0.7535 - wiggle_2 * 0.8)) / 0.0017) ** 2)
    riv2_v = smoothstep(0.088, 0.110, vv) * (1.0 - smoothstep(0.154, 0.160, vv))
    riv2 = riv2_u * riv2_v * smoothstep(0.32, 0.72, n_fine * 0.6 + n_mottle * 0.4)

    chin_smear = ellipse_mask(uu, vv, 0.758, 0.150, 0.010, 0.012, 1.6) * smoothstep(0.38, 0.76, n_fine) * 0.42

    blood_dried = np.clip(nose_blood * 0.90 + mouth_crust * 0.72 + riv1 * 0.85 + riv2 * 0.68 + chin_smear, 0.0, 1.0) * skin_mask
    blood_wet = np.clip(
        nose_blood * smoothstep(0.45, 0.80, n_fine) * 0.60
        + mouth_crust * smoothstep(0.44, 0.78, n_fine) * 0.58
        + riv1 * smoothstep(0.50, 0.82, n_fine) * 0.42,
        0.0,
        1.0,
    ) * skin_mask

    grime_w = smoothstep(0.54, 0.88, n_grime) * 0.18 * skin_mask
    skin = skin * (1.0 - grime_w[:, :, None]) + np.array([0.16, 0.14, 0.12], dtype=np.float32)[None, None, :] * grime_w[:, :, None]

    dried_blood_rgb = np.array([0.14, 0.032, 0.026], dtype=np.float32)[None, None, :]
    wet_blood_rgb = np.array([0.24, 0.022, 0.020], dtype=np.float32)[None, None, :]
    skin = skin * (1.0 - blood_dried[:, :, None] * 0.82) + dried_blood_rgb * (blood_dried[:, :, None] * 0.82)
    skin = skin * (1.0 - blood_wet[:, :, None] * 0.68) + wet_blood_rgb * (blood_wet[:, :, None] * 0.68)

    seam_dark = ellipse_mask(uu, vv, 0.755, 0.1636, 0.0170, 0.0020, 1.8)
    skin *= (1.0 - seam_dark[:, :, None] * 0.65)

    # Dark ash-brown scalp under-base (lifted >= #1c1613)
    scalp_base = col * np.array([0.36, 0.33, 0.30], dtype=np.float32)[None, None, :]
    scalp_base = np.maximum(scalp_base, np.array([0.135, 0.112, 0.098], dtype=np.float32)[None, None, :])
    final_albedo = np.clip(skin * skin_mask[:, :, None] + scalp_base * hair_mask[:, :, None], 0.0, 1.0)

    # ORM map (R=AO, G=Roughness, B=Metallic)
    t_zone = np.clip(
        ellipse_mask(uu, vv, 0.755, 0.218, 0.048, 0.022, 1.5)
        + ellipse_mask(uu, vv, 0.755, 0.186, 0.016, 0.020, 1.5)
        + eye_bruise_l * 0.65
        + eye_bruise_r * 0.65,
        0.0,
        1.0,
    )
    rough = np.full((size, size), 0.50, dtype=np.float32)
    rough -= t_zone * 0.14
    rough += (n_fine - 0.5) * 0.09
    rough = rough * (1.0 - blood_dried * 0.20) + 0.38 * (blood_dried * 0.20)
    rough = rough * (1.0 - blood_wet * 0.78) + 0.16 * (blood_wet * 0.78)
    rough = rough * skin_mask + 0.78 * hair_mask
    rough = np.clip(rough, 0.14, 0.88)

    ao = np.clip(cavity_ao * (1.0 - bruise_w * 0.22), 0.38, 1.0)
    orm = np.stack([ao, rough, np.zeros_like(ao)], axis=-1)

    nrm_xy = (nrm_out[:, :, :2] - 0.5) * 1.12 + 0.5
    nrm_final = np.empty_like(nrm_out)
    nrm_final[:, :, :2] = np.clip(nrm_xy, 0.02, 0.98)
    dx_n = (nrm_final[:, :, 0] - 0.5) * 2.0
    dy_n = (nrm_final[:, :, 1] - 0.5) * 2.0
    nrm_final[:, :, 2] = np.clip(np.sqrt(np.maximum(0.04, 1.0 - dx_n * dx_n - dy_n * dy_n)) * 0.5 + 0.5, 0.5, 1.0)

    paths = {
        "head_albedo": TEX_DIR / "hero2_head_albedo.png",
        "head_normal": TEX_DIR / "hero2_head_normal.png",
        "head_orm": TEX_DIR / "hero2_head_orm.png",
    }
    img_a = save_np_image(final_albedo, paths["head_albedo"], "sRGB", topdown=False)
    img_n = save_np_image(nrm_final, paths["head_normal"], "Non-Color", topdown=False)
    img_o = save_np_image(orm, paths["head_orm"], "Non-Color", topdown=False)
    for im in (img_a, img_n, img_o):
        bpy.data.images.remove(im)
    print(f"  [HeadTex] Synthesized 2K beard-free female Ten24 head PBR maps in {time.time()-t0:.1f}s", flush=True)
    return paths


def generate_haircard_pbr_maps(size: int = HAIR_TEX_RES) -> dict[str, Path]:
    """Generate 1024x1024 4-strip directional alpha-masked matted hair-card PBR maps (pure NumPy)."""
    t0 = time.time()
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(2026)

    alpha = np.zeros((size, size), dtype=np.float32)
    shade = np.zeros((size, size), dtype=np.float32)
    height = np.zeros((size, size), dtype=np.float32)

    strip_w = size // 4
    # (n_strands, spread, width_range_px, tip_min, tip_max, base_fill)
    strip_configs = [
        (260, 0.44, (1.8, 3.8), 0.78, 0.99, 0.94),  # Strip 0: Dense inner volume + solid roots
        (195, 0.40, (1.4, 3.2), 0.68, 0.99, 0.42),  # Strip 1: Matted clumped mid-length locks
        (105, 0.36, (1.0, 2.3), 0.58, 0.98, 0.00),  # Strip 2: Delicate wispy face-framing strands
        (135, 0.39, (1.1, 2.7), 0.64, 0.99, 0.00),  # Strip 3: Straggly damp split tips
    ]

    ys = np.arange(size, dtype=np.float32)
    t_v = ys / (size - 1)  # 0 at root (top row in topdown), 1 at tip (bottom row)

    for si, (n_strands, spread, w_range, tip_min, tip_max, base_fill) in enumerate(strip_configs):
        x0 = si * strip_w
        cx_strip = x0 + strip_w * 0.5

        if base_fill > 0.0:
            xs_s = np.arange(strip_w, dtype=np.float32)
            u_local = (xs_s - strip_w * 0.5) / (strip_w * 0.47)
            u_env = np.clip(1.0 - (np.abs(u_local) ** 2.6), 0.0, 1.0)[None, :]
            v_env = (1.0 - smoothstep(0.60, 0.90, t_v))[:, None]
            back_a = u_env * v_env * base_fill
            alpha[:, x0:x0 + strip_w] = np.maximum(alpha[:, x0:x0 + strip_w], back_a)
            shade[:, x0:x0 + strip_w] = np.maximum(shade[:, x0:x0 + strip_w], back_a * 0.36)
            height[:, x0:x0 + strip_w] = np.maximum(height[:, x0:x0 + strip_w], back_a * 0.32)

        n_clumps = 4 if si in (1, 3) else 3
        clump_centers = rng.uniform(-spread * 0.72, spread * 0.72, size=n_clumps)

        for k in range(n_strands):
            clump = clump_centers[k % n_clumps]
            u_root = np.clip(rng.normal(clump * 0.62, spread * 0.33), -spread, spread)
            u_tip = np.clip(clump + rng.normal(0.0, spread * (0.20 if si == 2 else 0.14)), -spread * 1.04, spread * 1.04)
            wave_amp = rng.uniform(0.014, 0.052) * strip_w
            wave_freq = rng.uniform(1.3, 2.8) * np.pi
            wave_ph = rng.uniform(0.0, 2.0 * np.pi)

            strand_len = rng.uniform(tip_min, tip_max)
            w_px = rng.uniform(*w_range)
            s_shade = rng.uniform(0.30, 1.0)
            s_height = rng.uniform(0.45, 1.0)

            u_path = u_root * (1.0 - t_v) + u_tip * (t_v ** 0.85)
            xs_f = cx_strip + u_path * strip_w + np.sin(t_v * wave_freq + wave_ph) * wave_amp * np.sin(t_v * np.pi)
            y_end = int(strand_len * (size - 1))

            for y in range(0, y_end):
                tv = y / max(y_end, 1)
                taper = float(min(1.0, (tv + 0.02) / 0.04) * (1.0 - max(0.0, (tv - 0.70) / 0.30) ** 1.4))
                rad = max(0.70, w_px * (0.35 + 0.65 * taper))
                xc = xs_f[y]
                ia = max(x0 + 1, int(xc - rad - 1))
                ib = min(x0 + strip_w - 2, int(xc + rad + 2))
                if ib <= ia:
                    continue
                gx = np.arange(ia, ib, dtype=np.float32)
                dist = np.abs(gx - xc) / rad
                prof = np.clip(1.0 - dist * dist, 0.0, 1.0)
                a_val = prof * (0.58 + 0.42 * taper)
                mask = a_val > alpha[y, ia:ib] * 0.75
                alpha[y, ia:ib] = np.maximum(alpha[y, ia:ib], a_val)
                sh_val = s_shade * (0.65 + 0.35 * prof) * (0.58 + 0.42 * (1.0 - 0.32 * tv))
                shade[y, ia:ib] = np.where(mask, np.maximum(shade[y, ia:ib], sh_val), shade[y, ia:ib])
                h_val = s_height * prof
                height[y, ia:ib] = np.where(mask, np.maximum(height[y, ia:ib], h_val), height[y, ia:ib])

    # Crisp high-contrast alpha mask (eliminates semi-transparent fog that caused alphaHash stippling!)
    # Roots (top 22%) stay dense & solid; tips taper into crisp wispy dark strands cleanly crossing 0.48 cutoff!
    alpha = np.clip(alpha * 1.24, 0.0, 1.0)
    alpha = smoothstep(0.22, 0.56, alpha)
    n_var = fbm_2d(size, size, [(16, 0.5), (64, 0.5)], seed=701)

    # Dark ash-brown greasy hair strictly lifted >= #1c1613 (0.11, 0.086, 0.075) - ZERO pale rim washout!
    root_dark = (0.74 + 0.26 * smoothstep(0.0, 0.24, t_v))[:, None]
    tip_damp = (1.0 - 0.20 * smoothstep(0.65, 1.0, t_v))[:, None]
    base_tone = np.clip((0.26 + 0.74 * shade) * root_dark * tip_damp * (0.86 + 0.28 * n_var), 0.0, 1.0)

    r_ch = 0.116 + base_tone * 0.125
    g_ch = 0.095 + base_tone * 0.104
    b_ch = 0.082 + base_tone * 0.090
    silver = smoothstep(0.90, 0.99, shade) * 0.06
    albedo_rgb = np.stack([
        np.clip(r_ch + silver, 0.114, 0.34),
        np.clip(g_ch + silver * 0.96, 0.091, 0.30),
        np.clip(b_ch + silver * 0.92, 0.078, 0.27),
    ], axis=-1)

    h_sm = box_blur_2d(height, radius=1, passes=1)
    gx_n = np.gradient(h_sm, axis=1) * 2.2
    gy_n = np.gradient(h_sm, axis=0) * 0.8
    nx = np.clip(-gx_n * 0.5 + 0.5, 0.05, 0.95)
    ny = np.clip(gy_n * 0.5 + 0.5, 0.05, 0.95)
    dx2 = (nx - 0.5) * 2.0
    dy2 = (ny - 0.5) * 2.0
    nz = np.clip(np.sqrt(np.maximum(0.15, 1.0 - dx2 * dx2 - dy2 * dy2)) * 0.5 + 0.5, 0.5, 1.0)
    hair_nrm = np.stack([nx, ny, nz], axis=-1)

    hair_rough = np.clip(0.56 - shade * 0.14 - (1.0 - n_var) * 0.08, 0.34, 0.66)
    hair_ao = np.clip(0.48 + 0.52 * shade, 0.42, 1.0)
    hair_orm = np.stack([hair_ao, hair_rough, np.zeros_like(hair_ao)], axis=-1)

    rgba = np.concatenate([albedo_rgb, alpha[:, :, None]], axis=-1)
    paths = {
        "hair_rgba": TEX_DIR / "hero2_haircard_rgba.png",
        "hair_normal": TEX_DIR / "hero2_haircard_normal.png",
        "hair_orm": TEX_DIR / "hero2_haircard_orm.png",
    }
    for key, arr, cs in (
        ("hair_rgba", rgba, "sRGB"),
        ("hair_normal", hair_nrm, "Non-Color"),
        ("hair_orm", hair_orm, "Non-Color"),
    ):
        im = save_np_image(arr, paths[key], cs, topdown=True)
        bpy.data.images.remove(im)
    print(f"  [HairTex] Synthesized 1K 4-strip matted hair-card PBR maps in {time.time()-t0:.1f}s", flush=True)
    return paths


# ---------------------------------------------------------------------------
# Step 2: Import TRELLIS.2-4B Neck-Down Body, Clean Collar & Bake Repaired PBR
# ---------------------------------------------------------------------------

def import_and_normalize_trellis2(glb_path: Path) -> tuple[bpy.types.Object, mathutils.Vector]:
    """Import raw TRELLIS.2 1024^3 GLB, normalize to 1.68m, Zmin=0, facing -Y.
    Returns (high_poly_obj, collar_center_vec) so the grafted Ten24 neck seats squarely inside the smock!"""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    imported = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in imported if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh in {glb_path}")

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = "HighPoly_TRELLIS2"
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    for o in list(imported):
        if o != obj and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)

    verts = np.array([v.co for v in obj.data.vertices], dtype=np.float64)
    zmin, zmax = float(verts[:, 2].min()), float(verts[:, 2].max())
    scale = TARGET_HEIGHT / (zmax - zmin)
    verts_s = (verts - np.array([0.0, 0.0, zmin])) * scale
    torso_mask = (verts_s[:, 2] > 0.70) & (verts_s[:, 2] < 1.30)
    cx = float(np.median(verts_s[torso_mask, 0]))
    cy = float(np.median(verts_s[torso_mask, 1]))
    verts_s[:, 0] -= cx
    verts_s[:, 1] -= cy

    for i, v in enumerate(obj.data.vertices):
        v.co = mathutils.Vector(verts_s[i])
    obj.data.update()

    # Measure exact TRELLIS.2 neck axis using bounding midpoint at Z in [1.44, 1.48] (unaffected by rear collar!)
    neck_mask = (verts_s[:, 2] >= 1.440) & (verts_s[:, 2] <= 1.480) & (np.abs(verts_s[:, 0]) < 0.085)
    if neck_mask.any():
        nv = verts_s[neck_mask]
        col_cx = float(0.5 * (nv[:, 0].min() + nv[:, 0].max())) * 0.3  # keep symmetrical near X=0
        col_cy = float(0.5 * (nv[:, 1].min() + nv[:, 1].max()))
    else:
        col_cx, col_cy = 0.0, 0.008
    collar_center = mathutils.Vector((col_cx, col_cy, 1.420))

    print(
        f"  [TRELLIS2] Normalized {len(obj.data.vertices):,} verts, {len(obj.data.polygons):,} tris -> "
        f"{TARGET_HEIGHT:.2f}m | collar_center=({col_cx:.3f}, {col_cy:.3f}, 1.425)",
        flush=True,
    )
    return obj, collar_center


def build_retopo_neckdown_body(high_poly: bpy.types.Object, collar_center: mathutils.Vector) -> bpy.types.Object:
    """Build clean ~17.5k-tri TRELLIS.2 neck-down body (smock, trousers, boots, forearms, 10 splayed fingers),
    cleanly amputating the raw AI head inside the smock collar and tucking the collar rim inward!"""
    t0 = time.time()
    low = high_poly.copy()
    low.data = high_poly.data.copy()
    low.name = "HeroUpstairs_Body"
    low.data.name = "HeroUpstairs_BodyMesh"
    bpy.context.collection.objects.link(low)
    low.data.materials.clear()

    # 1. Weld seam vertices and cleanly amputate the raw AI head/upper-neck ABOVE the smock collar!
    bm = bmesh.new()
    bm.from_mesh(low.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.faces.ensure_lookup_table()

    ccx, ccy = collar_center.x, collar_center.y
    del_faces = []
    for f in bm.faces:
        c = f.calc_center_median()
        rad_neck = math.hypot((c.x - ccx) / 0.056, (c.y - ccy) / 0.062)
        # Keep the ENTIRE front undershirt & smock lapels below z=1.420 intact!
        # Only amputate the raw AI head above z=1.440 and the inner neck throat column above z=1.412.
        if c.z > 1.440:
            del_faces.append(f)
        elif c.z > 1.412 and rad_neck < 1.0:
            del_faces.append(f)
    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context="FACES")

    # Delete any tiny disconnected floating shards left near the collar cut
    bm.verts.ensure_lookup_table()
    visited: set[int] = set()
    components: list[list[bmesh.types.BMVert]] = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp = []
        q = deque([v])
        visited.add(v.index)
        while q:
            cur = q.popleft()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    q.append(o)
        components.append(comp)
    if len(components) > 1:
        components.sort(key=len, reverse=True)
        trash = [v for comp in components[1:] for v in comp]
        bmesh.ops.delete(bm, geom=trash, context="VERTS")

    # Smooth the collar boundary rim and extrude it slightly downward/inward into the chest cavity
    # so the smock collar has thick clean geometry wrapping seamlessly around the grafted Ten24 neck!
    bm.edges.ensure_lookup_table()
    collar_edges = [e for e in bm.edges if e.is_boundary and e.verts[0].co.z > 1.36]
    if collar_edges:
        collar_verts = list({v for e in collar_edges for v in e.verts})
        for _ in range(4):
            bmesh.ops.smooth_vert(bm, verts=collar_verts, factor=0.42, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        res = bmesh.ops.extrude_edge_only(bm, edges=collar_edges)
        ext_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        for v in ext_verts:
            # Pull inner collar hem slightly toward neck center and 1.6cm downward into chest
            v.co.x = v.co.x * 0.86 + ccx * 0.14
            v.co.y = v.co.y * 0.86 + ccy * 0.14
            v.co.z -= 0.016

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(low.data)
    bm.free()
    low.data.update()

    # 2. Two-pass curvature-preserving Collapse Decimate: protect all 10 splayed fingers (|x| > 0.44)
    #    at high density while bringing the neck-down body cleanly to ~15,200 tris!
    vg_main = low.vertex_groups.new(name="_DecMain")
    main_idx = [v.index for v in low.data.vertices if abs(v.co.x) < 0.44]
    vg_main.add(main_idx, 1.0, "REPLACE")
    hand_faces = sum(1 for p in low.data.polygons if abs(p.center.x) >= 0.44)
    dec1 = low.modifiers.new("RetopoBodyMain", "DECIMATE")
    dec1.decimate_type = "COLLAPSE"
    dec1.vertex_group = vg_main.name
    dec1.ratio = min(1.0, (12400 + hand_faces) / max(1, len(low.data.polygons)))
    dec1.use_collapse_triangulate = False
    set_active(low)
    bpy.ops.object.modifier_apply(modifier=dec1.name)
    low.vertex_groups.remove(low.vertex_groups["_DecMain"])

    vg_hands = low.vertex_groups.new(name="_DecHands")
    hand_idx = [v.index for v in low.data.vertices if abs(v.co.x) >= 0.43]
    vg_hands.add(hand_idx, 1.0, "REPLACE")
    body_now = sum(1 for p in low.data.polygons if abs(p.center.x) < 0.43)
    dec2 = low.modifiers.new("RetopoHands", "DECIMATE")
    dec2.decimate_type = "COLLAPSE"
    dec2.vertex_group = vg_hands.name
    dec2.ratio = min(1.0, (body_now + 3000) / max(1, len(low.data.polygons)))
    dec2.use_collapse_triangulate = False
    set_active(low)
    bpy.ops.object.modifier_apply(modifier=dec2.name)
    low.vertex_groups.remove(low.vertex_groups["_DecHands"])

    # Convert planar pairs to quads & smooth upper chest/collar gently
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.tris_convert_to_quads(face_threshold=math.radians(42.0), shape_threshold=math.radians(42.0))
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    bm_s = bmesh.new()
    bm_s.from_mesh(low.data)
    chest_collar_verts = [
        v for v in bm_s.verts
        if not v.is_boundary and 1.30 < v.co.z < 1.45 and abs(v.co.x - ccx) < 0.15
    ]
    for _ in range(5):
        bmesh.ops.smooth_vert(bm_s, verts=chest_collar_verts, factor=0.35, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    # Add a slim, realistic 3D hospital crew-neck undershirt collar rib hugging the base of the
    # grafted Ten24 female neck and blending flush into the smoothed TRELLIS.2 upper chest!
    n_rad = 36
    n_prof = 8
    collar_rings = []
    # Slim 1.0cm cotton crew-neck collar band hugging her female neck snugly 360 deg (zero forward lip!)
    prof_pts = [
        (-0.006, -0.014),  # tucked cleanly inside inner neck cavity
        (-0.001, -0.001),  # inner collar rim snug against throat
        (+0.004, +0.005),  # top inner rib edge
        (+0.010, +0.004),  # top outer rib edge
        (+0.014, -0.006),  # lower collar seam step
        (+0.022, -0.020),  # smooth upper undershirt chest slope
        (+0.018, -0.042),  # tucked cleanly into TRELLIS.2 chest
        (+0.002, -0.034),  # inner closure
    ]
    for i in range(n_rad):
        ang = 2.0 * math.pi * i / n_rad  # 0=+X, pi/2=+Y(back), -pi/2=-Y(front)
        ca, sa = math.cos(ang), math.sin(ang)
        rx_base = 0.046
        ry_base = 0.044
        # Natural snug crew-neck dip in front (-Y: z=1.372), gently higher at nape (+Y: z=1.412)
        z_ring = 1.392 + 0.020 * sa + 0.0010 * math.sin(ang * 3.0)
        ring_v = []
        for j, (dr, dz) in enumerate(prof_pts):
            front_t = max(0.0, -sa)
            extra_drop = -0.010 * front_t * max(0.0, (j - 4) / 3.0) if j in (5, 6) else 0.0
            rx = rx_base + dr
            ry = ry_base + dr
            vx = ccx + ca * rx
            vy = (ccy - 0.002) + sa * ry
            vz = z_ring + dz + extra_drop
            ring_v.append(bm_s.verts.new((vx, vy, vz)))
        collar_rings.append(ring_v)

    for i in range(n_rad):
        inext = (i + 1) % n_rad
        for j in range(n_prof):
            jnext = (j + 1) % n_prof
            try:
                f = bm_s.faces.new((
                    collar_rings[i][j],
                    collar_rings[inext][j],
                    collar_rings[inext][jnext],
                    collar_rings[i][jnext],
                ))
                f.smooth = True
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    outward = sum(
        f.normal.dot(mathutils.Vector((f.calc_center_median().x, f.calc_center_median().y, 0.0)))
        for f in bm_s.faces
        if 0.65 < f.calc_center_median().z < 1.30
    )
    if outward < 0.0:
        bmesh.ops.reverse_faces(bm_s, faces=bm_s.faces)
    bm_s.to_mesh(low.data)
    bm_s.free()
    low.data.polygons.foreach_set("use_smooth", [True] * len(low.data.polygons))
    low.data.update()

    tris = sum(len(p.vertices) - 2 for p in low.data.polygons)
    print(f"  [BodyRetopo] TRELLIS.2 neck-down body: {len(low.data.vertices):,} verts, {tris:,} tris in {time.time()-t0:.1f}s", flush=True)
    return low


def unwrap_and_bake_body(high_poly: bpy.types.Object, low_poly: bpy.types.Object) -> dict[str, Any]:
    """Smart UV unwrap & Cycles Metal GPU bake high-poly TRELLIS.2 -> retopo neck-down body,
    with tight cage_extrusion=0.016 (fixes back-smock fold misses!) + 32-bit float pos/normal."""
    t0 = time.time()
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    set_active(low_poly)
    if not low_poly.data.uv_layers:
        low_poly.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(56.0), island_margin=0.004, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    scene = bpy.context.scene
    setup_cycles_metal(scene, samples=32)
    scene.render.bake.use_selected_to_active = True
    # Tight extrusion prevents rays from jumping through thin back-smock cloth folds!
    scene.render.bake.cage_extrusion = 0.016
    scene.render.bake.max_ray_distance = 0.048
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"

    # Rewire high_poly Base Color -> Emission for pure unattenuated sRGB albedo bake
    hp_orig_mats = list(high_poly.data.materials)
    hp_base_img = None
    for m in hp_orig_mats:
        if m and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == "BSDF_PRINCIPLED":
                    inp = n.inputs["Base Color"]
                    if inp.is_linked and inp.links[0].from_node.type == "TEX_IMAGE":
                        hp_base_img = inp.links[0].from_node.image
                        break
    hp_emit_mat = None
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

    tmp_mat = bpy.data.materials.new("_TmpBodyBake")
    nt = tmp_mat.node_tree
    img_node = nt.nodes.new("ShaderNodeTexImage")
    low_poly.data.materials.clear()
    low_poly.data.materials.append(tmp_mat)

    def _run_bake(btype: str, fname: str, cs: str, samples: int = 8) -> Path:
        scene.cycles.samples = samples
        img = bpy.data.images.new(fname, width=BODY_BAKE_RES, height=BODY_BAKE_RES, alpha=False)
        img.colorspace_settings.name = cs
        img_node.image = img
        nt.nodes.active = img_node
        bpy.ops.object.select_all(action="DESELECT")
        high_poly.select_set(True)
        low_poly.select_set(True)
        bpy.context.view_layer.objects.active = low_poly
        bpy.ops.object.bake(type=btype)
        out_p = TEX_DIR / fname
        img.filepath_raw = str(out_p)
        img.file_format = "PNG"
        img.save()
        bpy.data.images.remove(img)
        return out_p

    if hp_emit_mat is not None:
        high_poly.data.materials.clear()
        high_poly.data.materials.append(hp_emit_mat)
        albedo_p = _run_bake("EMIT", "bake_body_albedo_raw.png", "sRGB", samples=4)
        high_poly.data.materials.clear()
        for m in hp_orig_mats:
            high_poly.data.materials.append(m)
        bpy.data.materials.remove(hp_emit_mat)
    else:
        albedo_p = _run_bake("DIFFUSE", "bake_body_albedo_raw.png", "sRGB", samples=8)

    normal_p = _run_bake("NORMAL", "bake_body_normal_raw.png", "Non-Color", samples=8)
    ao_p = _run_bake("AO", "bake_body_ao_raw.png", "Non-Color", samples=24)

    # Bake exact 32-bit float position & world-normal maps in memory
    scene.render.bake.use_selected_to_active = False
    scene.cycles.samples = 4

    def _emit_mem(mode: str) -> np.ndarray:
        mat = bpy.data.materials.new(f"_Tmp_{mode}")
        nt2 = mat.node_tree
        nt2.nodes.clear()
        out = nt2.nodes.new("ShaderNodeOutputMaterial")
        emit = nt2.nodes.new("ShaderNodeEmission")
        geom = nt2.nodes.new("ShaderNodeNewGeometry")
        if mode == "POS":
            sep = nt2.nodes.new("ShaderNodeSeparateXYZ")
            comb = nt2.nodes.new("ShaderNodeCombineXYZ")
            nt2.links.new(geom.outputs["Position"], sep.inputs["Vector"])
            for axis, lo, hi in (("X", -0.7, 0.7), ("Y", -0.3, 0.3), ("Z", 0.0, 1.8)):
                mr = nt2.nodes.new("ShaderNodeMapRange")
                mr.clamp = True
                mr.inputs["From Min"].default_value = lo
                mr.inputs["From Max"].default_value = hi
                mr.inputs["To Min"].default_value = 0.0
                mr.inputs["To Max"].default_value = 1.0
                nt2.links.new(sep.outputs[axis], mr.inputs["Value"])
                nt2.links.new(mr.outputs["Result"], comb.inputs[axis])
            nt2.links.new(comb.outputs["Vector"], emit.inputs["Color"])
        else:
            vm = nt2.nodes.new("ShaderNodeVectorMath")
            vm.operation = "MULTIPLY_ADD"
            vm.inputs[1].default_value = (0.5, 0.5, 0.5)
            vm.inputs[2].default_value = (0.5, 0.5, 0.5)
            nt2.links.new(geom.outputs["Normal"], vm.inputs[0])
            nt2.links.new(vm.outputs["Vector"], emit.inputs["Color"])
        nt2.links.new(emit.outputs["Emission"], out.inputs["Surface"])

        im = bpy.data.images.new(f"_mem_{mode}", width=BODY_BAKE_RES, height=BODY_BAKE_RES, alpha=False, float_buffer=True)
        im.colorspace_settings.name = "Non-Color"
        tx = nt2.nodes.new("ShaderNodeTexImage")
        tx.image = im
        nt2.nodes.active = tx
        low_poly.data.materials.clear()
        low_poly.data.materials.append(mat)
        set_active(low_poly)
        bpy.ops.object.bake(type="EMIT")
        buf = np.empty(BODY_BAKE_RES * BODY_BAKE_RES * 4, dtype=np.float32)
        im.pixels.foreach_get(buf)
        arr = buf.reshape(BODY_BAKE_RES, BODY_BAKE_RES, 4)[::-1, :, :3].copy()
        bpy.data.images.remove(im)
        bpy.data.materials.remove(mat)
        return arr

    pos_np = _emit_mem("POS")
    nrm_np = _emit_mem("NRM")
    low_poly.data.materials.clear()
    bpy.data.materials.remove(tmp_mat)
    print(f"  [BodyBake] Baked 2K TRELLIS.2 body maps in {time.time()-t0:.1f}s", flush=True)
    return {"albedo_raw": albedo_p, "normal_raw": normal_p, "ao_raw": ao_p, "pos_np": pos_np, "nrm_np": nrm_np}


def synthesize_body_pbr_maps(baked: dict[str, Any]) -> dict[str, Path]:
    """Repair back-smock/trouser dark bake-miss triangles, blend front concept bloodstains on chest,
    and build biological roughness & micro-normal maps for smock, trousers, boots, and forearms/hands."""
    t0 = time.time()
    albedo = load_image_np(baked["albedo_raw"], "Non-Color", topdown=True)[:, :, :3]
    normal_ts = load_image_np(baked["normal_raw"], "Non-Color", topdown=True)[:, :, :3]
    ao = load_image_np(baked["ao_raw"], "Non-Color", topdown=True)[:, :, 0]
    pos_enc = baked["pos_np"]
    nrm_enc = baked["nrm_np"]
    concept = load_image_np(CONCEPT_IMG, "Non-Color", topdown=True)[:, :, :3]

    px = pos_enc[:, :, 0] * 1.4 - 0.7
    py = pos_enc[:, :, 1] * 0.6 - 0.3
    pz = pos_enc[:, :, 2] * 1.8
    ny = nrm_enc[:, :, 1] * 2.0 - 1.0

    # 1. CRITICAL FIX for 05_side_profile_back.png: heal any isolated near-black bake-miss pixels
    #    on the smock & trousers (z > 0.25) by smoothly filling from local valid cloth neighborhood!
    lum = 0.299 * albedo[:, :, 0] + 0.587 * albedo[:, :, 1] + 0.114 * albedo[:, :, 2]
    # On pale olive-gray smock (z > 0.52, |x| < 0.36) any dark spot < 0.11 is a bake-miss or charcoal voxel pit;
    # on trousers (0.20 < z <= 0.52) any pure black < 0.055 is a bake-miss tear!
    smock_region = (pz > 0.52) & (np.abs(px) < 0.42)
    trouser_region = (pz > 0.20) & (pz <= 0.54)
    miss_smock = smock_region & (lum < 0.140)
    miss_trouser = trouser_region & (lum < 0.085)
    miss_mask = (miss_smock | miss_trouser).astype(np.float32)

    if miss_mask.sum() > 0:
        valid = (1.0 - miss_mask)[:, :, None]
        filled = albedo.copy()
        for rad in (14, 8, 4):
            num = box_blur_2d(filled * valid, radius=rad, passes=2)
            den = np.maximum(box_blur_2d(valid[:, :, 0], radius=rad, passes=2), 1e-4)[:, :, None]
            nb_col = num / den
            soft_m = box_blur_2d(miss_mask, radius=2, passes=1)[:, :, None]
            filled = filled * (1.0 - soft_m) + nb_col * soft_m
        albedo = np.clip(filled, 0.0, 1.0)
        # Also flatten any spiked normal values right on those healed spots
        soft_m_n = box_blur_2d(miss_mask, radius=3, passes=1)[:, :, None]
        flat_n = np.array([0.5, 0.5, 1.0], dtype=np.float32)[None, None, :]
        normal_ts = normal_ts * (1.0 - soft_m_n) + flat_n * soft_m_n

    # 2. Subtle front concept bloodstain reinforcement on upper smock chest pocket & rolled cuffs
    front_w = smoothstep(0.20, 0.72, -ny)
    cH, cW = concept.shape[:2]
    u_c = np.clip(449.5 + px / 0.001512, 0, cW - 2)
    v_c = np.clip(138.0 + (1.572 - pz) / 0.001512, 0, cH - 2)
    u0 = np.floor(u_c).astype(np.int32)
    v0 = np.floor(v_c).astype(np.int32)
    fu = (u_c - u0)[:, :, None]
    fv = (v_c - v0)[:, :, None]
    c_samp = (
        concept[v0, u0] * (1.0 - fu) * (1.0 - fv)
        + concept[v0, u0 + 1] * fu * (1.0 - fv)
        + concept[v0 + 1, u0] * (1.0 - fu) * fv
        + concept[v0 + 1, u0 + 1] * fu * fv
    )
    chest_w = smoothstep(0.82, 0.94, pz) * (1.0 - smoothstep(1.36, 1.43, pz)) * (1.0 - smoothstep(0.20, 0.30, np.abs(px))) * front_w
    # Only reinforce rich dried bloodstains & lapel shadows from concept without washing out TRELLIS.2 cloth detail
    c_red = np.clip((c_samp[:, :, 0] - np.maximum(c_samp[:, :, 1], c_samp[:, :, 2])) * 4.5, 0.0, 1.0)
    blood_proj = (chest_w * c_red * 0.72)[:, :, None]
    albedo = albedo * (1.0 - blood_proj) + c_samp * blood_proj

    # Subtle AO cavity grounding
    ao_factor = np.clip(0.82 + 0.18 * ao, 0.72, 1.0)[:, :, None]
    albedo = np.clip(albedo * ao_factor, 0.0, 1.0)

    H, W = albedo.shape[:2]
    n_micro = fbm_2d(H, W, [(48, 0.45), (160, 0.35), (384, 0.20)], seed=88)
    n_grime = fbm_2d(H, W, [(14, 0.40), (42, 0.35), (128, 0.25)], seed=313)
    n_stain = fbm_2d(H, W, [(24, 0.45), (72, 0.35), (220, 0.20)], seed=619)

    # Fine microscopic UV-space woven cotton-linen micro-grain (ZERO macro diamond aliasing!)
    yy_px, xx_px = np.mgrid[0:H, 0:W].astype(np.float32)
    warp = np.sin(xx_px * 2.55 + n_grime * 2.0) * 0.5
    weft = np.sin(yy_px * 2.55 + n_stain * 2.0) * 0.5
    linen_weave = (warp + weft) * 0.5
    # Subtle fine crew-neck collar rib ONLY right on the 1.2cm collar band (z > 1.365)
    collar_band = smoothstep(1.355, 1.375, pz) * (1.0 - smoothstep(1.415, 1.435, pz))
    rib_knit = np.sin(np.arctan2(py - 0.002, px) * 72.0) * 0.5 * collar_band

    # Semantic masks on neck-down body:
    # ONLY forearms & hands (|px| > 0.335) are skin! Entire chest/collar/undershirt is 100% matte cloth!
    is_boots = pz < 0.205
    is_limbs = (np.abs(px) > 0.335) & (pz > 0.78) & (pz < 1.38)
    is_trousers = (pz >= 0.205) & (pz < 0.56)
    is_smock = (~is_boots) & (~is_limbs) & (~is_trousers)
    # Crew-neck hospital undershirt collar & inner chest opening (100% matte cotton, ZERO glossy skin!)
    is_undershirt = (pz > 1.24) & (pz < 1.44) & (np.abs(px) < 0.095) & (py < 0.075) & (~is_limbs)
    undershirt_soft = box_blur_2d(is_undershirt.astype(np.float32), radius=5, passes=1)

    # 2b. Paint the crew-neck undershirt & collar cleanly as soiled dark ash-olive matte cotton
    #     with fine collar rib & subtle dried throat blood drip (ZERO pinkish TRELLIS chest skin!)
    undershirt_col = np.array([0.22, 0.225, 0.198], dtype=np.float32)[None, None, :] * (0.82 + 0.28 * n_grime[:, :, None])
    undershirt_col *= (0.94 + 0.10 * (rib_knit[:, :, None] + linen_weave[:, :, None] * 0.6))
    undershirt_col *= np.clip(0.74 + 0.26 * ao[:, :, None], 0.60, 1.0)
    # Dark stitched seam groove right under the ribbed collar band
    collar_seam = np.exp(-((pz - (1.384 + 0.016 * np.clip(py / 0.06, -1.0, 1.0))) / 0.004) ** 2)
    undershirt_col *= (1.0 - collar_seam[:, :, None] * 0.25)
    collar_drip = np.exp(-((px - 0.002) / 0.026) ** 2) * smoothstep(1.27, 1.39, pz) * smoothstep(0.15, 0.65, -ny) * smoothstep(0.36, 0.76, n_stain)
    undershirt_col = undershirt_col * (1.0 - collar_drip[:, :, None] * 0.72) + np.array([0.13, 0.028, 0.024], dtype=np.float32)[None, None, :] * (collar_drip[:, :, None] * 0.72)
    albedo = albedo * (1.0 - undershirt_soft[:, :, None]) + undershirt_col * undershirt_soft[:, :, None]

    # 2c. Darken & weather the pale washed-out smock shoulders (~22% darker soiled olive-gray cotton,
    #     fine woven linen texture, damp dark soot/oil grime on shoulders & lapels -> NEVER peaks 217/255!)
    smock_soft = box_blur_2d((is_smock & (~is_undershirt)).astype(np.float32), radius=4, passes=1)
    smock_dark = albedo * np.array([0.74, 0.76, 0.71], dtype=np.float32)[None, None, :]
    smock_dark = np.minimum(smock_dark, 0.42 + np.maximum(0.0, smock_dark - 0.42) * 0.24)
    shoulder_zone = smoothstep(1.14, 1.38, pz) * (1.0 - smoothstep(0.28, 0.38, np.abs(px)))
    soot_amt = np.clip(
        smoothstep(0.34, 0.78, n_grime) * (0.28 + 0.32 * shoulder_zone)
        + smoothstep(0.46, 0.84, n_stain) * 0.22,
        0.0,
        0.64,
    )
    soot_rgb = np.array([0.12, 0.12, 0.105], dtype=np.float32)[None, None, :]
    smock_dark = smock_dark * (1.0 - soot_amt[:, :, None]) + soot_rgb * soot_amt[:, :, None]
    smock_dark *= (1.0 + linen_weave[:, :, None] * 0.10 + (n_micro[:, :, None] - 0.5) * 0.10)
    smock_dark *= np.clip(0.76 + 0.24 * ao[:, :, None], 0.65, 1.0)
    lapel_seam = np.exp(-((np.abs(px) - 0.095) / 0.010) ** 2) * smoothstep(1.18, 1.38, pz) * smoothstep(0.1, 0.6, -ny)
    smock_dark *= (1.0 - lapel_seam[:, :, None] * 0.24)
    albedo = np.clip(albedo * (1.0 - smock_soft[:, :, None]) + smock_dark * smock_soft[:, :, None], 0.0, 1.0)

    # Color-match TRELLIS.2 forearms & hands slightly paler/cooler to match Ten24 face skin
    is_limbs_soft = box_blur_2d(is_limbs.astype(np.float32), radius=5, passes=1)[:, :, None]
    l_lum = (0.299 * albedo[:, :, 0] + 0.587 * albedo[:, :, 1] + 0.114 * albedo[:, :, 2])[:, :, None]
    pale_limb = (albedo * 0.62 + l_lum * 0.38) * np.array([0.90, 0.92, 0.89], dtype=np.float32)[None, None, :]
    albedo = np.clip(albedo * (1.0 - is_limbs_soft * 0.72) + pale_limb * (is_limbs_soft * 0.72), 0.0, 1.0)

    # 3. Physically accurate roughness contrast across limbs/smock/trousers/boots/wet blood
    blood_red = np.clip((albedo[:, :, 0] - np.maximum(albedo[:, :, 1], albedo[:, :, 2])) * 4.2, 0.0, 1.0)
    blood_wet = smoothstep(0.22, 0.60, blood_red)

    # Strict matte dirty cotton cloth (0.86-0.96) across ENTIRE smock & undershirt -> ZERO glossy specular!
    rough = np.clip(0.91 + (n_grime - 0.5) * 0.08 + linen_weave * 0.04, 0.85, 0.97)
    rough = np.where(is_trousers, np.clip(0.89 - n_micro * 0.06, 0.82, 0.95), rough)
    rough = np.where(is_boots, np.clip(0.42 + n_micro * 0.26, 0.34, 0.74), rough)
    rough = np.where(is_limbs, np.clip(0.44 + n_micro * 0.20, 0.34, 0.68), rough)
    blood_r_target = np.where(is_limbs, 0.22, 0.52)
    rough = rough * (1.0 - blood_wet * 0.58) + blood_r_target * (blood_wet * 0.58)
    rough = np.clip(rough, 0.20, 0.97)

    # Clean, gentle, realistic woven cotton-linen micro-normal (discard wild bake ray-miss spikes on collar/shoulders!)
    flat_n = np.array([0.5, 0.5, 1.0], dtype=np.float32)[None, None, :]
    # Replace extreme dark/ray-miss normal pixels on the collar & upper shoulders with smooth neutral base
    bad_nrm = (normal_ts[:, :, 2] < 0.72) | (np.abs(normal_ts[:, :, 0] - 0.5) > 0.32) | (np.abs(normal_ts[:, :, 1] - 0.5) > 0.32)
    clean_nrm_w = np.clip(undershirt_soft + box_blur_2d(bad_nrm.astype(np.float32), radius=3, passes=1), 0.0, 1.0)[:, :, None]
    nrm_base = normal_ts * (1.0 - clean_nrm_w) + flat_n * clean_nrm_w
    # Compress baked cloth normal gently so folds read soft like cloth (not hard shiny plastic!)
    nrm_base = flat_n + (nrm_base - flat_n) * (1.0 - 0.45 * smock_soft[:, :, None])

    # Add crisp, subtle UV-space cotton weave & fine collar rib micro-normals
    gx_w = (np.cos(xx_px * 2.55 + n_grime * 2.0) * 0.032 + np.gradient(n_micro, axis=1) * 0.14) * np.clip(smock_soft + undershirt_soft, 0.0, 1.0)
    gy_w = (np.cos(yy_px * 2.55 + n_stain * 2.0) * 0.032 + np.gradient(n_micro, axis=0) * 0.14) * np.clip(smock_soft + undershirt_soft, 0.0, 1.0)
    # Subtle fine vertical rib normal strictly on the 1.2cm collar band
    gx_w += (np.cos(np.arctan2(py - 0.002, px) * 72.0) * 0.045) * collar_band * undershirt_soft
    nx_t = np.clip(nrm_base[:, :, 0] + gx_w, 0.18, 0.82)
    ny_t = np.clip(nrm_base[:, :, 1] + gy_w, 0.18, 0.82)
    dx2 = (nx_t - 0.5) * 2.0
    dy2 = (ny_t - 0.5) * 2.0
    nz_t = np.clip(np.sqrt(np.maximum(0.25, 1.0 - dx2 * dx2 - dy2 * dy2)) * 0.5 + 0.5, 0.5, 1.0)
    nrm_final = np.stack([nx_t, ny_t, nz_t], axis=-1)

    orm = np.stack([np.clip(ao, 0.35, 1.0), rough, np.zeros_like(rough)], axis=-1)

    paths = {
        "body_albedo": TEX_DIR / "hero2_body_albedo.png",
        "body_normal": TEX_DIR / "hero2_body_normal.png",
        "body_orm": TEX_DIR / "hero2_body_orm.png",
    }
    for key, arr, cs in (
        ("body_albedo", albedo, "sRGB"),
        ("body_normal", nrm_final, "Non-Color"),
        ("body_orm", orm, "Non-Color"),
    ):
        im = save_np_image(arr, paths[key], cs, topdown=True)
        bpy.data.images.remove(im)
    print(f"  [BodyTex] Repaired & synthesized 2K TRELLIS.2 body PBR maps in {time.time()-t0:.1f}s", flush=True)
    return paths


def assign_body_materials(body: bpy.types.Object, body_maps: dict[str, Path]) -> dict[str, bpy.types.Material]:
    """Assign cleanly separated materials on TRELLIS.2 neck-down body:
    Hero_Limbs_Skin (matches /_Skin$/i), Hero_Cloth_Smock, Hero_Cloth_Trousers, Hero_Boots."""
    albedo_img = bpy.data.images.load(str(body_maps["body_albedo"]))
    albedo_img.name = "hero2_body_albedo"
    albedo_img.colorspace_settings.name = "sRGB"
    albedo_img.pack()

    normal_img = bpy.data.images.load(str(body_maps["body_normal"]))
    normal_img.name = "hero2_body_normal"
    normal_img.colorspace_settings.name = "Non-Color"
    normal_img.pack()

    orm_img = bpy.data.images.load(str(body_maps["body_orm"]))
    orm_img.name = "hero2_body_orm"
    orm_img.colorspace_settings.name = "Non-Color"
    orm_img.pack()

    def make_mat(name: str, spec: float, nrm_str: float, sheen: float = 0.0, coat: float = 0.0) -> bpy.types.Material:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = _find_principled(mat)
        bsdf.inputs["Metallic"].default_value = 0.0
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = spec
        if "Sheen Weight" in bsdf.inputs:
            bsdf.inputs["Sheen Weight"].default_value = sheen
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat

        tx_col = nt.nodes.new("ShaderNodeTexImage")
        tx_col.image = albedo_img
        nt.links.new(tx_col.outputs["Color"], bsdf.inputs["Base Color"])

        tx_orm = nt.nodes.new("ShaderNodeTexImage")
        tx_orm.image = orm_img
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tx_orm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

        tx_nrm = nt.nodes.new("ShaderNodeTexImage")
        tx_nrm.image = normal_img
        nrm_node = nt.nodes.new("ShaderNodeNormalMap")
        nrm_node.inputs["Strength"].default_value = nrm_str
        nt.links.new(tx_nrm.outputs["Color"], nrm_node.inputs["Color"])
        nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    mat_limbs = make_mat("Hero_Limbs_Skin", spec=0.45, nrm_str=0.85, sheen=0.04, coat=0.06)
    mat_smock = make_mat("Hero_Cloth_Smock", spec=0.12, nrm_str=0.82, sheen=0.30)
    mat_trousers = make_mat("Hero_Cloth_Trousers", spec=0.14, nrm_str=0.85, sheen=0.22)
    mat_boots = make_mat("Hero_Boots", spec=0.42, nrm_str=1.05, coat=0.08)

    body.data.materials.clear()
    for m in (mat_limbs, mat_smock, mat_trousers, mat_boots):
        body.data.materials.append(m)

    counts = [0, 0, 0, 0]
    for p in body.data.polygons:
        c = p.center
        ax = abs(c.x)
        if c.z < 0.205:
            mi = 3  # Hero_Boots
        elif ax > 0.340 and 0.78 < c.z < 1.38:
            # ONLY forearms & hands get Hero_Limbs_Skin! ZERO skin polygons on torso/V-chest!
            mi = 0  # Hero_Limbs_Skin
        elif c.z < 0.565:
            mi = 2  # Hero_Cloth_Trousers
        else:
            mi = 1  # Hero_Cloth_Smock (entire torso, shoulders, lapels & crew-neck undershirt!)
        p.material_index = mi
        counts[mi] += 1

    print(f"  [BodyMats] Assigned Limbs={counts[0]}, Smock={counts[1]}, Trousers={counts[2]}, Boots={counts[3]} polys", flush=True)
    return {
        "Hero_Limbs_Skin": mat_limbs,
        "Hero_Cloth_Smock": mat_smock,
        "Hero_Cloth_Trousers": mat_trousers,
        "Hero_Boots": mat_boots,
    }


# ---------------------------------------------------------------------------
# Step 3: Graft & Feminize Ten24 SubD-2 Head + Wet Eyes + Dental Arches
# ---------------------------------------------------------------------------

def build_female_head_materials(head_maps: dict[str, Path]) -> dict[str, bpy.types.Material]:
    """Create Hero_Skin (2K cropped Ten24 female horror skin), Hero_Eye (glossy wet cornea),
    and Hero_Teeth (dark matte-damp gums + stained worn enamel + dark oral cavity)."""
    # 1. Hero_Skin (Ten24 2K cropped head+neck)
    a_img = bpy.data.images.load(str(head_maps["head_albedo"]))
    a_img.name = "hero2_head_albedo"
    a_img.colorspace_settings.name = "sRGB"
    a_img.pack()

    n_img = bpy.data.images.load(str(head_maps["head_normal"]))
    n_img.name = "hero2_head_normal"
    n_img.colorspace_settings.name = "Non-Color"
    n_img.pack()

    o_img = bpy.data.images.load(str(head_maps["head_orm"]))
    o_img.name = "hero2_head_orm"
    o_img.colorspace_settings.name = "Non-Color"
    o_img.pack()

    mat_skin = bpy.data.materials.new("Hero_Skin")
    mat_skin.use_nodes = True
    nt = mat_skin.node_tree
    bsdf = _find_principled(mat_skin)
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.48
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.08
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.26
    if "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = 0.14
    if "Subsurface Scale" in bsdf.inputs:
        bsdf.inputs["Subsurface Scale"].default_value = 0.008

    tx_a = nt.nodes.new("ShaderNodeTexImage")
    tx_a.image = a_img
    nt.links.new(tx_a.outputs["Color"], bsdf.inputs["Base Color"])

    tx_o = nt.nodes.new("ShaderNodeTexImage")
    tx_o.image = o_img
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tx_o.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

    tx_n = nt.nodes.new("ShaderNodeTexImage")
    tx_n.image = n_img
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 0.92
    nt.links.new(tx_n.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    # 2. Hero_Eye (glossy wet corneal eye with bloodshot sclera + dark dilated haunted hazel-brown iris)
    er = 512
    yy, xx = np.mgrid[0:er, 0:er].astype(np.float32)
    du = (xx / (er - 1) - 0.5) * 2.0
    dv = (yy / (er - 1) - 0.5) * 2.0
    rr = np.sqrt(du * du + dv * dv)
    ang = np.arctan2(dv, du)

    eye_col = np.zeros((er, er, 3), dtype=np.float32)
    # Pale jaundiced bloodshot sclera
    vein = (np.sin(ang * 19.0 + rr * 14.0) * np.cos(ang * 11.0 - rr * 8.0)) ** 2
    vein_m = smoothstep(0.46, 0.94, rr) * smoothstep(0.62, 0.95, vein)
    sclera = np.array([0.74, 0.67, 0.59], dtype=np.float32)[None, None, :] * (1.0 - 0.25 * smoothstep(0.62, 1.0, rr))[:, :, None]
    sclera = sclera * (1.0 - vein_m[:, :, None] * 0.62) + np.array([0.52, 0.11, 0.09], dtype=np.float32)[None, None, :] * (vein_m[:, :, None] * 0.62)
    eye_col[:, :] = sclera

    # Limbal ring + haunted dark olive-hazel/brown fibrous iris (distinct from Hero #1!)
    iris_m = 1.0 - smoothstep(0.39, 0.44, rr)
    fibers = 0.5 + 0.5 * (np.sin(ang * 44.0 + np.sin(ang * 7.0) * 2.0) * 0.55 + np.cos(ang * 23.0 + rr * 18.0) * 0.45)
    limbal = smoothstep(0.32, 0.41, rr)
    iris_rgb = np.stack([
        0.16 + 0.14 * fibers,
        0.14 + 0.12 * fibers,
        0.10 + 0.08 * fibers,
    ], axis=-1) * (1.0 - 0.60 * limbal[:, :, None])
    eye_col = eye_col * (1.0 - iris_m[:, :, None]) + iris_rgb * iris_m[:, :, None]

    # Wide dilated dark horror pupil
    pupil_m = 1.0 - smoothstep(0.16, 0.21, rr)
    eye_col = eye_col * (1.0 - pupil_m[:, :, None]) + np.array([0.015, 0.015, 0.018], dtype=np.float32)[None, None, :] * pupil_m[:, :, None]

    eye_path = TEX_DIR / "hero2_eye_albedo.png"
    eye_img = save_np_image(eye_col, eye_path, "sRGB", topdown=True)
    eye_img.name = "hero2_eye_albedo"
    eye_img.pack()

    mat_eye = bpy.data.materials.new("Hero_Eye")
    mat_eye.use_nodes = True
    nt_e = mat_eye.node_tree
    bsdf_e = _find_principled(mat_eye)
    bsdf_e.inputs["Roughness"].default_value = 0.04
    bsdf_e.inputs["IOR"].default_value = 1.40
    if "Coat Weight" in bsdf_e.inputs:
        bsdf_e.inputs["Coat Weight"].default_value = 1.0
    if "Coat Roughness" in bsdf_e.inputs:
        bsdf_e.inputs["Coat Roughness"].default_value = 0.02
    tx_e = nt_e.nodes.new("ShaderNodeTexImage")
    tx_e.image = eye_img
    nt_e.links.new(tx_e.outputs["Color"], bsdf_e.inputs["Base Color"])

    # 3. Hero_Teeth (dark damp matte gums + recessed oral cavity + stained worn teeth enamel)
    # UV layout (bottom-to-top v):
    #   v in [0.00, 0.30]: dark wet oral cavity & recessed tongue
    #   v in [0.30, 0.60]: dark damp matte crimson-brown gums (NO bright plastic specular!)
    #   v in [0.60, 1.00]: stained yellowed-ivory tooth enamel (plaque near gumline v=0.62)
    tr = 512
    tv = np.linspace(0.0, 1.0, tr, dtype=np.float32)[:, None]
    tu = np.linspace(0.0, 1.0, tr, dtype=np.float32)[None, :]
    n_t = fbm_2d(tr, tr, [(16, 0.5), (64, 0.5)], seed=511)

    t_col = np.zeros((tr, tr, 3), dtype=np.float32)
    t_rough = np.full((tr, tr), 0.55, dtype=np.float32)

    # Oral interior / tongue (dark wet cavity)
    cav_rgb = np.array([0.045, 0.018, 0.018], dtype=np.float32)[None, None, :] * (0.80 + 0.40 * n_t[:, :, None])
    # Dark damp matte crimson-brown gums (natural roughness ~0.58 so ZERO plastic white shine under flashlight!)
    gum_rgb = np.array([0.16, 0.052, 0.048], dtype=np.float32)[None, None, :] * (0.78 + 0.44 * n_t[:, :, None])
    # Stained worn yellowed-ivory teeth enamel (darker plaque/blood at gumline v=0.62..0.72)
    gumline_stain = 1.0 - smoothstep(0.62, 0.78, tv)
    tooth_gap = np.abs(np.sin(tu * math.pi * 10.0)) ** 0.35
    enamel_rgb = np.array([0.62, 0.56, 0.42], dtype=np.float32)[None, None, :] * (0.86 + 0.24 * n_t[:, :, None])
    enamel_rgb *= (0.62 + 0.38 * tooth_gap[:, :, None])
    plaque_rgb = np.array([0.22, 0.14, 0.09], dtype=np.float32)[None, None, :]
    enamel_rgb = enamel_rgb * (1.0 - gumline_stain[:, :, None] * 0.58) + plaque_rgb * (gumline_stain[:, :, None] * 0.58)

    w_gum = smoothstep(0.28, 0.34, tv) * (1.0 - smoothstep(0.58, 0.62, tv))
    w_enamel = smoothstep(0.58, 0.62, tv)
    w_cav = np.clip(1.0 - w_gum - w_enamel, 0.0, 1.0)
    t_col = cav_rgb * w_cav[:, :, None] + gum_rgb * w_gum[:, :, None] + enamel_rgb * w_enamel[:, :, None]
    t_rough = 0.62 * w_cav + 0.56 * w_gum + (0.24 + 0.12 * gumline_stain) * w_enamel
    t_orm = np.stack([np.ones_like(t_rough), np.clip(t_rough, 0.18, 0.72), np.zeros_like(t_rough)], axis=-1)

    t_col_p = TEX_DIR / "hero2_teeth_albedo.png"
    t_orm_p = TEX_DIR / "hero2_teeth_orm.png"
    t_img = save_np_image(t_col, t_col_p, "sRGB", topdown=False)
    t_img.name = "hero2_teeth_albedo"
    t_img.pack()
    to_img = save_np_image(t_orm, t_orm_p, "Non-Color", topdown=False)
    to_img.name = "hero2_teeth_orm"
    to_img.pack()

    mat_teeth = bpy.data.materials.new("Hero_Teeth")
    mat_teeth.use_nodes = True
    nt_t = mat_teeth.node_tree
    bsdf_t = _find_principled(mat_teeth)
    if "Specular IOR Level" in bsdf_t.inputs:
        bsdf_t.inputs["Specular IOR Level"].default_value = 0.35
    tx_tc = nt_t.nodes.new("ShaderNodeTexImage")
    tx_tc.image = t_img
    nt_t.links.new(tx_tc.outputs["Color"], bsdf_t.inputs["Base Color"])
    tx_to = nt_t.nodes.new("ShaderNodeTexImage")
    tx_to.image = to_img
    sep_t = nt_t.nodes.new("ShaderNodeSeparateColor")
    nt_t.links.new(tx_to.outputs["Color"], sep_t.inputs["Color"])
    nt_t.links.new(sep_t.outputs["Green"], bsdf_t.inputs["Roughness"])

    return {"Hero_Skin": mat_skin, "Hero_Eye": mat_eye, "Hero_Teeth": mat_teeth}


def build_grafted_female_ten24_head(
    head_mats: dict[str, bpy.types.Material],
    collar_center: mathutils.Vector,
) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, dict[str, Any]]:
    """Import Ten24 SubD-2, trim to head+neck UV island, sculpt into a clearly distinct gaunt
    middle-aged FEMALE technician, cut clean almond eyelids + 20-edge lip seam + dark wet oral
    cavity, build wet corneal eyes + dental arches, remap UVs to dedicated 2K head atlas, and
    align seamlessly onto the 1.68m TRELLIS.2 body!"""
    t0 = time.time()
    before = set(bpy.data.objects)
    bpy.ops.wm.obj_import(filepath=str(TEN24_OBJ))
    head_obj = next(o for o in bpy.data.objects if o not in before and o.type == "MESH")
    head_obj.name = "HeroUpstairs_Head"
    head_obj.data.name = "HeroUpstairs_HeadMesh"
    bpy.context.view_layer.update()

    m = head_obj.data
    m.transform(head_obj.matrix_world)
    head_obj.matrix_world.identity()

    # Normalize to Ten24 canonical 1.78m landmark space first
    verts = np.array([v.co for v in m.vertices], dtype=np.float64)
    zmin, zmax = float(verts[:, 2].min()), float(verts[:, 2].max())
    scale_ref = TEN24_REF_HEIGHT / (zmax - zmin)
    cx = float(np.median(verts[verts[:, 2] > 1.60, 0]))
    cy = float(np.median(verts[(verts[:, 2] > 0.85) & (verts[:, 2] < 1.10) & (np.abs(verts[:, 0] - cx) < 0.18), 1]))
    for v in m.vertices:
        v.co = mathutils.Vector(((v.co.x - cx) * scale_ref, (v.co.y - cy) * scale_ref, (v.co.z - zmin) * scale_ref))
    m.update()

    # Assign 2 materials on head: 0 = Hero_Skin, 1 = Hero_Teeth (for dark wet oral cavity & eye socket back)
    m.materials.clear()
    m.materials.append(head_mats["Hero_Skin"])
    m.materials.append(head_mats["Hero_Teeth"])

    bm = bmesh.new()
    bm.from_mesh(m)
    uv_layer = bm.loops.layers.uv.active
    bm.faces.ensure_lookup_table()

    # 1. Trim cleanly to Ten24 head+neck UV island ABOVE Ten24's slanted sculpted sweater collar rib!
    #    Ten24's collar rises toward the back (+Y), so a slanted cut removes 100% of the collar donut 360 deg!
    del_body = []
    for f in bm.faces:
        u_avg = sum(l[uv_layer].uv.x for l in f.loops) / len(f.loops)
        v_avg = sum(l[uv_layer].uv.y for l in f.loops) / len(f.loops)
        fc = f.calc_center_median()
        z_cut = 1.516 + 0.42 * max(0.0, fc.y - 0.005)
        if not (u_avg > HEAD_U0 and v_avg < HEAD_V1 and fc.z > z_cut):
            del_body.append(f)
        else:
            f.material_index = 0
            f.smooth = True
    bmesh.ops.delete(bm, geom=del_body, context="FACES")

    # Keep only largest connected head+neck component
    bm.verts.ensure_lookup_table()
    visited: set[int] = set()
    comps: list[list[bmesh.types.BMVert]] = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp = []
        q = deque([v])
        visited.add(v.index)
        while q:
            cur = q.popleft()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    q.append(o)
        comps.append(comp)
    if len(comps) > 1:
        comps.sort(key=len, reverse=True)
        bmesh.ops.delete(bm, geom=[v for c in comps[1:] for v in c], context="VERTS")

    # 2. SCULPT INTO CLEARLY DISTINCT GAUNT MIDDLE-AGED FEMALE HOSPITAL TECHNICIAN
    #    (All offsets in canonical 1.78m Ten24 space before final female scale/alignment!)
    bm.verts.ensure_lookup_table()

    # 2a. Smooth/flatten Ten24's sculpted short male hair clumps on the cranium so layered hair cards sit naturally!
    scalp_verts = [
        v for v in bm.verts
        if (v.co.z > 1.695 and v.co.y > -0.042)
        or (v.co.z > 1.565 and v.co.y > 0.025)
        or (v.co.z > 1.635 and abs(v.co.x) > 0.068 and v.co.y > -0.020)
    ]
    for _ in range(14):
        new_co = {}
        for v in scalp_verts:
            nbrs = [e.other_vert(v).co for e in v.link_edges]
            if not nbrs:
                continue
            avg = sum(nbrs, mathutils.Vector((0.0, 0.0, 0.0))) / len(nbrs)
            wz = float(smoothstep(1.565, 1.610, v.co.z))
            wy = float(smoothstep(-0.042, 0.010, v.co.y))
            f = 0.58 * wz * max(wy, float(smoothstep(1.695, 1.725, v.co.z)))
            if f > 1e-4:
                new_co[v] = v.co.lerp(avg, f)
        for v, nc in new_co.items():
            v.co = nc
    # Gently pull bulky male top/side hair volume inward by ~4mm into clean female cranial skull dome
    skull_center = mathutils.Vector((0.0, 0.045, 1.655))
    for v in scalp_verts:
        wz = float(smoothstep(1.660, 1.715, v.co.z))
        wy = float(smoothstep(-0.025, 0.030, v.co.y))
        w = max(wz * float(smoothstep(-0.040, 0.015, v.co.y)), wy * float(smoothstep(1.575, 1.625, v.co.z)))
        if w > 1e-4:
            rad = v.co - skull_center
            v.co -= rad * (0.042 * w)

    # 2b. Feminize jaw, chin, nose, brow, cheeks, temples & neck!
    for v in bm.verts:
        p = v.co

        # Narrower, softer female jaw & chin (-15% bigonial jaw width, narrower oval chin!)
        if 1.515 < p.z < 1.625 and p.y < 0.045:
            wz_jaw = float(smoothstep(1.518, 1.548, p.z) * (1.0 - smoothstep(1.592, 1.625, p.z)))
            wy_jaw = float(1.0 - smoothstep(0.010, 0.045, p.y))
            w_jaw = wz_jaw * wy_jaw
            # Narrow bigonial jaw corners strongly (-15%)
            p.x *= (1.0 - 0.155 * w_jaw)
            # Soften square male chin corners (0.012 < |x| < 0.058)
            if 1.525 < p.z < 1.582 and p.y < -0.005:
                w_chin_corner = math.exp(-((abs(p.x) - 0.030) / 0.018) ** 2) * math.exp(-((p.z - 1.552) / 0.018) ** 2)
                sgn = 1.0 if p.x >= 0 else -1.0
                p.x -= sgn * 0.0042 * w_chin_corner
                p.y += 0.0022 * w_chin_corner
            # Slightly softer, delicately tapered female chin tip (+2.4mm lift, subtle recess)
            if abs(p.x) < 0.028 and 1.525 < p.z < 1.570 and p.y < -0.022:
                w_tip = math.exp(-(p.x / 0.018) ** 2) * math.exp(-((p.z - 1.546) / 0.014) ** 2)
                p.z += 0.0024 * w_tip
                p.y += 0.0020 * w_tip

        # Slimmer female nose bridge (-16% width) & softer refined tip/alae
        if 1.598 < p.z < 1.670 and p.y < -0.036 and abs(p.x) < 0.028:
            w_nose = math.exp(-(p.x / 0.018) ** 2) * float(smoothstep(1.598, 1.610, p.z) * (1.0 - smoothstep(1.655, 1.670, p.z)))
            p.x *= (1.0 - 0.16 * w_nose)
            # Soften dorsal bridge slightly
            w_bridge = math.exp(-(p.x / 0.011) ** 2) * math.exp(-((p.z - 1.640) / 0.018) ** 2)
            p.y += 0.0018 * w_bridge
            # Refine tip & nostrils slightly higher/softer
            w_ntip = math.exp(-(p.x / 0.015) ** 2) * math.exp(-((p.z - 1.614) / 0.010) ** 2)
            p.z += 0.0016 * w_ntip
            p.y += 0.0016 * w_ntip

        # Softer, higher arched female brow ridge (remove heavy male supraorbital bossing!)
        if 1.668 < p.z < 1.712 and p.y < -0.025 and abs(p.x) < 0.062:
            w_brow_boss = math.exp(-(p.x / 0.036) ** 2) * math.exp(-((p.z - 1.685) / 0.013) ** 2)
            p.y += 0.0024 * w_brow_boss
            # Gentle feminine outer-brow arch lift
            w_arch = math.exp(-((abs(p.x) - 0.034) / 0.016) ** 2) * math.exp(-((p.z - 1.686) / 0.012) ** 2)
            p.z += 0.0022 * w_arch

        # Gaunt middle-aged hollowed cheeks & high feminine zygomatic arch!
        if 1.560 < p.z < 1.645 and p.y < 0.018 and 0.022 < abs(p.x) < 0.078:
            w_ch = math.exp(-((abs(p.x) - 0.048) / 0.017) ** 2) * math.exp(-((p.z - 1.606) / 0.020) ** 2) * math.exp(-((p.y + 0.028) / 0.028) ** 2)
            sgn = 1.0 if p.x >= 0 else -1.0
            p.x -= sgn * 0.0056 * w_ch
            p.y += 0.0038 * w_ch

        if 1.628 < p.z < 1.656 and p.y < -0.008 and 0.036 < abs(p.x) < 0.072:
            w_zyg = math.exp(-((abs(p.x) - 0.052) / 0.014) ** 2) * math.exp(-((p.z - 1.642) / 0.011) ** 2)
            sgn = 1.0 if p.x >= 0 else -1.0
            p.x += sgn * 0.0018 * w_zyg
            p.y -= 0.0014 * w_zyg

        # Sunken gaunt temples & orbital tear troughs
        if 1.662 < p.z < 1.722 and p.y < 0.020 and 0.046 < abs(p.x) < 0.085:
            w_tmp = math.exp(-((abs(p.x) - 0.064) / 0.014) ** 2) * math.exp(-((p.z - 1.690) / 0.018) ** 2)
            sgn = 1.0 if p.x >= 0 else -1.0
            p.x -= sgn * 0.0040 * w_tmp

        if 1.638 < p.z < 1.659 and p.y < -0.015 and 0.014 < abs(p.x) < 0.052:
            w_tear = math.exp(-((abs(p.x) - 0.032) / 0.014) ** 2) * math.exp(-((p.z - 1.650) / 0.007) ** 2)
            p.y += 0.0030 * w_tear

        # Slimmer female neck (-14% radial slimming, seamlessly tucked into TRELLIS.2 smock collar!)
        if p.z < 1.572:
            w_nk = float(1.0 - smoothstep(1.525, 1.572, p.z))
            nk_cx, nk_cy = -0.005, 0.024
            p.x = nk_cx + (p.x - nk_cx) * (1.0 - 0.145 * w_nk)
            p.y = nk_cy + (p.y - nk_cy) * (1.0 - 0.130 * w_nk)
            # Subtle sternocleidomastoid hollowing on gaunt front neck
            if 1.490 < p.z < 1.558 and p.y < 0.015 and 0.008 < abs(p.x) < 0.045:
                w_scm = math.exp(-((abs(p.x) - 0.022) / 0.013) ** 2) * math.exp(-((p.z - 1.525) / 0.022) ** 2)
                p.y += 0.0024 * w_scm

    # Relax nape pinch behind jaw cleanly
    nape_verts = [v for v in bm.verts if 1.515 < v.co.z < 1.608 and v.co.y > 0.022 and 0.020 < abs(v.co.x) < 0.092]
    for _ in range(8):
        nc_map = {}
        for v in nape_verts:
            nbrs = [e.other_vert(v).co for e in v.link_edges]
            if not nbrs:
                continue
            avg = sum(nbrs, mathutils.Vector((0.0, 0.0, 0.0))) / len(nbrs)
            f = 0.50 * float(smoothstep(1.515, 1.538, v.co.z) * (1.0 - smoothstep(1.588, 1.608, v.co.z))) * float(smoothstep(0.022, 0.045, v.co.y))
            if f > 1e-4:
                nc_map[v] = v.co.lerp(avg, f)
        for v, nc in nc_map.items():
            v.co = nc

    # 3. Cut clean almond-shaped Ten24 3D eye apertures & extrude fleshy eyelid rims + dark socket back cap!
    eye_aperture_faces = []
    for f in bm.faces:
        if f.material_index != 0:
            continue
        c = f.calc_center_median()
        if c.y > -0.018:
            continue
        for ecx, ecz in [(TEN24_EYE_L.x, TEN24_EYE_L.z), (TEN24_EYE_R.x, TEN24_EYE_R.z)]:
            dx = (c.x - ecx) / 0.0102
            dz_shift = -0.0005 * max(0.0, (c.x - ecx) * (1.0 if ecx > 0 else -1.0) / 0.010)
            dz = (c.z - (ecz + dz_shift)) / 0.0040
            if abs(dx) < 0.96 and (dx * dx + (dz * dz) / max(0.25, 1.0 - 0.50 * dx * dx)) < 1.0:
                eye_aperture_faces.append(f)
                break
    bmesh.ops.delete(bm, geom=eye_aperture_faces, context="FACES")

    lid_edges = [
        e for e in bm.edges
        if e.is_boundary
        and 1.652 < e.verts[0].co.z < 1.674
        and 0.016 < abs(e.verts[0].co.x) < 0.048
        and e.verts[0].co.y < -0.015
    ]
    if lid_edges:
        res = bmesh.ops.extrude_edge_only(bm, edges=lid_edges)
        ext_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        ext_faces = [g for g in res["geom"] if isinstance(g, bmesh.types.BMFace)]
        for v in ext_verts:
            ecx = TEN24_EYE_L.x if v.co.x > 0 else TEN24_EYE_R.x
            v.co.y += 0.0055
            v.co.x += (v.co.x - ecx) * 0.08
            v.co.z += (v.co.z - TEN24_EYE_L.z) * 0.12
        for f in ext_faces:
            f.material_index = 0
            f.smooth = True
        nv_set = set(ext_verts)
        inner_edges = [e for e in res["geom"] if isinstance(e, bmesh.types.BMEdge) and e.verts[0] in nv_set and e.verts[1] in nv_set]
        if inner_edges:
            res2 = bmesh.ops.extrude_edge_only(bm, edges=inner_edges)
            ext2_verts = [g for g in res2["geom"] if isinstance(g, bmesh.types.BMVert)]
            ext2_faces = [g for g in res2["geom"] if isinstance(g, bmesh.types.BMFace)]
            for v in ext2_verts:
                v.co.y += 0.018
            for f in ext2_faces:
                f.material_index = 1  # Dark interior
                f.smooth = True
                for l in f.loops:
                    l[uv_layer].uv = (0.5, 0.12)
            nv2_set = set(ext2_verts)
            back_edges = [e for e in res2["geom"] if isinstance(e, bmesh.types.BMEdge) and e.verts[0] in nv2_set and e.verts[1] in nv2_set]
            for side_fn in (lambda v: v.co.x > 0, lambda v: v.co.x <= 0):
                se = [e for e in back_edges if side_fn(e.verts[0]) and side_fn(e.verts[1])]
                if len(se) >= 3:
                    try:
                        cap = bmesh.ops.contextual_create(bm, geom=se)
                        for cf in cap.get("faces", []):
                            cf.material_index = 1
                            cf.smooth = True
                            for l in cf.loops:
                                l[uv_layer].uv = (0.5, 0.10)
                    except Exception:
                        pass

    # 4. Trace exact 20-edge Ten24 horizontal lip seam (LIP_SEAM_UV_V = 0.1636) -> ZERO jagged holes!
    best_e = None
    best_d = 1e9
    for e in bm.edges:
        c = (e.verts[0].co + e.verts[1].co) * 0.5
        if abs(c.x) < 0.006 and c.y < -0.044 and 1.590 < c.z < 1.598:
            dx = abs(e.verts[1].co.x - e.verts[0].co.x)
            dz = abs(e.verts[1].co.z - e.verts[0].co.z)
            if dx > dz * 1.8 and e.verts[0].link_loops:
                uv0 = e.verts[0].link_loops[0][uv_layer].uv
                d = abs(uv0.y - TEN24_LIP_SEAM_V) + abs(c.x)
                if d < best_d:
                    best_d = d
                    best_e = e

    lip_seam_edges: list[bmesh.types.BMEdge] = []
    if best_e is not None:
        lip_seam_edges.append(best_e)
        for start_v in (best_e.verts[0], best_e.verts[1]):
            cur_e = best_e
            cur_v = start_v
            for _ in range(18):
                cur_faces = set(cur_e.link_faces)
                cands = [ne for ne in cur_v.link_edges if ne != cur_e and not (set(ne.link_faces) & cur_faces)]
                if len(cands) != 1:
                    break
                nxt_e = cands[0]
                nxt_v = nxt_e.other_vert(cur_v)
                if abs(nxt_v.co.x) > 0.0225 or nxt_v.co.y > -0.034:
                    break
                lip_seam_edges.append(nxt_e)
                cur_e = nxt_e
                cur_v = nxt_v

    print(f"  [Ten24Head] Splitting exact {len(lip_seam_edges)}-edge Ten24 lip seam & building dark wet oral cavity...", flush=True)
    if lip_seam_edges:
        bmesh.ops.split_edges(bm, edges=lip_seam_edges)

    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    mouth_open_edges = [
        e for e in bm.edges
        if e.is_boundary
        and abs(e.verts[0].co.x) < 0.026
        and abs(e.verts[1].co.x) < 0.026
        and 1.586 < e.verts[0].co.z < 1.602
        and e.verts[0].co.y < -0.032
    ]

    # Classify mouth boundary vertices strictly: ONLY the two actual commissure endpoints (|x| > 0.014)
    # can ever be corners! Every interior seam vertex is voted cleanly as upper vs lower lip by its face center Z.
    upper_votes: dict[bmesh.types.BMVert, int] = {}
    lower_votes: dict[bmesh.types.BMVert, int] = {}
    for e in mouth_open_edges:
        if not e.link_faces:
            continue
        fz = e.link_faces[0].calc_center_median().z
        ez = 0.5 * (e.verts[0].co.z + e.verts[1].co.z)
        for v in e.verts:
            if fz >= ez:
                upper_votes[v] = upper_votes.get(v, 0) + 1
            else:
                lower_votes[v] = lower_votes.get(v, 0) + 1

    all_mouth_v = set(upper_votes.keys()) | set(lower_votes.keys())
    corners: set[bmesh.types.BMVert] = set()
    upper_lip_verts: set[bmesh.types.BMVert] = set()
    lower_lip_verts: set[bmesh.types.BMVert] = set()
    for v in all_mouth_v:
        uv_cnt = upper_votes.get(v, 0)
        lv_cnt = lower_votes.get(v, 0)
        if uv_cnt > 0 and lv_cnt > 0 and abs(v.co.x) > 0.014:
            corners.add(v)
        elif uv_cnt >= lv_cnt:
            upper_lip_verts.add(v)
        else:
            lower_lip_verts.add(v)
    corner_half_w = max((abs(v.co.x) for v in corners), default=0.0205)

    # Extrude 3-ring dark wet recessed oral cavity + rear throat cap, explicitly tagging upper vs lower oral verts!
    oral_cavity_vert_objs: set[bmesh.types.BMVert] = set()
    upper_oral_vert_objs: set[bmesh.types.BMVert] = set()
    lower_oral_vert_objs: set[bmesh.types.BMVert] = set()
    if mouth_open_edges:
        cur_edges = mouth_open_edges
        # Track upper/lower lineage per vertex across extruded rings so jawOpen NEVER drags the upper roof!
        vert_is_upper: dict[bmesh.types.BMVert, bool] = {}
        for v in upper_lip_verts:
            vert_is_upper[v] = True
        for v in lower_lip_verts:
            vert_is_upper[v] = False
        for v in corners:
            vert_is_upper[v] = True
        ring_specs = [
            (0.018, 0.94, 1.12, 0.000),
            (0.024, 1.14, 1.28, -0.001),
            (0.022, 0.68, 0.72, -0.005),
        ]
        last_verts = []
        for dy, sx, sz, dz in ring_specs:
            res = bmesh.ops.extrude_edge_only(bm, edges=cur_edges)
            new_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
            new_edges = [g for g in res["geom"] if isinstance(g, bmesh.types.BMEdge)]
            new_faces = [g for g in res["geom"] if isinstance(g, bmesh.types.BMFace)]
            nv_set = set(new_verts)
            # Inherit upper/lower tag from the connecting extrusion edge to previous ring
            for v in new_verts:
                is_up = v.co.z >= 1.594
                for e in v.link_edges:
                    o = e.other_vert(v)
                    if o not in nv_set and o in vert_is_upper:
                        is_up = vert_is_upper[o]
                        break
                vert_is_upper[v] = is_up
                oral_cavity_vert_objs.add(v)
                if is_up:
                    upper_oral_vert_objs.add(v)
                else:
                    lower_oral_vert_objs.add(v)
                v.co.y += dy
                v.co.x *= sx
                # Push upper oral roof cleanly ABOVE upper teeth (+4mm) and lower floor slightly down (-2mm)!
                roof_lift = 0.0045 if is_up else -0.0022
                v.co.z = 1.594 + (v.co.z - 1.594) * sz + dz + roof_lift
            for f in new_faces:
                f.material_index = 1  # Dark wet oral cavity
                f.smooth = True
                for l in f.loops:
                    l[uv_layer].uv = (0.5, 0.14)
            cur_edges = [e for e in new_edges if e.verts[0] in nv_set and e.verts[1] in nv_set]
            last_verts = new_verts
        if len(last_verts) >= 3:
            try:
                cap_res = bmesh.ops.contextual_create(bm, geom=cur_edges)
                for g in cap_res.get("faces", []):
                    g.material_index = 1
                    g.smooth = True
                    for l in g.loops:
                        l[uv_layer].uv = (0.5, 0.10)
            except Exception:
                pass

    bm.verts.ensure_lookup_table()

    def bfs_lip(seeds: set[bmesh.types.BMVert], max_hops: int = 5) -> dict[int, int]:
        dist = {v.index: 0 for v in seeds}
        q = deque(seeds)
        while q:
            cur = q.popleft()
            d = dist[cur.index]
            if d >= max_hops:
                continue
            for e in cur.link_edges:
                o = e.other_vert(cur)
                # NEVER walk into extruded oral cavity rings!
                if o.index not in dist and o not in corners and o not in oral_cavity_vert_objs:
                    dist[o.index] = d + 1
                    q.append(o)
        return dist

    d_upper = bfs_lip(upper_lip_verts, max_hops=5)
    d_lower = bfs_lip(lower_lip_verts, max_hops=5)
    corner_indices: set[int] = {v.index for v in corners}
    oral_indices: set[int] = {v.index for v in oral_cavity_vert_objs}
    upper_oral_indices: set[int] = {v.index for v in upper_oral_vert_objs}
    lower_oral_indices: set[int] = {v.index for v in lower_oral_vert_objs}
    upper_zone_indices: set[int] = set()
    lower_zone_indices: set[int] = set()
    for v in bm.verts:
        if v.index in corner_indices or v.index in oral_indices:
            continue
        du, dl = d_upper.get(v.index, 999), d_lower.get(v.index, 999)
        if du < dl:
            upper_zone_indices.add(v.index)
        elif dl < du:
            lower_zone_indices.add(v.index)

    # Subtle haunted resting jaw part (~4.2 deg) so parted lips show subtle glint of teeth in neutral!
    jaw_rest_rot = mathutils.Matrix.Rotation(math.radians(4.2), 3, "X")
    hw_lip = max(corner_half_w - 0.0004, 0.019)
    for v in bm.verts:
        if v.index in corner_indices:
            continue
        p = v.co
        u_m = min(1.0, abs(p.x) / hw_lip)
        oval_u = (1.0 - (u_m ** 2.6)) ** 0.72
        if v.index in upper_zone_indices and abs(p.x) < corner_half_w and p.y < -0.025:
            w = oval_u * max(0.0, 1.0 - d_upper.get(v.index, 5) / 5.0)
            p.z += 0.0014 * w
            p.y -= 0.0007 * w
        if v.index not in upper_zone_indices and v.index not in upper_oral_indices and 1.500 < p.z < 1.600 and p.y < 0.026:
            lip_band = float(smoothstep(1.576, 1.592, p.z))
            chin_wx = float(1.0 - smoothstep(0.036, 0.072, abs(p.x)))
            wx = oval_u * lip_band + chin_wx * (1.0 - lip_band)
            wz = float(smoothstep(1.504, 1.538, p.z) * (1.0 - smoothstep(1.591, 1.600, p.z)))
            if v.index in lower_zone_indices or v.index in lower_oral_indices:
                wz = max(wz, 0.98)
                wx = oval_u
            wy = float(1.0 - smoothstep(-0.018, 0.026, p.y))
            w = wz * wx * wy
            if w > 1e-4:
                rel = p - TEN24_TMJ_PIVOT
                rotated = TEN24_TMJ_PIVOT + (jaw_rest_rot @ rel)
                p.x += (rotated.x - p.x) * w
                p.y += (rotated.y - p.y) * w
                p.z += (rotated.z - p.z) * w

    # 4b. Smoothly extend the pure-skin Ten24 neck base downward in 5 gently-tapered rings
    #     straight into the TRELLIS.2 hospital undershirt V-neck (preserving continuous parent UVs -> ZERO stripes!)
    bm.edges.ensure_lookup_table()
    neck_bot_edges = [e for e in bm.edges if e.is_boundary and e.verts[0].co.z < 1.575 and e.verts[1].co.z < 1.575]
    if neck_bot_edges:
        bot_v0 = list({v for e in neck_bot_edges for v in e.verts})
        # Record parent U coordinate for every bottom-ring vertex BEFORE extruding so UVs never twist/stretch!
        vert_u_map: dict[bmesh.types.BMVert, float] = {}
        for v in bot_v0:
            us = [l[uv_layer].uv.x for l in v.link_loops]
            vert_u_map[v] = float(np.median(us)) if us else 0.755
        for _ in range(5):
            bmesh.ops.smooth_vert(bm, verts=bot_v0, factor=0.48, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        nk_cx_loc = float(np.mean([v.co.x for v in bot_v0]))
        nk_cy_loc = float(np.mean([v.co.y for v in bot_v0]))
        cur_nk = neck_bot_edges
        for dz_step, sx_f, sy_f, dy_shift, v_uv_t in (
            (-0.024, 0.96, 0.97, +0.002, 0.104),
            (-0.026, 0.94, 0.95, +0.003, 0.098),
            (-0.026, 0.92, 0.93, +0.003, 0.092),
            (-0.026, 0.88, 0.90, +0.004, 0.086),
            (-0.028, 0.82, 0.86, +0.004, 0.082),
        ):
            res_nk = bmesh.ops.extrude_edge_only(bm, edges=cur_nk)
            nv_nk = [g for g in res_nk["geom"] if isinstance(g, bmesh.types.BMVert)]
            ne_nk = [g for g in res_nk["geom"] if isinstance(g, bmesh.types.BMEdge)]
            nf_nk = [g for g in res_nk["geom"] if isinstance(g, bmesh.types.BMFace)]
            nv_set = set(nv_nk)
            for v in nv_nk:
                pu = 0.755
                for e in v.link_edges:
                    o = e.other_vert(v)
                    if o not in nv_set and o in vert_u_map:
                        pu = vert_u_map[o]
                        break
                vert_u_map[v] = pu
                v.co.z += dz_step
                v.co.x = nk_cx_loc + (v.co.x - nk_cx_loc) * sx_f
                v.co.y = nk_cy_loc + (v.co.y - nk_cy_loc) * sy_f + dy_shift
            for f in nf_nk:
                f.material_index = 0
                f.smooth = True
                for l in f.loops:
                    if l.vert in nv_set:
                        l[uv_layer].uv = (float(vert_u_map[l.vert]), float(v_uv_t))
            cur_nk = [e for e in ne_nk if e.verts[0] in nv_set and e.verts[1] in nv_set]

    # 5. Remap Hero_Skin UVs from [HEAD_U0..HEAD_U1] x [HEAD_V0..HEAD_V1] -> [0..1] x [0..1]
    du_h = HEAD_U1 - HEAD_U0
    dv_h = HEAD_V1 - HEAD_V0
    for f in bm.faces:
        if f.material_index == 0:
            for l in f.loops:
                uv = l[uv_layer].uv
                l[uv_layer].uv = (
                    float(np.clip((uv.x - HEAD_U0) / du_h, 0.001, 0.999)),
                    float(np.clip((uv.y - HEAD_V0) / dv_h, 0.001, 0.999)),
                )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(m)
    bm.free()
    m.update()

    # 6. Build glossy wet corneal eyeballs & sculpted female dental arches right in canonical Ten24 space!
    eyes_obj = _build_ten24_eyeballs(head_mats["Hero_Eye"])
    teeth_obj, lower_teeth_idx = _build_ten24_dental_arches(head_mats["Hero_Teeth"])

    # 7. Compute exact female head graft transform -> aligns Ten24 head & neck seamlessly onto 1.68m TRELLIS.2!
    #    Female cranial proportions: sx=0.910, sy=0.920, sz=0.935 -> total height 1.680m!
    sx_h, sy_h, sz_h = 0.910, 0.920, 0.935
    h_verts = np.array([v.co for v in head_obj.data.vertices], dtype=np.float64)
    neck_sel = h_verts[:, 2] < 1.505
    nk_cx_ref = float(np.median(h_verts[neck_sel, 0]))
    nk_cy_ref = float(np.median(h_verts[neck_sel, 1]))
    crown_z_ref = float(h_verts[:, 2].max())

    # Target: crown at 1.678m (hair sits ~4mm above -> 1.682m!), neck cleanly centered in TRELLIS.2 collar!
    neck_mid_sel = (h_verts[:, 2] >= 1.480) & (h_verts[:, 2] <= 1.535)
    nk_cx_ref = float(np.median(h_verts[neck_mid_sel, 0]))
    nk_cy_ref = float(np.median(h_verts[neck_mid_sel, 1]))
    dx_h = collar_center.x - nk_cx_ref * sx_h
    dy_h = collar_center.y - nk_cy_ref * sy_h - 0.012
    dz_h = 1.678 - crown_z_ref * sz_h

    mat_graft = (
        mathutils.Matrix.Translation((dx_h, dy_h, dz_h))
        @ mathutils.Matrix.Diagonal((sx_h, sy_h, sz_h, 1.0))
    )
    for ob in (head_obj, eyes_obj, teeth_obj):
        ob.data.transform(mat_graft)
        ob.data.update()

    # Record transformed landmark coordinates for 16 FACS shape keys & 5-shot QA cameras!
    eye_l_w = mat_graft @ TEN24_EYE_L
    eye_r_w = mat_graft @ TEN24_EYE_R
    tmj_w = mat_graft @ TEN24_TMJ_PIVOT
    lip_z_w = (mat_graft @ mathutils.Vector((0.0, -0.050, 1.594))).z

    head_tris = sum(len(p.vertices) - 2 for p in head_obj.data.polygons)
    print(
        f"  [Ten24Head] Grafted & feminized Ten24 SubD-2 head: {head_tris:,} tris | "
        f"eye_z={eye_l_w.z:.3f}m, lip_z={lip_z_w:.3f}m, neck_min_z={min(v.co.z for v in head_obj.data.vertices):.3f}m ({time.time()-t0:.1f}s)",
        flush=True,
    )
    meta = {
        "upper_zone_indices": upper_zone_indices,
        "lower_zone_indices": lower_zone_indices,
        "corner_indices": corner_indices,
        "oral_indices": oral_indices,
        "upper_oral_indices": upper_oral_indices,
        "lower_oral_indices": lower_oral_indices,
        "corner_half_w": corner_half_w * sx_h,
        "lower_teeth_indices": lower_teeth_idx,
        "mat_graft": mat_graft,
        "eye_l": eye_l_w,
        "eye_r": eye_r_w,
        "tmj_pivot": tmj_w,
        "lip_z": lip_z_w,
        "sx": sx_h,
        "sy": sy_h,
        "sz": sz_h,
    }
    return head_obj, eyes_obj, teeth_obj, meta


def _build_ten24_eyeballs(mat_eye: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    for center, gaze_yaw in (
        (TEN24_EYE_L, math.radians(-2.2)),
        (TEN24_EYE_R, math.radians(+3.0)),
    ):
        sub = bmesh.new()
        bmesh.ops.create_uvsphere(sub, u_segments=24, v_segments=16, radius=TEN24_EYE_RADIUS)
        bmesh.ops.transform(sub, matrix=mathutils.Matrix.Rotation(math.radians(90.0), 4, "X"), verts=sub.verts)
        for v in sub.verts:
            if v.co.y < -TEN24_EYE_RADIUS * 0.72:
                ft = (-v.co.y - TEN24_EYE_RADIUS * 0.72) / (TEN24_EYE_RADIUS * 0.28)
                v.co.y -= 0.0014 * (ft ** 1.4)
        sub_uv = sub.loops.layers.uv.new("UVMap")
        for f in sub.faces:
            f.smooth = True
            for l in f.loops:
                p = l.vert.co
                if p.y < 0.0:
                    u = 0.5 + (p.x / (TEN24_EYE_RADIUS * 1.15)) * 0.45
                    vc = 0.5 + (p.z / (TEN24_EYE_RADIUS * 1.15)) * 0.45
                else:
                    ang = math.atan2(p.z, p.x)
                    u = 0.5 + math.cos(ang) * 0.46
                    vc = 0.5 + math.sin(ang) * 0.46
                l[sub_uv].uv = (float(np.clip(u, 0.02, 0.98)), float(np.clip(vc, 0.02, 0.98)))
        rot_g = mathutils.Matrix.Rotation(gaze_yaw, 4, "Z") @ mathutils.Matrix.Rotation(math.radians(-1.8), 4, "X")
        bmesh.ops.transform(sub, matrix=mathutils.Matrix.Translation(center) @ rot_g, verts=sub.verts)
        tmp = bpy.data.meshes.new("_tmp_eye")
        sub.to_mesh(tmp)
        sub.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)

    mesh = bpy.data.meshes.new("HeroUpstairs_EyesMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat_eye)
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new("HeroUpstairs_Eyes", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def _build_ten24_dental_arches(mat_teeth: bpy.types.Material) -> tuple[bpy.types.Object, set[int]]:
    """Build female-proportioned upper & lower stained dental arches + dark matte gums + tongue."""
    bm = bmesh.new()
    lower_flags: list[bool] = []

    def add_arch(is_upper: bool, z_base: float, y_front: float, arch_rx: float, arch_ry: float, tilt_rad: float) -> None:
        sub = bmesh.new()
        sub_uv = sub.loops.layers.uv.new("UVMap")

        # 1. Compact gum ridge (tucked slightly higher/lower so gums sit cleanly behind lips!)
        n_arc, n_ring = 16, 8
        gum_rings = []
        for i in range(n_arc + 1):
            ang = math.radians(-80.0 + (i / n_arc) * 160.0)
            cx = math.sin(ang) * arch_rx
            cy = y_front + (1.0 - math.cos(ang)) * arch_ry + 0.0012
            nx, ny = math.sin(ang), -math.cos(ang)
            ring = []
            for j in range(n_ring):
                phi = 2.0 * math.pi * j / n_ring
                ring.append(sub.verts.new((
                    cx + nx * 0.0036 * math.cos(phi),
                    cy + ny * 0.0036 * math.cos(phi),
                    z_base + (0.0046 if is_upper else -0.0046) + 0.0042 * math.sin(phi),
                )))
            gum_rings.append(ring)
        for i in range(n_arc):
            for j in range(n_ring):
                jn = (j + 1) % n_ring
                f = sub.faces.new((gum_rings[i][j], gum_rings[i + 1][j], gum_rings[i + 1][jn], gum_rings[i][jn]))
                f.smooth = True
                for l in f.loops:
                    l[sub_uv].uv = (0.1 + 0.8 * (i / n_arc), 0.45)

        # 2. 10 Individual female-proportioned sculpted teeth along horseshoe arch
        n_teeth = 10
        for ti in range(n_teeth):
            u_t = (ti + 0.5) / n_teeth
            ang = math.radians(-66.0 + u_t * 132.0)
            dc = abs(ti - (n_teeth - 1) / 2.0)
            w_t = 0.0052 if dc < 1.2 else (0.0045 if dc < 2.2 else 0.0048)
            h_t = 0.0076 if (is_upper and dc < 1.2) else (0.0068 if dc < 2.6 else 0.0062)
            if not is_upper:
                w_t *= 0.88
                h_t *= 0.92
            d_t = 0.0034

            jitter_z = math.sin(ti * 3.9 + (0.0 if is_upper else 1.9)) * 0.0005
            jitter_tilt = math.cos(ti * 4.7) * math.radians(3.5)
            cx = math.sin(ang) * arch_rx
            cy = y_front + (1.0 - math.cos(ang)) * arch_ry
            cz = z_base + (-h_t * 0.36 if is_upper else +h_t * 0.36) + jitter_z

            tb = bmesh.new()
            bmesh.ops.create_icosphere(tb, subdivisions=1, radius=1.0)
            for v in tb.verts:
                x, y, z = v.co.x, v.co.y, v.co.z
                tip_t = (-z if is_upper else z) * 0.5 + 0.5
                is_canine = 1.8 < dc < 2.7
                edge_w = 0.72 if is_canine else 0.94
                xs = w_t * 0.48 * (edge_w + (1.0 - edge_w) * (1.0 - tip_t))
                ys = d_t * (1.0 - 0.50 * tip_t)
                zs = h_t * 0.54 * (1.10 if is_canine else 1.0)
                z_sq = z * (0.92 if (not is_canine and tip_t > 0.7) else 1.0)
                v.co = mathutils.Vector((x * xs, y * ys, z_sq * zs))

            rot = mathutils.Matrix.Rotation(-ang, 4, "Z") @ mathutils.Matrix.Rotation(jitter_tilt, 4, "Y")
            bmesh.ops.transform(tb, matrix=mathutils.Matrix.Translation((cx, cy, cz)) @ rot, verts=tb.verts)
            t_uv = tb.loops.layers.uv.new("UVMap")
            for f in tb.faces:
                f.smooth = True
                for l in f.loops:
                    lz = l.vert.co.z - cz
                    tv = 0.63 + 0.33 * np.clip((-lz / h_t + 0.5) if is_upper else (lz / h_t + 0.5), 0.0, 1.0)
                    tu = np.clip((ti + 0.5 + (l.vert.co.x - cx) / max(w_t, 0.002) * 0.45) / n_teeth, 0.02, 0.98)
                    l[t_uv].uv = (float(tu), float(tv))
            tmp = bpy.data.meshes.new("_tmp_tooth")
            tb.to_mesh(tmp)
            tb.free()
            sub.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)

        if not is_upper:
            tgb = bmesh.new()
            bmesh.ops.create_uvsphere(tgb, u_segments=12, v_segments=8, radius=1.0)
            tgb_uv = tgb.loops.layers.uv.new("UVMap")
            for v in tgb.verts:
                v.co = mathutils.Vector((v.co.x * 0.012, v.co.y * 0.018 + y_front + 0.029, v.co.z * 0.0042 + z_base - 0.002))
            for f in tgb.faces:
                f.smooth = True
                for l in f.loops:
                    l[tgb_uv].uv = (0.5, 0.16)
            tmp = bpy.data.meshes.new("_tmp_tongue")
            tgb.to_mesh(tmp)
            tgb.free()
            sub.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)

        if tilt_rad != 0.0:
            rot_m = mathutils.Matrix.Rotation(tilt_rad, 3, "X")
            for v in sub.verts:
                v.co = TEN24_TMJ_PIVOT + (rot_m @ (v.co - TEN24_TMJ_PIVOT))

        prev_n = len(bm.verts)
        tmp = bpy.data.meshes.new("_tmp_arch")
        sub.to_mesh(tmp)
        sub.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        lower_flags.extend([not is_upper] * (len(bm.verts) - prev_n))

    # Seat dental arches 4mm cleanly behind the inner lip rim so upper oral cavity membrane NEVER clips upper teeth!
    add_arch(is_upper=True, z_base=1.5960, y_front=-0.0432, arch_rx=0.0192, arch_ry=0.021, tilt_rad=0.0)
    add_arch(is_upper=False, z_base=1.5916, y_front=-0.0422, arch_rx=0.0176, arch_ry=0.019, tilt_rad=math.radians(4.2))

    mesh = bpy.data.meshes.new("HeroUpstairs_TeethMesh")
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat_teeth)
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new("HeroUpstairs_Teeth", mesh)
    bpy.context.collection.objects.link(obj)
    return obj, {i for i, fl in enumerate(lower_flags) if fl}


# ---------------------------------------------------------------------------
# Step 4: Layered Alpha-Masked Shoulder-Length Matted Hair Cards (Hero_Hair)
# ---------------------------------------------------------------------------

def build_layered_hair_cards(
    head_obj: bpy.types.Object,
    body_obj: bpy.types.Object,
    hair_maps: dict[str, Path],
    head_meta: dict[str, Any],
) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Material]:
    """Build:
      1. Opaque sculpted dark matted under-hair / scalp cap volume (HeroUpstairs_HairCap, Hero_Hair_Cap)
         hugs the crown, temples & occiput directly beneath the part -> ZERO hollow crown rim or stippling!
      2. 3-layer organically draped alpha-masked matted shoulder-length hair cards (HeroUpstairs_Hair,
         Hero_Hair, exact glTF alphaMode=MASK alphaCutoff=0.48) with crisp wispy tapered tips!"""
    t0 = time.time()

    # 1. Material Hero_Hair (EXACT glTF alphaMode=MASK, alphaCutoff=0.48, doubleSided=True via Math GREATER_THAN!)
    img_rgba = bpy.data.images.load(str(hair_maps["hair_rgba"]))
    img_rgba.name = "hero2_haircard_rgba"
    img_rgba.colorspace_settings.name = "sRGB"
    img_rgba.pack()

    img_nrm = bpy.data.images.load(str(hair_maps["hair_normal"]))
    img_nrm.name = "hero2_haircard_normal"
    img_nrm.colorspace_settings.name = "Non-Color"
    img_nrm.pack()

    img_orm = bpy.data.images.load(str(hair_maps["hair_orm"]))
    img_orm.name = "hero2_haircard_orm"
    img_orm.colorspace_settings.name = "Non-Color"
    img_orm.pack()

    mat_hair = bpy.data.materials.new("Hero_Hair")
    mat_hair.use_nodes = True
    mat_hair.use_backface_culling = False
    try:
        mat_hair.blend_method = "CLIP"
        mat_hair.alpha_threshold = 0.48
    except Exception:
        pass

    nt = mat_hair.node_tree
    bsdf = _find_principled(mat_hair)
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.36
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = 0.12

    tx_col = nt.nodes.new("ShaderNodeTexImage")
    tx_col.image = img_rgba
    nt.links.new(tx_col.outputs["Color"], bsdf.inputs["Base Color"])
    # Blender 5.2 glTF exporter emits exact alphaMode="MASK", alphaCutoff=0.48 via GREATER_THAN threshold!
    mth_cut = nt.nodes.new("ShaderNodeMath")
    mth_cut.operation = "GREATER_THAN"
    mth_cut.inputs[1].default_value = 0.48
    nt.links.new(tx_col.outputs["Alpha"], mth_cut.inputs[0])
    nt.links.new(mth_cut.outputs["Value"], bsdf.inputs["Alpha"])

    tx_orm = nt.nodes.new("ShaderNodeTexImage")
    tx_orm.image = img_orm
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tx_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

    tx_nrm = nt.nodes.new("ShaderNodeTexImage")
    tx_nrm.image = img_nrm
    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = 0.85
    nt.links.new(tx_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    # 1b. Opaque sculpted dark matted under-hair cap material (Hero_Hair_Cap: alphaMode=OPAQUE, shares normal!)
    mat_cap = bpy.data.materials.new("Hero_Hair_Cap")
    mat_cap.use_nodes = True
    nt_c = mat_cap.node_tree
    bsdf_c = _find_principled(mat_cap)
    bsdf_c.inputs["Base Color"].default_value = (0.042, 0.032, 0.026, 1.0)
    bsdf_c.inputs["Metallic"].default_value = 0.0
    bsdf_c.inputs["Roughness"].default_value = 0.68
    if "Specular IOR Level" in bsdf_c.inputs:
        bsdf_c.inputs["Specular IOR Level"].default_value = 0.28
    if "Sheen Weight" in bsdf_c.inputs:
        bsdf_c.inputs["Sheen Weight"].default_value = 0.14
    tx_cn = nt_c.nodes.new("ShaderNodeTexImage")
    tx_cn.image = img_nrm
    nm_c = nt_c.nodes.new("ShaderNodeNormalMap")
    nm_c.inputs["Strength"].default_value = 0.90
    nt_c.links.new(tx_cn.outputs["Color"], nm_c.inputs["Color"])
    nt_c.links.new(nm_c.outputs["Normal"], bsdf_c.inputs["Normal"])

    # 2. Build BVH trees of Head & Body so every card seats cleanly on the scalp and drapes OVER shoulders!
    bm_h = bmesh.new()
    bm_h.from_mesh(head_obj.data)
    bvh_head = BVHTree.FromBMesh(bm_h)
    bm_h.free()

    bm_b = bmesh.new()
    bm_b.from_mesh(body_obj.data)
    bvh_body = BVHTree.FromBMesh(bm_b)
    bm_b.free()

    # Exact cranial center in final 1.68m world space
    eye_mid = (head_meta["eye_l"] + head_meta["eye_r"]) * 0.5
    h_verts = np.array([v.co for v in head_obj.data.vertices], dtype=np.float64)
    crown_z = float(h_verts[:, 2].max())
    skull_c = mathutils.Vector((eye_mid.x, eye_mid.y + 0.068, crown_z - 0.088))
    part_x = eye_mid.x - 0.008  # Natural slight off-center female part (matches concept!)

    def project_onto_scalp(p: mathutils.Vector, offset: float = 0.002) -> tuple[mathutils.Vector, mathutils.Vector]:
        loc, nrm, _, _ = bvh_head.find_nearest(p)
        if loc is None:
            return p, mathutils.Vector((0.0, 0.0, 1.0))
        out_dir = (loc - skull_c).normalized()
        if nrm.dot(out_dir) < 0:
            nrm = -nrm
        return loc + nrm * offset, nrm

    def push_outside_head_and_body(
        p: mathutils.Vector,
        head_pad: float,
        body_pad: float,
        side_sign: float,
        face_clear_x: float = 0.056,
    ) -> mathutils.Vector:
        q = p.copy()
        # Keep hair parted CLEANLY away from eyes, nose & mouth so BOTH haunted eyes and snarl read 100%!
        if q.y < eye_mid.y + 0.022 and q.z < eye_mid.z + 0.048:
            rel_x = (q.x - eye_mid.x) * side_sign
            if rel_x < face_clear_x:
                q.x = eye_mid.x + side_sign * face_clear_x
        # Keep hair outside face/skull
        loc_h, nrm_h, _, dist_h = bvh_head.find_nearest(q)
        if loc_h is not None:
            to_q = q - loc_h
            if to_q.dot(nrm_h) < head_pad and dist_h < 0.06:
                q = loc_h + nrm_h * head_pad
        # Keep shoulder-length hair cleanly draped OVER TRELLIS.2 smock shoulders & collar!
        if q.z < 1.465:
            loc_b, nrm_b, _, dist_b = bvh_body.find_nearest(q)
            if loc_b is not None:
                to_q = q - loc_b
                if to_q.dot(nrm_b) < body_pad and dist_b < 0.07:
                    q = loc_b + nrm_b * body_pad
        return q

    # 2b. Build OPAQUE sculpted dark matted under-hair / scalp cap volume (HeroUpstairs_HairCap)
    #     directly over the smoothed Ten24 cranium crown, temples & occiput -> ZERO hollow crown rim!
    bm_cap = bmesh.new()
    cap_uv = bm_cap.loops.layers.uv.new("UVMap")
    n_az, n_el = 32, 14
    cap_rings: list[list[bmesh.types.BMVert]] = []
    for ei in range(n_el + 1):
        et = ei / n_el
        ring = []
        for ai in range(n_az):
            ang = 2.0 * math.pi * ai / n_az
            ca, sa = math.cos(ang), math.sin(ang)
            front_w = max(0.0, -sa)
            back_w = max(0.0, sa)
            max_phi = math.radians(92.0 - 38.0 * (front_w ** 1.4) + 32.0 * (back_w ** 1.3))
            phi = max(0.02, et * max_phi)
            dir_v = mathutils.Vector((math.sin(phi) * ca, math.sin(phi) * sa, math.cos(phi)))
            probe = skull_c + dir_v * 0.16
            sp, sn = project_onto_scalp(probe, offset=0.0022)
            edge_taper = float(1.0 - smoothstep(0.78, 1.0, et))
            part_dip = 1.0 - 0.55 * math.exp(-((sp.x - part_x) / 0.012) ** 2) * (1.0 - back_w * 0.7)
            ridge = 0.0032 * (0.5 + 0.5 * math.sin(ang * 18.0 + et * 5.0)) * edge_taper * part_dip
            lift = (0.0038 * edge_taper * part_dip + ridge) - 0.0022 * (1.0 - edge_taper)
            p_cap = sp + sn * lift
            ring.append(bm_cap.verts.new(p_cap))
        cap_rings.append(ring)

    for ei in range(n_el):
        v0 = 1.0 - (ei / n_el) * 0.75
        v1 = 1.0 - ((ei + 1) / n_el) * 0.75
        for ai in range(n_az):
            an = (ai + 1) % n_az
            u0 = 0.02 + (ai / n_az) * 0.21
            u1 = 0.02 + ((ai + 1) / n_az) * 0.21
            try:
                f = bm_cap.faces.new((cap_rings[ei][ai], cap_rings[ei][an], cap_rings[ei + 1][an], cap_rings[ei + 1][ai]))
                f.smooth = True
                f.loops[0][cap_uv].uv = (u0, v0)
                f.loops[1][cap_uv].uv = (u1, v0)
                f.loops[2][cap_uv].uv = (u1, v1)
                f.loops[3][cap_uv].uv = (u0, v1)
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
    cap_mesh = bpy.data.meshes.new("HeroUpstairs_HairCapMesh")
    bm_cap.to_mesh(cap_mesh)
    bm_cap.free()
    cap_mesh.materials.append(mat_cap)
    cap_mesh.polygons.foreach_set("use_smooth", [True] * len(cap_mesh.polygons))
    hair_cap_obj = bpy.data.objects.new("HeroUpstairs_HairCap", cap_mesh)
    bpy.context.collection.objects.link(hair_cap_obj)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rng = np.random.default_rng(7711)

    def add_hair_card(
        root_dir_y: float,
        side_sign: float,
        azim_deg: float,
        length: float,
        width_root: float,
        width_tip: float,
        strip_idx: int,
        layer_lift: float,
        n_segs: int = 12,
        face_clear_x: float = 0.058,
        wave_amp: float = 0.0055,
        cup_depth: float = 0.003,
    ) -> None:
        """Create one silky-smooth rounded-crown curved 3-column ribbon hair card radiating cleanly
        from the off-center part line out around the temples/ears and draping over smock shoulders!"""
        # Root starts along the natural part line right up to the front female hairline (ZERO bare male hairline strip!)
        y_root = skull_c.y - 0.064 + root_dir_y * 0.144
        x_root = part_x + side_sign * (0.0005 + abs(root_dir_y - 0.35) * 0.0015)
        z_probe = crown_z + 0.03
        root_p, root_n = project_onto_scalp(mathutils.Vector((x_root, y_root, z_probe)), offset=layer_lift - 0.0015)

        az = math.radians(azim_deg)
        horiz_dir = mathutils.Vector((side_sign * math.cos(az), math.sin(az), 0.0)).normalized()

        pts: list[mathutils.Vector] = []
        normals_c: list[mathutils.Vector] = []
        wave_ph = rng.uniform(0.0, 2.0 * math.pi)
        wave_freq = rng.uniform(1.8, 3.0) * math.pi
        head_pad = 0.0040 + layer_lift
        body_pad = 0.0075 + layer_lift * 0.6

        # Phase A (first ~38% of length): wrap SILKY-SMOOTHLY along the curved scalp dome so crown is round, never boxy!
        cur = root_p.copy()
        step_len = length / n_segs
        for i in range(n_segs + 1):
            t = i / n_segs
            if i > 0:
                if t <= 0.38:
                    # Hug rounded scalp dome outward along azimuth direction before dropping past temples/ears!
                    arc_t = t / 0.38
                    dir_v = (horiz_dir * (1.0 - 0.55 * arc_t) + mathutils.Vector((0.0, 0.0, -0.20 - 0.65 * arc_t))).normalized()
                    probe = cur + dir_v * step_len
                    cur, _ = project_onto_scalp(probe, offset=head_pad)
                    # Enforce clean face-opening parting even on front hairline sweep!
                    if cur.y < eye_mid.y + 0.015 and cur.z < eye_mid.z + 0.048:
                        rel_x = (cur.x - eye_mid.x) * side_sign
                        if rel_x < face_clear_x * smoothstep(0.08, 0.38, t):
                            cur.x = eye_mid.x + side_sign * face_clear_x * smoothstep(0.08, 0.38, t)
                            cur, _ = project_onto_scalp(cur, offset=head_pad)
                else:
                    # Free-draping matted shoulder-length hair falling gracefully under gravity + soft wave!
                    drape_t = (t - 0.38) / 0.62
                    shoulder_flare = 0.16 * smoothstep(0.35, 0.90, drape_t) if cur.z < 1.48 else 0.0
                    # Gentle back-sweep near temples so strands frame jaw instead of falling forward into eyes!
                    back_sweep = 0.12 if azim_deg < -10.0 else 0.04
                    dir_v = (
                        horiz_dir * (0.14 + shoulder_flare)
                        + mathutils.Vector((0.0, back_sweep * (1.0 - drape_t), -1.0))
                    ).normalized()
                    cur = cur + dir_v * step_len
                    side_perp = mathutils.Vector((-dir_v.y, dir_v.x, 0.0))
                    if side_perp.length > 1e-4:
                        side_perp.normalize()
                        cur += side_perp * (math.sin(drape_t * wave_freq + wave_ph) * wave_amp * math.sin(drape_t * math.pi))
                    cur = push_outside_head_and_body(cur, head_pad=head_pad, body_pad=body_pad, side_sign=side_sign, face_clear_x=face_clear_x)

            out_n = (cur - mathutils.Vector((skull_c.x, skull_c.y, min(cur.z, skull_c.z)))).normalized()
            if i == 0:
                out_n = (out_n * 0.4 + root_n * 0.6).normalized()
            pts.append(cur.copy())
            normals_c.append(out_n)

        # Light 1-pass Laplacian smoothing along centerline so crown-to-drape transition is 100% continuous C1 curve!
        for _ in range(2):
            smoothed = [pts[0]]
            for i in range(1, n_segs):
                smoothed.append(pts[i] * 0.5 + (pts[i - 1] + pts[i + 1]) * 0.25)
            smoothed.append(pts[-1])
            pts = smoothed

        u0 = strip_idx * 0.25 + 0.005
        u1 = (strip_idx + 1) * 0.25 - 0.005
        um = 0.5 * (u0 + u1)

        rows: list[tuple[bmesh.types.BMVert, bmesh.types.BMVert, bmesh.types.BMVert]] = []
        for i in range(n_segs + 1):
            t = i / n_segs
            tang = (pts[min(i + 1, n_segs)] - pts[max(i - 1, 0)]).normalized()
            n_out = normals_c[i]
            bi = tang.cross(n_out)
            if bi.length < 1e-5:
                bi = mathutils.Vector((1.0, 0.0, 0.0))
            else:
                bi.normalize()
            w_half = 0.5 * (width_root * (1.0 - t) + width_tip * t)
            cup = cup_depth * math.sin(t * math.pi)
            p_l = pts[i] - bi * w_half - n_out * cup
            p_m = pts[i] + n_out * (cup * 0.35)
            p_r = pts[i] + bi * w_half - n_out * cup
            rows.append((bm.verts.new(p_l), bm.verts.new(p_m), bm.verts.new(p_r)))

        for i in range(n_segs):
            va = 1.0 - (i / n_segs)
            vb = 1.0 - ((i + 1) / n_segs)
            l0, m0, r0 = rows[i]
            l1, m1, r1 = rows[i + 1]
            for verts_q, u_a, u_b in (
                ((l0, m0, m1, l1), u0, um),
                ((m0, r0, r1, m1), um, u1),
            ):
                try:
                    f = bm.faces.new(verts_q)
                    f.smooth = True
                    f.loops[0][uv_layer].uv = (u_a, va)
                    f.loops[1][uv_layer].uv = (u_b, va)
                    f.loops[2][uv_layer].uv = (u_b, vb)
                    f.loops[3][uv_layer].uv = (u_a, vb)
                except ValueError:
                    pass

    # --- LAYER 0: Dense rounded crown & back base cards (Strip 0, ZERO scalp gap, face parted wide open!) ---
    for side in (-1.0, +1.0):
        for k in range(16):
            frac = k / 15.0  # 0 = temple hairline, 1 = back crown/occiput
            azim = -32.0 + frac * 120.0  # sweeps outward from temples all the way to back nape (NEVER in front of eyes!)
            length = 0.235 + 0.070 * math.sin(frac * math.pi) + rng.uniform(-0.025, 0.028)
            add_hair_card(
                root_dir_y=frac * 0.92,
                side_sign=side,
                azim_deg=azim,
                length=length,
                width_root=0.040,
                width_tip=0.048,
                strip_idx=0,
                layer_lift=0.0020,
                n_segs=12,
                face_clear_x=0.062,
                wave_amp=0.004,
                cup_depth=0.0025,
            )

    # Dense center-back nape cards (eliminates any back-of-head gap in 05_side_profile_back.png!)
    for k in range(8):
        side = -1.0 if k % 2 == 0 else +1.0
        azim = 74.0 + rng.uniform(0.0, 20.0)
        add_hair_card(
            root_dir_y=0.65 + (k / 8.0) * 0.35,
            side_sign=side,
            azim_deg=azim,
            length=0.255 + rng.uniform(-0.030, 0.035),
            width_root=0.044,
            width_tip=0.052,
            strip_idx=0 if k < 5 else 1,
            layer_lift=0.0035,
            n_segs=12,
            face_clear_x=0.065,
            wave_amp=0.005,
        )

    # --- LAYER 1: Mid-volume matted shoulder-length locks (Strip 1, staggered ragged lengths!) ---
    for side in (-1.0, +1.0):
        for k in range(22):
            frac = k / 21.0
            azim = -36.0 + frac * 124.0 + rng.uniform(-3.0, 3.0)
            length = 0.245 + 0.085 * math.sin(frac * math.pi) + rng.uniform(-0.035, 0.038)
            add_hair_card(
                root_dir_y=np.clip(frac * 0.94 + rng.uniform(-0.03, 0.03), 0.0, 1.0),
                side_sign=side,
                azim_deg=azim,
                length=length,
                width_root=0.032,
                width_tip=0.040,
                strip_idx=1,
                layer_lift=0.0055 + rng.uniform(0.0, 0.0025),
                n_segs=12,
                face_clear_x=0.060,
                wave_amp=0.007,
                cup_depth=0.0030,
            )

    # --- LAYER 2: Delicate wispy face-framing temple/cheek locks, hairline cover & straggly outer flyaways ---
    for side in (-1.0, +1.0):
        # Soft hairline-framing sweeping bangs right across top forehead hairline (hides underlying Ten24 hairline 100%!)
        for k in range(5):
            frac = k / 4.0
            azim = -48.0 + frac * 22.0
            add_hair_card(
                root_dir_y=0.00 + frac * 0.10,
                side_sign=side,
                azim_deg=azim,
                length=0.225 + frac * 0.045,
                width_root=0.028,
                width_tip=0.026,
                strip_idx=1 if k < 2 else 2,
                layer_lift=0.0045 + k * 0.0008,
                n_segs=12,
                face_clear_x=0.054 + frac * 0.006,
                wave_amp=0.006,
                cup_depth=0.0020,
            )
        # Soft wispy temple locks framing outer brows & cheekbones (NEVER blocking either eye!)
        for k in range(7):
            frac = k / 6.0
            azim = -42.0 + frac * 38.0 + rng.uniform(-2.0, 2.0)
            length = 0.215 + frac * 0.095 + rng.uniform(-0.025, 0.028)
            add_hair_card(
                root_dir_y=0.02 + frac * 0.26,
                side_sign=side,
                azim_deg=azim,
                length=length,
                width_root=0.020,
                width_tip=0.026,
                strip_idx=2,
                layer_lift=0.0070 + rng.uniform(0.0, 0.0025),
                n_segs=12,
                face_clear_x=0.056 + frac * 0.008,
                wave_amp=0.008,
                cup_depth=0.0020,
            )
        # Outer straggly damp shoulder/back silhouette wisps (Strip 3, natural ragged tips!)
        for k in range(10):
            frac = k / 9.0
            azim = -20.0 + frac * 108.0 + rng.uniform(-4.0, 4.0)
            length = 0.250 + 0.085 * math.sin(frac * math.pi) + rng.uniform(-0.035, 0.040)
            add_hair_card(
                root_dir_y=0.14 + frac * 0.80,
                side_sign=side,
                azim_deg=azim,
                length=length,
                width_root=0.024,
                width_tip=0.032,
                strip_idx=3,
                layer_lift=0.0085 + rng.uniform(0.0, 0.0025),
                n_segs=12,
                face_clear_x=0.062,
                wave_amp=0.009,
                cup_depth=0.0020,
            )

    hair_mesh = bpy.data.meshes.new("HeroUpstairs_HairMesh")
    bm.to_mesh(hair_mesh)
    bm.free()
    hair_mesh.materials.append(mat_hair)
    hair_mesh.polygons.foreach_set("use_smooth", [True] * len(hair_mesh.polygons))
    hair_obj = bpy.data.objects.new("HeroUpstairs_Hair", hair_mesh)
    bpy.context.collection.objects.link(hair_obj)
    tris = sum(len(p.vertices) - 2 for p in hair_mesh.polygons)
    cap_tris = sum(len(p.vertices) - 2 for p in cap_mesh.polygons)
    print(f"  [HairCards] Built opaque scalp cap ({cap_tris:,} tris) + alpha-MASK matted hair cards ({tris:,} tris) in {time.time()-t0:.1f}s", flush=True)
    return hair_obj, hair_cap_obj, mat_hair


# ---------------------------------------------------------------------------
# Step 5: All 16 Exact FACS Morph Targets on Clean Ten24 Facial Loops
# ---------------------------------------------------------------------------

def author_16_facs_shapekeys(
    head_obj: bpy.types.Object,
    teeth_obj: bpy.types.Object,
    eyes_obj: bpy.types.Object,
    hair_obj: bpy.types.Object,
    hair_cap_obj: bpy.types.Object,
    meta: dict[str, Any],
) -> None:
    """Author all 16 exact FACS shape keys across Head, Teeth, Eyes, HairCap, and Hair on clean Ten24 loops."""
    t0 = time.time()
    upper_lip_idx: set[int] = meta["upper_zone_indices"]
    lower_lip_idx: set[int] = meta["lower_zone_indices"]
    corner_idx: set[int] = meta["corner_indices"]
    oral_idx: set[int] = meta["oral_indices"]
    upper_oral_idx: set[int] = meta["upper_oral_indices"]
    lower_oral_idx: set[int] = meta["lower_oral_indices"]
    lower_teeth_idx: set[int] = meta["lower_teeth_indices"]
    corner_hw: float = float(meta["corner_half_w"])

    eye_l: mathutils.Vector = meta["eye_l"]
    eye_r: mathutils.Vector = meta["eye_r"]
    tmj: mathutils.Vector = meta["tmj_pivot"]
    lip_z: float = float(meta["lip_z"])
    sx, sy, sz = float(meta["sx"]), float(meta["sy"]), float(meta["sz"])
    cx_face = 0.5 * (eye_l.x + eye_r.x)
    cy_eye = 0.5 * (eye_l.y + eye_r.y)
    cz_eye = 0.5 * (eye_l.z + eye_r.z)

    for ob in (head_obj, teeth_obj, eyes_obj, hair_obj, hair_cap_obj):
        ob.shape_key_clear()
        ob.shape_key_add(name="Basis", from_mix=False)

    head_base = np.array([v.co for v in head_obj.data.vertices], dtype=np.float64)
    teeth_base = np.array([v.co for v in teeth_obj.data.vertices], dtype=np.float64)
    eyes_base = np.array([v.co for v in eyes_obj.data.vertices], dtype=np.float64)
    hair_base = np.array([v.co for v in hair_obj.data.vertices], dtype=np.float64)
    cap_base = np.array([v.co for v in hair_cap_obj.data.vertices], dtype=np.float64)

    twitch_pivot = mathutils.Vector((cx_face, tmj.y - 0.005, lip_z - 0.032))
    twitch_rot = (
        mathutils.Matrix.Rotation(math.radians(5.6), 3, "Y")
        @ mathutils.Matrix.Rotation(math.radians(3.4), 3, "Z")
        @ mathutils.Matrix.Rotation(math.radians(-2.2), 3, "X")
    )
    jaw_open_rot = mathutils.Matrix.Rotation(math.radians(17.5), 3, "X")
    jaw_open_teeth_rot = mathutils.Matrix.Rotation(math.radians(15.2), 3, "X")
    frown_jaw_rot = mathutils.Matrix.Rotation(math.radians(9.0), 3, "X")

    def make_head_deltas(name: str) -> np.ndarray:
        d = np.zeros_like(head_base)
        x = head_base[:, 0]
        y = head_base[:, 1]
        z = head_base[:, 2]
        xr = x - cx_face

        if name in ("blink_L", "blink_R"):
            ec = eye_l if name.endswith("_L") else eye_r
            m = (y < ec.y + 0.004) & (z > ec.z - 0.001) & (z < ec.z + 0.017 * sz) & (np.abs(x - ec.x) < 0.018 * sx)
            w = np.exp(-((x[m] - ec.x) / (0.0102 * sx)) ** 2) * np.exp(-((z[m] - (ec.z + 0.0042 * sz)) / (0.0062 * sz)) ** 2)
            d[m, 2] = -0.0076 * sz * w
            d[m, 1] = -0.0028 * sy * w
            ml = (y < ec.y + 0.004) & (z <= ec.z - 0.001) & (z > ec.z - 0.011 * sz) & (np.abs(x - ec.x) < 0.017 * sx)
            wl = np.exp(-((x[ml] - ec.x) / (0.0098 * sx)) ** 2) * np.exp(-((z[ml] - (ec.z - 0.0040 * sz)) / (0.0044 * sz)) ** 2)
            d[ml, 2] = +0.0016 * sz * wl
            d[ml, 1] = -0.0008 * sy * wl

        elif name in ("eyeWide_L", "eyeWide_R"):
            ec = eye_l if name.endswith("_L") else eye_r
            m = (y < ec.y + 0.004) & (z > ec.z + 0.0005) & (z < ec.z + 0.023 * sz) & (np.abs(x - ec.x) < 0.021 * sx)
            w = np.exp(-((x[m] - ec.x) / (0.0118 * sx)) ** 2) * np.exp(-((z[m] - (ec.z + 0.0058 * sz)) / (0.0078 * sz)) ** 2)
            d[m, 2] = +0.0048 * sz * w
            d[m, 1] = +0.0014 * sy * w

        elif name in ("browDown_L", "browDown_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            bx = cx_face + 0.027 * sx * sgn
            m = (y < cy_eye + 0.006) & (z > cz_eye + 0.001) & (z < cz_eye + 0.058 * sz) & (xr * sgn > -0.005) & (xr * sgn < 0.064 * sx)
            w = np.exp(-((x[m] - bx) / (0.021 * sx)) ** 2) * np.exp(-((z[m] - (cz_eye + 0.022 * sz)) / (0.015 * sz)) ** 2)
            d[m, 2] = -0.0072 * sz * w
            d[m, 0] = -sgn * 0.0036 * sx * w
            d[m, 1] = -0.0026 * sy * w

        elif name == "browInnerUp":
            m = (y < cy_eye + 0.006) & (z > cz_eye + 0.005) & (z < cz_eye + 0.062 * sz) & (np.abs(xr) < 0.034 * sx)
            w = np.exp(-(xr[m] / (0.017 * sx)) ** 2) * np.exp(-((z[m] - (cz_eye + 0.024 * sz)) / (0.015 * sz)) ** 2)
            d[m, 2] = +0.0074 * sz * w
            d[m, 1] = -0.0014 * sy * w

        elif name in ("noseSneer_L", "noseSneer_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            m = (y < cy_eye + 0.002) & (z > lip_z - 0.002) & (z < cz_eye + 0.002) & (xr * sgn > 0.002) & (xr * sgn < 0.045 * sx)
            for idx in np.where(m)[0]:
                if idx in lower_lip_idx:
                    continue
                wi = math.exp(-((xr[idx] - 0.018 * sx * sgn) / (0.014 * sx)) ** 2) * math.exp(-((z[idx] - (lip_z + 0.027 * sz)) / (0.017 * sz)) ** 2)
                d[idx, 2] = +0.0066 * sz * wi
                d[idx, 1] = -0.0022 * sy * wi
                d[idx, 0] = +sgn * 0.0018 * sx * wi

        elif name in ("cheekSquint_L", "cheekSquint_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            m = (y < cy_eye + 0.010) & (z > lip_z + 0.010 * sz) & (z < cz_eye + 0.002) & (xr * sgn > 0.011 * sx) & (xr * sgn < 0.066 * sx)
            w = np.exp(-((xr[m] - 0.036 * sx * sgn) / (0.019 * sx)) ** 2) * np.exp(-((z[m] - (cz_eye - 0.022 * sz)) / (0.015 * sz)) ** 2)
            d[m, 2] = +0.0052 * sz * w
            d[m, 1] = -0.0030 * sy * w
            d[m, 0] = +sgn * 0.0020 * sx * w

        elif name == "jawOpen":
            # Wide organic U/oval mandible + chin + lower lip + lower oral cavity rotation around female TMJ!
            hw = max(corner_hw - 0.0004, 0.018)
            for idx in np.where((z < lip_z + 0.008 * sz) & (y < tmj.y + 0.010))[0]:
                if idx in upper_lip_idx or idx in corner_idx or idx in upper_oral_idx:
                    continue
                px, py, pz = x[idx], y[idx], z[idx]
                u_m = min(1.0, abs(px - cx_face) / hw)
                oval_u = (1.0 - (u_m ** 2.6)) ** 0.72
                lip_band = float(smoothstep(lip_z - 0.017 * sz, lip_z - 0.002 * sz, pz))
                chin_wx = float(1.0 - smoothstep(0.034 * sx, 0.072 * sx, abs(px - cx_face)))
                wx = oval_u * lip_band + chin_wx * (1.0 - lip_band)
                wz = float(smoothstep(lip_z - 0.092 * sz, lip_z - 0.052 * sz, pz) * (1.0 - smoothstep(lip_z - 0.003 * sz, lip_z + 0.006 * sz, pz)))
                if idx in lower_lip_idx or idx in lower_oral_idx:
                    wz = 1.0
                    wx = oval_u
                wy = float(1.0 - smoothstep(tmj.y - 0.034, tmj.y + 0.010, py))
                w = wz * wx * wy
                if w > 1e-4:
                    rel = mathutils.Vector((px, py, pz)) - tmj
                    rot_p = tmj + (jaw_open_rot @ rel)
                    d[idx, 0] = (rot_p.x - px) * w
                    d[idx, 1] = (rot_p.y - py) * w
                    d[idx, 2] = (rot_p.z - pz) * w

        elif name == "mouthSnarl":
            hw = max(corner_hw - 0.0004, 0.018)
            for idx in np.where((z > lip_z - 0.028 * sz) & (z < lip_z + 0.050 * sz) & (y < cy_eye + 0.006) & (np.abs(xr) < 0.054 * sx))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                axr = abs(px - cx_face)
                sgn = 1.0 if (px - cx_face) >= 0 else -1.0
                u_m = min(1.0, axr / hw)
                oval_u = (1.0 - (u_m ** 2.4)) ** 0.72
                w_cf = math.exp(-((axr - hw) / (0.013 * sx)) ** 2) * math.exp(-((pz - lip_z) / (0.014 * sz)) ** 2)
                if idx in corner_idx:
                    d[idx, 0] = sgn * 0.0022 * sx
                    d[idx, 1] = +0.0011 * sy
                    continue
                if idx in upper_lip_idx or (pz >= lip_z - 0.0005 and idx not in lower_lip_idx and idx not in oral_idx):
                    wx = oval_u if axr < hw else 0.0
                    w_alae = math.exp(-((axr - 0.017 * sx) / (0.014 * sx)) ** 2) * math.exp(-((pz - (lip_z + 0.020 * sz)) / (0.015 * sz)) ** 2)
                    wz = math.exp(-((pz - (lip_z + 0.006 * sz)) / (0.014 * sz)) ** 2)
                    w = max(wx * wz, w_alae * 0.55)
                    if idx in upper_lip_idx:
                        w = max(w, 0.95 * oval_u)
                    d[idx, 2] = +0.0082 * sz * w
                    d[idx, 1] = -0.0036 * sy * w
                    d[idx, 0] = sgn * (0.0022 * w_alae + 0.0022 * w_cf) * sx
                elif idx in upper_oral_idx:
                    # Lift upper oral roof cleanly with upper lip so dark oral lining NEVER drops over upper teeth!
                    d[idx, 2] = +0.0095 * sz * oval_u
                    d[idx, 1] = +0.0030 * sy * oval_u
                elif idx in lower_lip_idx or (lip_z - 0.023 * sz < pz < lip_z - 0.0005 and idx not in oral_idx):
                    wz = math.exp(-((pz - (lip_z - 0.010 * sz)) / (0.012 * sz)) ** 2)
                    w = oval_u * wz
                    d[idx, 2] = -0.0028 * sz * w
                    d[idx, 1] = -0.0018 * sy * w
                    d[idx, 0] = sgn * 0.0020 * w_cf * sx

        elif name == "mouthOpenFrown":
            for idx in np.where((z < lip_z + 0.020 * sz) & (y < tmj.y + 0.002))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                axr = abs(px - cx_face)
                if 0.009 * sx < axr < 0.045 * sx and lip_z - 0.020 * sz < pz < lip_z + 0.018 * sz and py < cy_eye - 0.008:
                    wc = math.exp(-((axr - 0.022 * sx) / (0.011 * sx)) ** 2) * math.exp(-((pz - lip_z) / (0.013 * sz)) ** 2)
                    d[idx, 2] -= 0.0082 * sz * wc
                    d[idx, 1] += 0.0018 * sy * wc
                if idx not in upper_lip_idx and pz < lip_z + 0.008 * sz:
                    wz = float(smoothstep(lip_z - 0.070 * sz, lip_z - 0.030 * sz, pz) * (1.0 - smoothstep(lip_z - 0.004 * sz, lip_z + 0.008 * sz, pz)))
                    if idx in lower_lip_idx:
                        wz = 0.95
                    w = wz * float(1.0 - smoothstep(0.028 * sx, 0.064 * sx, axr)) * float(1.0 - smoothstep(tmj.y - 0.042, tmj.y + 0.002, py))
                    if w > 1e-4:
                        rel = mathutils.Vector((px, py, pz)) - tmj
                        rot_p = tmj + (frown_jaw_rot @ rel)
                        d[idx, 0] += (rot_p.x - px) * w
                        d[idx, 1] += (rot_p.y - py) * w
                        d[idx, 2] += (rot_p.z - pz) * w

        elif name == "painWince":
            for idx in np.where((y < cy_eye + 0.012) & (z > lip_z - 0.028 * sz) & (z < cz_eye + 0.060 * sz))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                axr = abs(px - cx_face)
                sgn = 1.0 if (px - cx_face) >= 0 else -1.0
                asym = 1.18 if sgn > 0 else 0.84
                if pz > cz_eye + 0.002:
                    wb = math.exp(-((axr - 0.024 * sx) / (0.022 * sx)) ** 2) * math.exp(-((pz - (cz_eye + 0.018 * sz)) / (0.017 * sz)) ** 2)
                    d[idx, 2] -= 0.0060 * sz * wb * asym
                    d[idx, 0] -= sgn * 0.0026 * sx * wb
                if lip_z - 0.018 * sz < pz < cz_eye - 0.006 * sz:
                    wm = math.exp(-((axr - 0.030 * sx) / (0.021 * sx)) ** 2) * math.exp(-((pz - (lip_z + 0.017 * sz)) / (0.026 * sz)) ** 2)
                    d[idx, 0] += sgn * 0.0048 * sx * wm * asym
                    d[idx, 1] += 0.0030 * sy * wm * asym
                    d[idx, 2] += 0.0032 * sz * wm * asym

        elif name == "headTwitchOffset":
            for idx in np.where(z > lip_z - 0.075 * sz)[0]:
                w = float(smoothstep(lip_z - 0.072 * sz, lip_z - 0.008 * sz, z[idx]))
                if w > 1e-4:
                    rel = mathutils.Vector((x[idx], y[idx], z[idx])) - twitch_pivot
                    rot_p = twitch_pivot + (twitch_rot @ rel)
                    d[idx, 0] = (rot_p.x - x[idx]) * w
                    d[idx, 1] = (rot_p.y - y[idx]) * w
                    d[idx, 2] = (rot_p.z - z[idx]) * w

        return d

    for fname in FACS_NAMES:
        sk_h = head_obj.shape_key_add(name=fname, from_mix=False)
        deltas = make_head_deltas(fname)
        sk_h.data.foreach_set("co", (head_base + deltas).astype(np.float32).ravel())

        sk_t = teeth_obj.shape_key_add(name=fname, from_mix=False)
        t_new = teeth_base.copy()
        if fname == "jawOpen":
            for idx in lower_teeth_idx:
                t_new[idx] = np.array(tmj + (jaw_open_teeth_rot @ (mathutils.Vector(teeth_base[idx]) - tmj)))
        elif fname == "mouthOpenFrown":
            for idx in lower_teeth_idx:
                t_new[idx] = np.array(tmj + (frown_jaw_rot @ (mathutils.Vector(teeth_base[idx]) - tmj)))
        elif fname == "headTwitchOffset":
            for idx in range(len(teeth_base)):
                t_new[idx] = np.array(twitch_pivot + (twitch_rot @ (mathutils.Vector(teeth_base[idx]) - twitch_pivot)))
        sk_t.data.foreach_set("co", t_new.astype(np.float32).ravel())

        sk_e = eyes_obj.shape_key_add(name=fname, from_mix=False)
        e_new = eyes_base.copy()
        if fname == "headTwitchOffset":
            for idx in range(len(eyes_base)):
                e_new[idx] = np.array(twitch_pivot + (twitch_rot @ (mathutils.Vector(eyes_base[idx]) - twitch_pivot)))
        sk_e.data.foreach_set("co", e_new.astype(np.float32).ravel())

        sk_hr = hair_obj.shape_key_add(name=fname, from_mix=False)
        hr_new = hair_base.copy()
        if fname == "headTwitchOffset":
            for idx in range(len(hair_base)):
                w = float(smoothstep(1.38, 1.50, hair_base[idx, 2]))
                if w > 1e-4:
                    rot_p = twitch_pivot + (twitch_rot @ (mathutils.Vector(hair_base[idx]) - twitch_pivot))
                    hr_new[idx] = hair_base[idx] + (np.array(rot_p) - hair_base[idx]) * w
        sk_hr.data.foreach_set("co", hr_new.astype(np.float32).ravel())

        sk_hc = hair_cap_obj.shape_key_add(name=fname, from_mix=False)
        hc_new = cap_base.copy()
        if fname == "headTwitchOffset":
            for idx in range(len(cap_base)):
                rot_p = twitch_pivot + (twitch_rot @ (mathutils.Vector(cap_base[idx]) - twitch_pivot))
                hc_new[idx] = np.array(rot_p)
        sk_hc.data.foreach_set("co", hc_new.astype(np.float32).ravel())

    print(f"  [FACS] Authored all {len(FACS_NAMES)} exact FACS morphs across Head, Teeth, Eyes & Hair in {time.time()-t0:.1f}s", flush=True)


# ---------------------------------------------------------------------------
# Step 6: 31-Bone cmu_mb Rig + Smooth Anatomical Skinning + 10 Mocap Clips
# ---------------------------------------------------------------------------

def build_cmu_mb_armature(collar_center: mathutils.Vector, head_meta: dict[str, Any]) -> tuple[bpy.types.Object, dict[str, mathutils.Quaternion]]:
    """Create the exact 31-bone cmu_mb humanoid skeleton fitted cleanly to the 1.68m hybrid body + head."""
    arm_data = bpy.data.armatures.new("HeroUpstairs_RigData")
    arm_obj = bpy.data.objects.new("HeroUpstairs_Rig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    set_active(arm_obj)
    bpy.ops.object.mode_set(mode="EDIT")

    nx = collar_center.x
    ny = collar_center.y
    eye_mid = (head_meta["eye_l"] + head_meta["eye_r"]) * 0.5
    hx = eye_mid.x
    hy = ny - 0.008

    # Exact 31 cmu_mb bones (matching src/solo-hero-actor.js & mocap_retarget.py 100%)
    specs: list[tuple[str, str | None, tuple[float, float, float], tuple[float, float, float], bool]] = [
        ("Hips", None, (0.000, 0.005, 0.895), (0.000, 0.005, 0.990), False),
        ("LHipJoint", "Hips", (0.000, 0.005, 0.895), (0.092, 0.006, 0.840), False),
        ("LeftUpLeg", "LHipJoint", (0.092, 0.006, 0.840), (0.096, -0.012, 0.460), True),
        ("LeftLeg", "LeftUpLeg", (0.096, -0.012, 0.460), (0.104, 0.015, 0.092), True),
        ("LeftFoot", "LeftLeg", (0.104, 0.015, 0.092), (0.112, -0.098, 0.028), True),
        ("LeftToeBase", "LeftFoot", (0.112, -0.098, 0.028), (0.115, -0.158, 0.018), True),
        ("RHipJoint", "Hips", (0.000, 0.005, 0.895), (-0.092, 0.006, 0.840), False),
        ("RightUpLeg", "RHipJoint", (-0.092, 0.006, 0.840), (-0.096, -0.012, 0.460), True),
        ("RightLeg", "RightUpLeg", (-0.096, -0.012, 0.460), (-0.104, 0.015, 0.092), True),
        ("RightFoot", "RightLeg", (-0.104, 0.015, 0.092), (-0.112, -0.098, 0.028), True),
        ("RightToeBase", "RightFoot", (-0.112, -0.098, 0.028), (-0.115, -0.158, 0.018), True),
        ("LowerBack", "Hips", (0.000, 0.005, 0.895), (0.000, 0.012, 1.045), False),
        ("Spine", "LowerBack", (0.000, 0.012, 1.045), (0.000, 0.016, 1.215), True),
        ("Spine1", "Spine", (0.000, 0.016, 1.215), (nx, ny + 0.006, 1.385), True),
        ("Neck", "Spine1", (nx, ny + 0.006, 1.385), (nx, ny, 1.448), True),
        ("Neck1", "Neck", (nx, ny, 1.448), (hx, hy, 1.500), True),
        ("Head", "Neck1", (hx, hy, 1.500), (hx, hy - 0.010, 1.678), True),
        # Left arm (+X) aligned cleanly to TRELLIS.2 strict A-pose
        ("LeftShoulder", "Spine1", (0.024, 0.012, 1.345), (0.165, 0.022, 1.325), False),
        ("LeftArm", "LeftShoulder", (0.165, 0.022, 1.325), (0.345, 0.020, 1.155), True),
        ("LeftForeArm", "LeftArm", (0.345, 0.020, 1.155), (0.505, -0.008, 0.990), True),
        ("LeftHand", "LeftForeArm", (0.505, -0.008, 0.990), (0.562, -0.022, 0.935), True),
        ("LeftFingerBase", "LeftHand", (0.562, -0.022, 0.935), (0.592, -0.026, 0.905), True),
        ("LeftHandFinger1", "LeftFingerBase", (0.592, -0.026, 0.905), (0.618, -0.028, 0.880), True),
        ("LThumb", "LeftHand", (0.532, -0.032, 0.968), (0.556, -0.068, 0.950), False),
        # Right arm (-X) aligned cleanly to TRELLIS.2 strict A-pose
        ("RightShoulder", "Spine1", (-0.024, 0.012, 1.345), (-0.165, 0.022, 1.325), False),
        ("RightArm", "RightShoulder", (-0.165, 0.022, 1.325), (-0.345, 0.020, 1.155), True),
        ("RightForeArm", "RightArm", (-0.345, 0.020, 1.155), (-0.505, -0.008, 0.990), True),
        ("RightHand", "RightForeArm", (-0.505, -0.008, 0.990), (-0.562, -0.022, 0.935), True),
        ("RightFingerBase", "RightHand", (-0.562, -0.022, 0.935), (-0.592, -0.026, 0.905), True),
        ("RightHandFinger1", "RightFingerBase", (-0.592, -0.026, 0.905), (-0.618, -0.028, 0.880), True),
        ("RThumb", "RightHand", (-0.532, -0.032, 0.968), (-0.556, -0.068, 0.950), False),
    ]

    eb_map: dict[str, bpy.types.EditBone] = {}
    for name, parent_name, head, tail, connected in specs:
        eb = arm_data.edit_bones.new(name)
        eb.head = mathutils.Vector(head)
        eb.tail = mathutils.Vector(tail)
        if parent_name is not None:
            eb.parent = eb_map[parent_name]
            eb.use_connect = connected
        eb_map[name] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Calibrate exact A-to-T pose world rotations for mocap_retarget
    set_active(arm_obj)
    bpy.ops.object.mode_set(mode="POSE")
    mocap_retarget._reset_pose(arm_obj)
    bpy.context.view_layer.update()

    def aim_bone_world(bname: str, target_dir: mathutils.Vector) -> None:
        pb = arm_obj.pose.bones.get(bname)
        if pb is None:
            return
        cur_dir = ((arm_obj.matrix_world @ pb.tail) - (arm_obj.matrix_world @ pb.head)).normalized()
        tgt = target_dir.normalized()
        dq = cur_dir.rotation_difference(tgt)
        q_cur = (arm_obj.matrix_world.to_3x3() @ pb.matrix.to_3x3()).to_quaternion()
        q_new = dq @ q_cur
        parent_w = (arm_obj.matrix_world.to_3x3() @ pb.parent.matrix.to_3x3()).to_quaternion() if pb.parent else arm_obj.matrix_world.to_3x3().to_quaternion()
        rest_local = pb.bone.matrix_local.to_quaternion()
        if pb.parent:
            rest_local = pb.parent.bone.matrix_local.to_quaternion().inverted() @ rest_local
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (parent_w @ rest_local).inverted() @ q_new
        bpy.context.view_layer.update()

    aim_bone_world("LeftArm", mathutils.Vector((+1.0, 0.0, 0.0)))
    aim_bone_world("LeftForeArm", mathutils.Vector((+1.0, 0.0, 0.0)))
    aim_bone_world("LeftHand", mathutils.Vector((+1.0, 0.0, 0.0)))
    aim_bone_world("RightArm", mathutils.Vector((-1.0, 0.0, 0.0)))
    aim_bone_world("RightForeArm", mathutils.Vector((-1.0, 0.0, 0.0)))
    aim_bone_world("RightHand", mathutils.Vector((-1.0, 0.0, 0.0)))

    dst_tpose_rots = {
        pb.name: (arm_obj.matrix_world.to_3x3() @ pb.matrix.to_3x3()).to_quaternion()
        for pb in arm_obj.pose.bones
    }
    mocap_retarget._reset_pose(arm_obj)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()
    print("  [Rig] Built 31-bone cmu_mb armature & calibrated A-to-T world rotations.", flush=True)
    return arm_obj, dst_tpose_rots


def skin_hybrid_character(
    arm_obj: bpy.types.Object,
    body: bpy.types.Object,
    head: bpy.types.Object,
    eyes: bpy.types.Object,
    teeth: bpy.types.Object,
    hair: bpy.types.Object,
    hair_cap: bpy.types.Object,
) -> None:
    """Bind all 6 hybrid character meshes cleanly to HeroUpstairs_Rig with seamless collar neck blending."""
    t0 = time.time()
    bones_info: dict[str, tuple[mathutils.Vector, mathutils.Vector]] = {
        b.name: (b.head_local.copy(), b.tail_local.copy()) for b in arm_obj.data.bones
    }

    LEFT_ARM = ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftFingerBase", "LeftHandFinger1", "LThumb"]
    RIGHT_ARM = ["RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightFingerBase", "RightHandFinger1", "RThumb"]
    TORSO = ["Hips", "LowerBack", "Spine", "Spine1"]
    HEAD_CHAIN = ["Spine1", "Neck", "Neck1", "Head"]
    LEFT_LEG = ["LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase"]
    RIGHT_LEG = ["RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]

    def seg_dist(p: mathutils.Vector, bname: str) -> float:
        h, t = bones_info[bname]
        ab = t - h
        u = max(0.0, min(1.0, (p - h).dot(ab) / max(1e-8, ab.length_squared)))
        return (p - (h + ab * u)).length

    def add_soft(vgroups: dict[str, bpy.types.VertexGroup], vi: int, p: mathutils.Vector, cands: list[str], sigma: float) -> None:
        dists = [(b, seg_dist(p, b)) for b in cands]
        dmin = min(d for _, d in dists)
        raw = sorted(((b, math.exp(-((d - dmin) / sigma) ** 2)) for b, d in dists), key=lambda kv: kv[1], reverse=True)[:4]
        tot = sum(w for _, w in raw)
        for b, w in raw:
            if w / tot > 0.01:
                vgroups[b].add([vi], w / tot, "REPLACE")

    # 1. Neck-down TRELLIS.2 Body (strict anatomical domain isolation -> zero armpit webbing!)
    body.parent = arm_obj
    mod_b = body.modifiers.new("Armature", "ARMATURE")
    mod_b.object = arm_obj
    body.vertex_groups.clear()
    vg_b = {b.name: body.vertex_groups.new(name=b.name) for b in arm_obj.data.bones}

    for v in body.data.vertices:
        p = v.co
        ax = abs(p.x)
        if p.z >= 1.365 and ax < 0.115:
            # Collar opening matches neck chain seamlessly!
            add_soft(vg_b, v.index, p, ["Spine1", "Neck", "LeftShoulder", "RightShoulder"], sigma=0.055)
        elif ax >= 0.210 and p.z >= 0.780:
            arms = LEFT_ARM if p.x > 0 else RIGHT_ARM
            if ax < 0.255 and p.z > 1.18:
                add_soft(vg_b, v.index, p, arms[:2] + ["Spine1"], sigma=0.060)
            else:
                add_soft(vg_b, v.index, p, arms, sigma=0.045)
        elif p.z >= 1.18 and ax >= 0.165:
            arms = ["LeftShoulder", "LeftArm", "Spine1"] if p.x > 0 else ["RightShoulder", "RightArm", "Spine1"]
            add_soft(vg_b, v.index, p, arms, sigma=0.055)
        elif p.z >= 0.855:
            extra = ["LeftShoulder"] if (p.x > 0.06 and p.z > 1.24) else (["RightShoulder"] if (p.x < -0.06 and p.z > 1.24) else [])
            add_soft(vg_b, v.index, p, TORSO + extra, sigma=0.075)
        elif p.z >= 0.560:
            legs = ["Hips", "LowerBack", "LeftUpLeg", "LeftLeg"] if p.x >= 0 else ["Hips", "LowerBack", "RightUpLeg", "RightLeg"]
            add_soft(vg_b, v.index, p, legs, sigma=0.085)
        else:
            legs = LEFT_LEG if p.x >= 0 else RIGHT_LEG
            add_soft(vg_b, v.index, p, legs, sigma=0.055)

    set_active(body)
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.45, repeat=3, expand=0.0)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # 2. Grafted Ten24 Head & Neck (100% rigid Head above jaw/chin -> clean FACS; smooth Neck/Spine1 at collar base!)
    head.parent = arm_obj
    mod_hd = head.modifiers.new("Armature", "ARMATURE")
    mod_hd.object = arm_obj
    head.vertex_groups.clear()
    vg_hd = {b: head.vertex_groups.new(name=b) for b in HEAD_CHAIN}

    for v in head.data.vertices:
        z = v.co.z
        if z >= 1.488:
            vg_hd["Head"].add([v.index], 1.0, "REPLACE")
        elif z >= 1.445:
            t = float(smoothstep(1.445, 1.488, z))
            vg_hd["Head"].add([v.index], 0.35 + 0.65 * t, "REPLACE")
            vg_hd["Neck1"].add([v.index], 0.65 * (1.0 - t), "REPLACE")
        elif z >= 1.402:
            t = float(smoothstep(1.402, 1.445, z))
            vg_hd["Head"].add([v.index], 0.35 * t, "REPLACE")
            vg_hd["Neck1"].add([v.index], 0.50 * t + 0.25 * (1.0 - t), "REPLACE")
            vg_hd["Neck"].add([v.index], 0.15 * t + 0.55 * (1.0 - t), "REPLACE")
            vg_hd["Spine1"].add([v.index], 0.20 * (1.0 - t), "REPLACE")
        else:
            t = float(smoothstep(1.365, 1.402, z))
            vg_hd["Neck1"].add([v.index], 0.25 * t, "REPLACE")
            vg_hd["Neck"].add([v.index], 0.55 * t + 0.30 * (1.0 - t), "REPLACE")
            vg_hd["Spine1"].add([v.index], 0.20 * t + 0.70 * (1.0 - t), "REPLACE")

    set_active(head)
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # 3. Eyes, Teeth & Opaque HairCap: 100% rigid Head bone
    for sub in (eyes, teeth, hair_cap):
        sub.parent = arm_obj
        mod = sub.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
        sub.vertex_groups.clear()
        vg = sub.vertex_groups.new(name="Head")
        vg.add(list(range(len(sub.data.vertices))), 1.0, "REPLACE")

    # 4. Layered Hair Cards: 100% Head on crown/face-framing locks, smoothly blending to Neck1/Spine1/Shoulders on shoulder tips!
    hair.parent = arm_obj
    mod_hr = hair.modifiers.new("Armature", "ARMATURE")
    mod_hr.object = arm_obj
    hair.vertex_groups.clear()
    vh = hair.vertex_groups.new(name="Head")
    vn = hair.vertex_groups.new(name="Neck1")
    vs = hair.vertex_groups.new(name="Spine1")
    vls = hair.vertex_groups.new(name="LeftShoulder")
    vrs = hair.vertex_groups.new(name="RightShoulder")
    for v in hair.data.vertices:
        z = v.co.z
        x = v.co.x
        if z >= 1.475:
            vh.add([v.index], 1.0, "REPLACE")
        elif z >= 1.405:
            t = (z - 1.405) / 0.070
            vh.add([v.index], 0.48 + 0.52 * t, "REPLACE")
            vn.add([v.index], 0.52 * (1.0 - t), "REPLACE")
        else:
            t = max(0.0, (z - 1.320) / 0.085)
            w_h = 0.22 + 0.26 * t
            w_n = 0.40
            w_rem = 1.0 - w_h - w_n
            vh.add([v.index], w_h, "REPLACE")
            vn.add([v.index], w_n, "REPLACE")
            if abs(x) > 0.085:
                (vls if x > 0 else vrs).add([v.index], w_rem * 0.55, "REPLACE")
                vs.add([v.index], w_rem * 0.45, "REPLACE")
            else:
                vs.add([v.index], w_rem, "REPLACE")

    print(f"  [Skin] Bound & weighted all 5 hybrid character meshes in {time.time()-t0:.1f}s", flush=True)


def retarget_all_10_mocap_clips(
    arm_obj: bpy.types.Object,
    dst_tpose_rots: dict[str, mathutils.Quaternion],
    hero_meshes: list[bpy.types.Object],
) -> list[dict[str, Any]]:
    """Retarget all 10 optical CMU BVH + Quaternius CC0 clips onto HeroUpstairs_Rig."""
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1.0

    dst_local_rest = mocap_retarget._compute_bone_local_rest_rots(arm_obj)
    dst_hips_rest_z = (arm_obj.matrix_world @ arm_obj.data.bones["Hips"].head_local).z
    print(f"  [Mocap] Retargeting 10 optical mocap clips (dst_hips_rest_z={dst_hips_rest_z:.3f}m)...", flush=True)

    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    for tr in list(arm_obj.animation_data.nla_tracks):
        arm_obj.animation_data.nla_tracks.remove(tr)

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

    for o in q_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in q_acts:
        if a.users == 0:
            bpy.data.actions.remove(a)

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
# Step 7: Export GLB & Render All 5 Harsh-Flashlight Cycles Metal GPU QA Shots
# ---------------------------------------------------------------------------

def export_hero_glb(arm_obj: bpy.types.Object, hero_meshes: list[bpy.types.Object]) -> float:
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in hero_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    mocap_retarget._reset_pose(arm_obj)
    for m in hero_meshes:
        if m.data.shape_keys:
            for kb in m.data.shape_keys.key_blocks:
                kb.value = 0.0
    bpy.context.view_layer.update()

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
        kwargs.pop("export_image_quality", None)
        kwargs.pop("export_nla_strips_merged_animation_name", None)
        bpy.ops.export_scene.gltf(**kwargs)

    sz_mb = OUT_GLB.stat().st_size / (1024 * 1024)
    print(f"[Export] Wrote {OUT_GLB} ({sz_mb:.2f} MB)", flush=True)
    return sz_mb


def render_5_harsh_flashlight_qa(
    arm_obj: bpy.types.Object,
    facs_meshes: list[bpy.types.Object],
    head_meta: dict[str, Any],
) -> list[str]:
    """Render all 5 mandatory harsh 5600K directional flashlight Cycles Metal GPU QA shots."""
    scene = bpy.context.scene
    setup_cycles_metal(scene, samples=64)
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024

    world = bpy.data.worlds.new("HospitalQAWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.042, 0.052, 0.065, 1.0)
        bg.inputs[1].default_value = 0.50

    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "_QAFloor"
    fmat = bpy.data.materials.new("_QAFloorMat")
    fmat.use_nodes = True
    fbsdf = _find_principled(fmat)
    fbsdf.inputs["Base Color"].default_value = (0.06, 0.065, 0.07, 1.0)
    fbsdf.inputs["Roughness"].default_value = 0.72
    floor.data.materials.append(fmat)

    flash_data = bpy.data.lights.new("_QAFlashlight", "SPOT")
    flash_data.color = (0.94, 0.97, 1.0)
    flash_data.spot_size = math.radians(48.0)
    flash_data.spot_blend = 0.45
    flash_data.shadow_soft_size = 0.04
    flash_obj = bpy.data.objects.new("_QAFlashlight", flash_data)
    bpy.context.collection.objects.link(flash_obj)

    fill_data = bpy.data.lights.new("_QAHospitalFill", "AREA")
    fill_data.color = (0.55, 0.70, 0.85)
    fill_data.energy = 16.0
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
        for m in facs_meshes:
            if m.data.shape_keys:
                for kb in m.data.shape_keys.key_blocks:
                    if kb.name != "Basis":
                        kb.value = values.get(kb.name, 0.0)

    def render_shot(filename: str, cam_loc, target, lens: float, flash_energy: float, flash_offset=(0.10, 0.0, -0.05)) -> str:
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

    eye_mid = (head_meta["eye_l"] + head_meta["eye_r"]) * 0.5
    face_t = (eye_mid.x, eye_mid.y, eye_mid.z - 0.032)
    out_paths: list[str] = []

    # Shot 1: 0.8m harsh-flashlight face close-up (neutral)
    mocap_retarget._reset_pose(arm_obj)
    set_facs({})
    bpy.context.view_layer.update()
    out_paths.append(render_shot(
        "01_closeup_face_neutral.png",
        (face_t[0] + 0.08, face_t[1] - 0.78, face_t[2] + 0.015),
        face_t,
        lens=76,
        flash_energy=34.0,
    ))

    # Shot 2: 0.8m harsh-flashlight face close-up (full snarl + jawOpen FACS!)
    set_facs({
        "jawOpen": 0.90,
        "mouthSnarl": 0.90,
        "browDown_L": 0.90,
        "browDown_R": 0.90,
        "noseSneer_L": 0.75,
        "noseSneer_R": 0.75,
        "eyeWide_L": 0.45,
        "eyeWide_R": 0.45,
    })
    bpy.context.view_layer.update()
    out_paths.append(render_shot(
        "02_closeup_face_snarl_facs.png",
        (face_t[0] + 0.05, face_t[1] - 0.78, face_t[2] + 0.005),
        (face_t[0], face_t[1], face_t[2] - 0.008),
        lens=76,
        flash_energy=34.0,
    ))

    # Shot 3: 2.5m three-quarter full-body standing bodycam view
    set_facs({"browDown_L": 0.35, "browDown_R": 0.35, "jawOpen": 0.18})
    bpy.context.view_layer.update()
    out_paths.append(render_shot(
        "03_fullbody_threequarter.png",
        (1.25, -2.25, 1.12),
        (0.0, 0.0, 0.86),
        lens=44,
        flash_energy=255.0,
    ))

    # Shot 4: Mid-stride lunge_reach optical mocap pose
    lunge_act = bpy.data.actions.get("lunge_reach")
    if lunge_act is not None:
        arm_obj.animation_data.action = lunge_act
        mid_f = int(lunge_act.frame_range[0] + (lunge_act.frame_range[1] - lunge_act.frame_range[0]) * 0.48)
        scene.frame_set(mid_f)
    set_facs({"jawOpen": 0.78, "mouthSnarl": 0.82, "browDown_L": 0.85, "browDown_R": 0.85, "noseSneer_L": 0.65, "noseSneer_R": 0.65})
    bpy.context.view_layer.update()
    hips_w = arm_obj.matrix_world @ arm_obj.pose.bones["Hips"].head
    out_paths.append(render_shot(
        "04_pose_stalk_lunge.png",
        (hips_w.x + 1.35, hips_w.y - 2.15, 1.18),
        (hips_w.x, hips_w.y, max(0.72, hips_w.z)),
        lens=44,
        flash_energy=255.0,
    ))

    # Shot 5: 1.5m side/back profile verifying hair drape, collar seam & repaired back smock!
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
# Main Entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    t_start = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # 1. Generate beard-free 2K female Ten24 head PBR maps & 1K 4-strip matted hair-card PBR maps
    head_maps = generate_female_head_pbr_maps(HEAD_TEX_RES)
    hair_maps = generate_haircard_pbr_maps(HAIR_TEX_RES)

    # 2. Import TRELLIS.2-4B watertight body, amputate raw AI head at smock collar, retopo & bake repaired body maps
    high_poly, collar_center = import_and_normalize_trellis2(RAW_AI_GLB)
    body = build_retopo_neckdown_body(high_poly, collar_center)
    baked_body = unwrap_and_bake_body(high_poly, body)
    bpy.data.objects.remove(high_poly, do_unlink=True)
    body_maps = synthesize_body_pbr_maps(baked_body)
    assign_body_materials(body, body_maps)

    # 3. Graft & feminize Ten24 SubD-2 head+neck, cut clean eyelids + 20-edge lip seam, build wet eyes & teeth
    head_mats = build_female_head_materials(head_maps)
    head, eyes, teeth, head_meta = build_grafted_female_ten24_head(head_mats, collar_center)

    # 4. Build opaque sculpted under-hair cap + 3-layer alpha-MASK matted shoulder-length hair cards
    hair, hair_cap, _ = build_layered_hair_cards(head, body, hair_maps, head_meta)
    hero_meshes = [body, head, eyes, teeth, hair, hair_cap]

    # 5. Author all 16 exact FACS morph targets on clean Ten24 facial loops (synced across head/teeth/eyes/hair/cap)
    author_16_facs_shapekeys(head, teeth, eyes, hair, hair_cap, head_meta)

    # 6. Build 31-bone cmu_mb rig, skin all 6 hybrid meshes & retarget all 10 CMU/Quaternius mocap clips
    arm_obj, dst_tpose_rots = build_cmu_mb_armature(collar_center, head_meta)
    skin_hybrid_character(arm_obj, body, head, eyes, teeth, hair, hair_cap)
    clip_reports = retarget_all_10_mocap_clips(arm_obj, dst_tpose_rots, hero_meshes)

    # 7. Export final WebP PBR GLB
    sz_mb = export_hero_glb(arm_obj, hero_meshes)

    # 8. Render all 5 harsh-flashlight Cycles Metal GPU QA PNGs
    qa_paths = render_5_harsh_flashlight_qa(arm_obj, [head, teeth, eyes, hair, hair_cap], head_meta)

    # 9. Save build report
    total_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in hero_meshes)
    per_mesh_tris = {m.name: sum(len(p.vertices) - 2 for p in m.data.polygons) for m in hero_meshes}
    mats_used = sorted({m.name for obj in hero_meshes for m in obj.data.materials if m is not None})
    report = {
        "pipeline": "Path-C Hybrid: TRELLIS.2-4B (MIT) neck-down body + Ten24 SubD-2 feminized photogrammetry head + alpha hair cards",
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
    print(f"\n[DONE] Hero #2 Path-C Hybrid built in {report['elapsed_s']}s | tris={total_tris:,} | size={sz_mb:.2f} MB | mats={mats_used}", flush=True)


if __name__ == "__main__":
    main()
