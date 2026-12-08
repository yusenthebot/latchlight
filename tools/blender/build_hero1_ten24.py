"""Reproducible headless Blender 5.2 LTS builder for Milestone M2 Hero #1.

Builds the photorealistic downstairs infected custodian (`assets/infected/hero_downstairs.glb`)
strictly from Ten24's Official Sample Scan studio photogrammetry (commercial + personal allowed
with credit, ZERO MakeHuman / ZERO MPFB2), paired with:
  - Ten24 SubD Level 2 clean quad A-pose topology (~46k tris with lower-body decimation only)
  - Ten24 8K -> 4K photographic albedo + SubD-6-to-SubD-2 4K tangent-space normal map
  - Non-destructive 4K horror PBR compositing (cadaveric lividity, periorbital bruising,
    broken capillaries, dried/fresh arterial blood, biological sweat roughness, grime/oil)
  - Separate 3D glossy wet corneal eyeballs (`Hero_Eye_Cornea`)
  - Physically opened recessed oral cavity with upper/lower stained teeth & gums (`Hero_Teeth`)
  - All 16 exact FACS vertex-level morph targets for Track 2 live FACS driver
  - Custom-fitted 31-bone `cmu_mb` humanoid skeleton with heat + polished skin weights
  - All 10 optical CMU Graphics Lab + Quaternius CC0 mocap clips retargeted cleanly
  - 5 harsh-flashlight (5600K) Cycles Metal GPU QA renders

Run strictly headless:
  /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_hero1_ten24.py
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
from collections import deque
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

# Paths
TEN24_DIR = Path("/tmp/latchlight-m2/ten24")
TEN24_OBJ = TEN24_DIR / "extracted/OBJ Package/OBJ/Export SubD/Ten24_Sample_OBJ_SubD_Level2.OBJ"
TEN24_COLOR_8K = TEN24_DIR / "extracted/OBJ Package/Colour Maps/JPG/Colour_8k.jpg"
TEN24_NORMAL_PSD = TEN24_DIR / "extracted/OBJ Package/Normal Maps/Level_02_Normal.PSD"
TEN24_COLOR_4K = TEN24_DIR / "colour_4k.png"
TEN24_NORMAL_4K = TEN24_DIR / "normal_4k.png"

OUT_WORK_DIR = Path("/tmp/latchlight-m2/hero1-ten24")
TEX_OUT_DIR = OUT_WORK_DIR / "textures"
OUT_GLB = REPO_ROOT / "assets/infected/hero_downstairs.glb"

MOCAP_ASSETS_DIR = Path("/tmp/latchlight-r3/assets")
MOCAP_DIR = str(MOCAP_ASSETS_DIR / "mocap")
QUATERNIUS_GLTF = str(MOCAP_ASSETS_DIR / "quaternius/AnimationLibrary_Godot_Standard.gltf")

TARGET_HEIGHT_M = 1.78

# Exact 16 FACS morph target names required by Track 2 Live FACS Driver
FACS_NAMES: list[str] = [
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

# Verified normalized anatomical landmarks on Ten24 SubD Level 2 (1.78 m standing height, facing -Y)
EYE_L_CENTER = mathutils.Vector((+0.0322, -0.0150, 1.6632))
EYE_R_CENTER = mathutils.Vector((-0.0308, -0.0155, 1.6632))
EYE_RADIUS = 0.0124
TMJ_PIVOT = mathutils.Vector((0.0, 0.020, 1.635))
LIP_SEAM_UV_V = 0.1636


# ---------------------------------------------------------------------------
# Fast pure-NumPy image helpers (zero external pip dependencies)
# ---------------------------------------------------------------------------


def ensure_4k_source_maps() -> None:
    """Ensure 4096x4096 PNG working copies exist from Ten24's 8K JPG & PSD."""
    if not TEN24_COLOR_4K.exists():
        assert TEN24_COLOR_8K.exists(), f"Missing {TEN24_COLOR_8K}"
        subprocess.run(
            ["sips", "-s", "format", "png", "-z", "4096", "4096", str(TEN24_COLOR_8K), "--out", str(TEN24_COLOR_4K)],
            check=True,
        )
    if not TEN24_NORMAL_4K.exists():
        assert TEN24_NORMAL_PSD.exists(), f"Missing {TEN24_NORMAL_PSD}"
        subprocess.run(
            ["sips", "-s", "format", "png", "-z", "4096", "4096", str(TEN24_NORMAL_PSD), "--out", str(TEN24_NORMAL_4K)],
            check=True,
        )


def load_image_np(path: Path, colorspace: str = "sRGB") -> np.ndarray:
    """Load an image via Blender into float32 (H, W, 4) bottom-to-top numpy array."""
    img = bpy.data.images.load(str(path), check_existing=False)
    img.colorspace_settings.name = colorspace
    w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    bpy.data.images.remove(img)
    return arr.reshape((h, w, 4))


def save_image_np(arr: np.ndarray, path: Path, colorspace: str = "sRGB") -> None:
    """Save float32 (H, W, 3|4) bottom-to-top numpy array to PNG via Blender."""
    h, w = arr.shape[:2]
    if arr.shape[2] == 3:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr, 0.0, 1.0)
    else:
        rgba = np.clip(arr, 0.0, 1.0).astype(np.float32)
    path.parent.mkdir(parents=True, exist_ok=True)
    img = bpy.data.images.new(name=path.stem, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def box_blur_2d(img: np.ndarray, radius: int, passes: int = 2) -> np.ndarray:
    """Fast O(N) separable box blur (2-3 passes approximates Gaussian cleanly)."""
    if radius <= 0:
        return img.copy()
    out = img.astype(np.float32, copy=True)
    k = 2 * radius + 1
    extra = ((0, 0),) * (out.ndim - 2)
    for _ in range(passes):
        # Horizontal
        pad = np.pad(out, ((0, 0), (radius, radius)) + extra, mode="edge")
        z = np.zeros((pad.shape[0], 1) + pad.shape[2:], dtype=np.float64)
        cs = np.concatenate([z, np.cumsum(pad, axis=1, dtype=np.float64)], axis=1)
        out = ((cs[:, k:, ...] - cs[:, :-k, ...]) / k).astype(np.float32)
        # Vertical
        pad = np.pad(out, ((radius, radius), (0, 0)) + extra, mode="edge")
        z = np.zeros((1, pad.shape[1]) + pad.shape[2:], dtype=np.float64)
        cs = np.concatenate([z, np.cumsum(pad, axis=0, dtype=np.float64)], axis=0)
        out = ((cs[k:, :, ...] - cs[:-k, :, ...]) / k).astype(np.float32)
    return out


def value_noise_2d(h: int, w: int, grid: int, seed: int) -> np.ndarray:
    """Smooth bilinear upsampled value noise in [0, 1] of shape (h, w)."""
    rng = np.random.default_rng(seed)
    base = rng.random((grid, grid), dtype=np.float32)
    ys = np.linspace(0, grid - 1, h, dtype=np.float32)
    xs = np.linspace(0, grid - 1, w, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, grid - 1)
    x1 = np.minimum(x0 + 1, grid - 1)
    fy = (ys - y0)
    fx = (xs - x0)
    fy = fy * fy * (3.0 - 2.0 * fy)
    fx = fx * fx * (3.0 - 2.0 * fx)
    top = base[y0[:, None], x0[None, :]] * (1.0 - fx[None, :]) + base[y0[:, None], x1[None, :]] * fx[None, :]
    bot = base[y1[:, None], x0[None, :]] * (1.0 - fx[None, :]) + base[y1[:, None], x1[None, :]] * fx[None, :]
    return top * (1.0 - fy[:, None]) + bot * fy[:, None]


def fbm_2d(h: int, w: int, octaves: list[tuple[int, float]], seed: int = 101) -> np.ndarray:
    """Multi-octave smooth fractal Brownian motion in [0, 1]."""
    acc = np.zeros((h, w), dtype=np.float32)
    wsum = 0.0
    for i, (grid, amp) in enumerate(octaves):
        acc += amp * value_noise_2d(h, w, grid, seed + i * 97)
        wsum += amp
    return acc / max(wsum, 1e-6)


def smoothstep(edge0: float, edge1: float, x: np.ndarray | float) -> np.ndarray | float:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def ellipse_mask(uu: np.ndarray, vv: np.ndarray, cu: float, cv: float, ru: float, rv: float, power: float = 2.0) -> np.ndarray:
    d = np.sqrt(((uu - cu) / ru) ** 2 + ((vv - cv) / rv) ** 2)
    return np.clip(1.0 - d, 0.0, 1.0) ** power


# ---------------------------------------------------------------------------
# Step 1 & 2A: Non-Destructive 4K Horror PBR Texture Compositor
# ---------------------------------------------------------------------------


def generate_horror_pbr_textures() -> dict[str, Path]:
    """Generate 4K horror albedo, sharpened normal, biological ORM, plus 1K eye & teeth maps."""
    TEX_OUT_DIR.mkdir(parents=True, exist_ok=True)
    paths = {
        "albedo": TEX_OUT_DIR / "hero1_albedo_4k.png",
        "normal": TEX_OUT_DIR / "hero1_normal_4k.png",
        "orm": TEX_OUT_DIR / "hero1_orm_4k.png",
        "eye_albedo": TEX_OUT_DIR / "hero1_eye_albedo_1k.png",
        "eye_normal": TEX_OUT_DIR / "hero1_eye_normal_1k.png",
        "teeth_albedo": TEX_OUT_DIR / "hero1_teeth_albedo_1k.png",
        "teeth_orm": TEX_OUT_DIR / "hero1_teeth_orm_1k.png",
    }

    print("  [Tex] Loading Ten24 4K studio colour & SubD2 tangent-space normal maps...")
    ensure_4k_source_maps()
    col = load_image_np(TEN24_COLOR_4K, "sRGB")[:, :, :3]
    nrm = load_image_np(TEN24_NORMAL_4K, "Non-Color")[:, :, :3]
    h, w, _ = col.shape
    assert (h, w) == (4096, 4096), f"Unexpected texture size {(h, w)}"

    # UV grid (v bottom-to-top matching Blender image buffer)
    u1d = np.linspace(0.0, 1.0, w, dtype=np.float32)
    v1d = np.linspace(0.0, 1.0, h, dtype=np.float32)
    uu, vv = np.meshgrid(u1d, v1d)

    # 1. Extract real photographic cavity / micro-AO directly from Ten24 normal map!
    nx = (nrm[:, :, 0] - 0.5) * 2.0
    ny = (nrm[:, :, 1] - 0.5) * 2.0
    # Divergence of tangent-space normal approximates high-frequency curvature/cavity
    dnx = np.gradient(nx, axis=1)
    dny = np.gradient(ny, axis=0)
    div = dnx + dny
    # Multi-scale cavity: fine pores/stitching + medium folds
    cavity_fine = np.clip(1.0 + div * 3.8, 0.48, 1.12)
    cavity_med = np.clip(1.0 + box_blur_2d(div, 5, passes=2) * 8.0, 0.55, 1.08)
    cavity_ao = np.clip(cavity_fine * 0.65 + cavity_med * 0.35, 0.42, 1.0)

    # Extract high-frequency photographic albedo detail (preserves 100% of real pores/stubble/weave!)
    col_blur = box_blur_2d(col, radius=14, passes=2)
    col_detail = np.clip((col + 0.04) / (col_blur + 0.04), 0.55, 1.45)

    # Compute clean UV region masks matching Ten24's exact UV atlas
    lum = 0.299 * col[:, :, 0] + 0.587 * col[:, :, 1] + 0.114 * col[:, :, 2]
    is_warm_skin_color = (col[:, :, 0] > 0.32) & ((col[:, :, 0] - col[:, :, 2]) > 0.045) & (lum > 0.25)

    # Semantic masks in 4K UV space
    in_head_island = (uu > 0.505) & (vv < 0.360)
    in_arm_islands = (uu > 0.585) & (vv > 0.450)
    in_body_island = (uu <= 0.615) & (vv >= 0.030) & (~in_head_island) & (~in_arm_islands)

    # Collar at bottom of head island
    collar_mask = in_head_island & (vv < 0.085) & (lum < 0.27)
    # Face/neck skin inside head island (exclude hair & collar)
    # Hair on head island is darker brown around top/outer sides of head UV
    in_face_box = (uu > 0.695) & (uu < 0.815) & (vv > 0.125) & (vv < 0.255)
    hair_raw = in_head_island & (~collar_mask) & (~in_face_box) & (
        ((vv > 0.145) & (lum < 0.36)) | ((vv > 0.235) & (lum < 0.45))
    )
    # Also include forehead hairline transition
    hair_mask = box_blur_2d(hair_raw.astype(np.float32), radius=4, passes=1)
    head_skin_mask = np.clip(in_head_island.astype(np.float32) - collar_mask.astype(np.float32) - hair_mask, 0.0, 1.0)

    # Arm skin (hands & forearms) vs pushed-up sweater sleeves
    arm_sleeve_raw = in_arm_islands & (lum < 0.28) & ((col[:, :, 0] - col[:, :, 2]) < 0.055)
    arm_sleeve_mask = box_blur_2d(arm_sleeve_raw.astype(np.float32), radius=3, passes=1)
    arm_skin_mask = np.clip(in_arm_islands.astype(np.float32) - arm_sleeve_mask, 0.0, 1.0)

    skin_mask = np.clip(head_skin_mask + arm_skin_mask, 0.0, 1.0)

    # Torso sweater vs jeans vs boots
    sweater_torso_raw = in_body_island & (vv > 0.625)
    sweater_mask = np.clip(
        box_blur_2d(sweater_torso_raw.astype(np.float32), radius=2, passes=1)
        + collar_mask.astype(np.float32)
        + arm_sleeve_mask,
        0.0,
        1.0,
    )
    boots_raw = in_body_island & (vv < 0.168) & ((col[:, :, 0] > col[:, :, 2] + 0.015) | (vv < 0.130))
    boots_mask = box_blur_2d(boots_raw.astype(np.float32), radius=3, passes=1)
    jeans_mask = np.clip(in_body_island.astype(np.float32) * (1.0 - sweater_mask) * (1.0 - boots_mask), 0.0, 1.0)

    # Procedural multi-scale horror noise fields
    print("  [Tex] Synthesizing multi-octave lividity, capillary, blood, and grime fields...")
    n_mottle = fbm_2d(h, w, [(16, 0.45), (48, 0.35), (128, 0.20)], seed=17)
    n_fine = fbm_2d(h, w, [(96, 0.50), (256, 0.35), (512, 0.15)], seed=43)
    n_grime = fbm_2d(h, w, [(12, 0.40), (36, 0.35), (110, 0.25)], seed=79)
    n_vein_a = fbm_2d(h, w, [(40, 0.55), (120, 0.30), (300, 0.15)], seed=131)
    n_vein_b = fbm_2d(h, w, [(52, 0.50), (160, 0.35), (360, 0.15)], seed=199)
    # Ridge noise for broken capillaries / necrotic veins!
    vein_ridge = np.clip(1.0 - np.abs(n_vein_a - 0.5) * 16.0, 0.0, 1.0) ** 2.2
    vein_ridge2 = np.clip(1.0 - np.abs(n_vein_b - 0.5) * 20.0, 0.0, 1.0) ** 2.4
    capillaries = np.clip(vein_ridge * 0.7 + vein_ridge2 * 0.6, 0.0, 1.0)

    # -----------------------------------------------------------------------
    # A. SKIN TRANSFORMATION (Non-destructive cadaveric lividity + blood trauma)
    # -----------------------------------------------------------------------
    out_col = col.copy()
    skin_lum = (0.299 * col[:, :, 0] + 0.587 * col[:, :, 1] + 0.114 * col[:, :, 2])[:, :, None]

    # Pale desaturated olive-gray/ashen death pallor (grounded TLOU / RE7 tone)
    desat = col * 0.52 + skin_lum * 0.48
    # Cadaveric color grade: lower red slightly, subtle cool sallow olive-blue shadow cast
    pallor = np.empty_like(desat)
    pallor[:, :, 0] = desat[:, :, 0] * 0.85
    pallor[:, :, 1] = desat[:, :, 1] * 0.89
    pallor[:, :, 2] = desat[:, :, 2] * 0.86

    # Patchy cyanotic lividity mottling (bluish-purple-gray blotches)
    livid_amt = smoothstep(0.38, 0.74, n_mottle) * 0.38
    livid_tint = np.array([0.36, 0.39, 0.44], dtype=np.float32)[None, None, :]
    skin_graded = pallor * (1.0 - livid_amt[:, :, None]) + (pallor * livid_tint * 1.45) * livid_amt[:, :, None]

    # Reinject high-frequency real Ten24 pore & stubble detail so pores stay razor sharp!
    skin_graded = np.clip(skin_graded * (0.45 + 0.55 * col_detail), 0.0, 1.0)
    # Subtle micro-cavity darkening in pores & wrinkles
    skin_graded *= (0.72 + 0.28 * cavity_ao[:, :, None])

    # Periorbital dark bruised sockets (verified eye UVs: L=(0.774, 0.200), R=(0.736, 0.200))
    eye_bruise_l = ellipse_mask(uu, vv, 0.774, 0.199, 0.022, 0.017, 1.6)
    eye_bruise_r = ellipse_mask(uu, vv, 0.736, 0.199, 0.022, 0.017, 1.6)
    # Under-eye hollow bags slightly lower
    under_eye_l = ellipse_mask(uu, vv, 0.774, 0.191, 0.020, 0.012, 1.5)
    under_eye_r = ellipse_mask(uu, vv, 0.736, 0.191, 0.020, 0.012, 1.5)
    temple_l = ellipse_mask(uu, vv, 0.808, 0.210, 0.026, 0.026, 1.8)
    temple_r = ellipse_mask(uu, vv, 0.702, 0.210, 0.026, 0.026, 1.8)
    cheek_hollow_l = ellipse_mask(uu, vv, 0.786, 0.168, 0.024, 0.024, 1.7)
    cheek_hollow_r = ellipse_mask(uu, vv, 0.724, 0.168, 0.024, 0.024, 1.7)
    neck_bruise = ellipse_mask(uu, vv, 0.755, 0.105, 0.095, 0.038, 1.6) * smoothstep(0.32, 0.70, n_mottle)

    bruise_zone = np.clip(
        (eye_bruise_l + eye_bruise_r) * 0.78
        + (under_eye_l + under_eye_r) * 0.55
        + (temple_l + temple_r) * 0.45
        + (cheek_hollow_l + cheek_hollow_r) * 0.38
        + neck_bruise * 0.52,
        0.0,
        1.0,
    ) * (0.65 + 0.35 * n_fine)
    bruise_color = np.array([0.19, 0.14, 0.18], dtype=np.float32)[None, None, :]
    skin_graded = skin_graded * (1.0 - bruise_zone[:, :, None] * 0.68) + bruise_color * (bruise_zone[:, :, None] * 0.68)

    # Broken red/purple capillaries on cheeks, nose, temples, neck
    cap_zone = np.clip(
        ellipse_mask(uu, vv, 0.755, 0.185, 0.085, 0.070, 1.2) + ellipse_mask(uu, vv, 0.755, 0.115, 0.120, 0.045, 1.3),
        0.0,
        1.0,
    )
    cap_amt = capillaries * cap_zone * 0.42
    cap_color = np.array([0.36, 0.09, 0.11], dtype=np.float32)[None, None, :]
    skin_graded = skin_graded * (1.0 - cap_amt[:, :, None]) + cap_color * cap_amt[:, :, None]

    # Dried & fresh blood trauma around mouth (organic broken splatter edges, NOT lipstick halo!)
    mouth_noise = smoothstep(0.24, 0.72, n_fine * 0.65 + n_mottle * 0.35)
    mouth_core = ellipse_mask(uu, vv, 0.755, 0.161, 0.020, 0.010, 1.4) * (0.45 + 0.55 * mouth_noise)
    # Asymmetric blood dribble from left mouth corner down chin & jaw onto throat!
    chin_drip_l = ellipse_mask(uu, vv, 0.764, 0.143, 0.014, 0.028, 1.3) * smoothstep(0.32, 0.70, n_fine)
    chin_drip_c = ellipse_mask(uu, vv, 0.753, 0.147, 0.018, 0.021, 1.5) * smoothstep(0.36, 0.74, n_mottle)
    neck_drip = ellipse_mask(uu, vv, 0.768, 0.108, 0.022, 0.042, 1.5) * smoothstep(0.40, 0.76, n_fine)
    nose_bleed = ellipse_mask(uu, vv, 0.757, 0.174, 0.007, 0.012, 1.4) * smoothstep(0.32, 0.70, n_fine)

    # Forearm / hand grime & knuckle blood (on arm islands)
    hand_l_blood = ellipse_mask(uu, vv, 0.725, 0.905, 0.115, 0.085, 1.4) * smoothstep(0.38, 0.76, n_mottle * 0.6 + n_fine * 0.4)
    hand_r_blood = ellipse_mask(uu, vv, 0.875, 0.565, 0.115, 0.085, 1.4) * smoothstep(0.38, 0.76, n_mottle * 0.6 + n_fine * 0.4)

    blood_dried_skin = np.clip(
        mouth_core * 0.82 + chin_drip_l * 0.90 + chin_drip_c * 0.74 + neck_drip * 0.70 + nose_bleed * 0.68
        + (hand_l_blood + hand_r_blood) * 0.78,
        0.0,
        1.0,
    ) * skin_mask
    # Fresh wet arterial blood concentrated strictly on inner lip rim & fractured chin drip trails
    blood_wet_skin = np.clip(
        ellipse_mask(uu, vv, 0.755, 0.163, 0.016, 0.006, 1.3) * (0.35 + 0.65 * mouth_noise) * 0.85
        + chin_drip_l * smoothstep(0.48, 0.80, n_fine) * 0.72
        + (hand_l_blood + hand_r_blood) * smoothstep(0.50, 0.82, n_fine) * 0.60,
        0.0,
        1.0,
    ) * skin_mask

    # Industrial custodian dirt/soot on hands, forearms, and cheeks/forehead
    skin_grime = (
        arm_skin_mask * smoothstep(0.34, 0.75, n_grime) * 0.52
        + head_skin_mask * smoothstep(0.45, 0.82, n_grime) * 0.28
    )
    grime_col = np.array([0.14, 0.12, 0.10], dtype=np.float32)[None, None, :]
    skin_graded = skin_graded * (1.0 - skin_grime[:, :, None]) + grime_col * skin_grime[:, :, None]

    # Apply dried dark-rust coagulated blood, then fresh dark arterial crimson
    dried_blood_col = np.array([0.14, 0.032, 0.026], dtype=np.float32)[None, None, :]
    wet_blood_col = np.array([0.26, 0.022, 0.020], dtype=np.float32)[None, None, :]
    skin_graded = (
        skin_graded * (1.0 - blood_dried_skin[:, :, None] * 0.84)
        + dried_blood_col * (blood_dried_skin[:, :, None] * 0.84)
    )
    skin_graded = (
        skin_graded * (1.0 - blood_wet_skin[:, :, None] * 0.78)
        + wet_blood_col * (blood_wet_skin[:, :, None] * 0.78)
    )

    # Darken inside the mouth lip seam (v≈0.1636) so oral rim transitions smoothly into dark mouth cavity
    mouth_interior_rim = ellipse_mask(uu, vv, 0.755, 0.1636, 0.017, 0.0045, 1.5)
    skin_graded *= (1.0 - mouth_interior_rim[:, :, None] * 0.72)

    out_col = out_col * (1.0 - skin_mask[:, :, None]) + skin_graded * skin_mask[:, :, None]

    # -----------------------------------------------------------------------
    # B. HAIR TRANSFORMATION (Matted damp dark brown hair, lifted >= #1c1613)
    # -----------------------------------------------------------------------
    hair_graded = col * np.array([0.52, 0.48, 0.44], dtype=np.float32)[None, None, :]
    hair_graded *= (0.78 + 0.22 * cavity_ao[:, :, None])
    # Never crush to solid #000000 helmet: lift floor >= (0.11, 0.086, 0.075) (~#1c1613)
    hair_graded = np.maximum(hair_graded, np.array([0.115, 0.090, 0.078], dtype=np.float32)[None, None, :])
    # Subtle dried blood mat near left temple hair
    temple_hair_blood = ellipse_mask(uu, vv, 0.835, 0.215, 0.045, 0.040, 1.6) * smoothstep(0.40, 0.78, n_fine)
    hair_graded = (
        hair_graded * (1.0 - temple_hair_blood[:, :, None] * 0.65)
        + dried_blood_col * (temple_hair_blood[:, :, None] * 0.65)
    )
    out_col = out_col * (1.0 - hair_mask[:, :, None]) + hair_graded * hair_mask[:, :, None]

    # -----------------------------------------------------------------------
    # C. SWEATER TRANSFORMATION (Preserves Ten24 knit ribs + oil/soot/blood soak)
    # -----------------------------------------------------------------------
    # Darken sweater base slightly more for heavy gritty charcoal knit (not washed-out silver)
    sw = col * 0.74 * (0.70 + 0.30 * cavity_ao[:, :, None])
    # Concrete dust & facility oil grime across shoulders, chest, elbows, hem
    sw_dust = smoothstep(0.44, 0.80, n_grime) * 0.35 * sweater_mask
    sw_oil = smoothstep(0.52, 0.82, n_mottle) * 0.48 * sweater_mask
    dust_col = np.array([0.28, 0.27, 0.24], dtype=np.float32)[None, None, :]
    oil_col = np.array([0.05, 0.05, 0.048], dtype=np.float32)[None, None, :]
    sw = sw * (1.0 - sw_dust[:, :, None]) + dust_col * sw_dust[:, :, None]
    sw = sw * (1.0 - sw_oil[:, :, None]) + oil_col * sw_oil[:, :, None]

    # Heavy dark wet blood saturation spilling down chest/collar and onto cuffs!
    # Front chest of sweater in UV atlas is around u=0.28..0.38, v=0.72..0.95!
    chest_blood = (
        ellipse_mask(uu, vv, 0.31, 0.86, 0.11, 0.14, 1.3) * smoothstep(0.30, 0.72, n_mottle * 0.55 + n_fine * 0.45)
        + ellipse_mask(uu, vv, 0.25, 0.76, 0.08, 0.11, 1.5) * smoothstep(0.36, 0.76, n_fine)
        + collar_mask.astype(np.float32) * ellipse_mask(uu, vv, 0.765, 0.045, 0.09, 0.05, 1.2) * 0.85
        + arm_sleeve_mask * smoothstep(0.42, 0.78, n_mottle * 0.5 + n_fine * 0.5) * 0.72
    )
    sw_blood = np.clip(chest_blood, 0.0, 1.0) * sweater_mask
    sw_blood_col = np.array([0.13, 0.020, 0.018], dtype=np.float32)[None, None, :]
    sw = sw * (1.0 - sw_blood[:, :, None] * 0.88) + sw_blood_col * (sw_blood[:, :, None] * 0.88)
    out_col = out_col * (1.0 - sweater_mask[:, :, None]) + sw * sweater_mask[:, :, None]

    # -----------------------------------------------------------------------
    # D. JEANS TRANSFORMATION (Preserves Ten24 denim weave + mud/oil/blood)
    # -----------------------------------------------------------------------
    jn = col * np.array([0.74, 0.76, 0.78], dtype=np.float32)[None, None, :] * (0.72 + 0.28 * cavity_ao[:, :, None])
    # Mud & concrete grime heaviest around knees (v=0.28..0.44) and lower cuffs (v=0.14..0.28)
    knee_grime = (
        (ellipse_mask(uu, vv, 0.19, 0.34, 0.09, 0.11, 1.4) + ellipse_mask(uu, vv, 0.42, 0.34, 0.09, 0.11, 1.4))
        * smoothstep(0.28, 0.72, n_grime)
    )
    hem_mud = smoothstep(0.28, 0.14, vv) * smoothstep(0.30, 0.72, n_grime) * 0.72
    jn_grime = np.clip(knee_grime * 0.75 + hem_mud + smoothstep(0.50, 0.85, n_grime) * 0.32, 0.0, 1.0) * jeans_mask
    mud_col = np.array([0.13, 0.11, 0.09], dtype=np.float32)[None, None, :]
    jn = jn * (1.0 - jn_grime[:, :, None]) + mud_col * jn_grime[:, :, None]

    # Bloody hand-wipe smear across right thigh & pocket
    thigh_blood = (
        ellipse_mask(uu, vv, 0.23, 0.50, 0.09, 0.10, 1.4)
        * smoothstep(0.36, 0.75, n_mottle * 0.5 + n_fine * 0.5)
        * jeans_mask
    )
    jn = jn * (1.0 - thigh_blood[:, :, None] * 0.82) + dried_blood_col * (thigh_blood[:, :, None] * 0.82)
    out_col = out_col * (1.0 - jeans_mask[:, :, None]) + jn * jeans_mask[:, :, None]

    # -----------------------------------------------------------------------
    # E. BOOTS TRANSFORMATION (Mud-caked, scuffed, water-darkened leather)
    # -----------------------------------------------------------------------
    bt = col * np.array([0.62, 0.58, 0.54], dtype=np.float32)[None, None, :] * (0.72 + 0.28 * cavity_ao[:, :, None])
    bt_mud = smoothstep(0.32, 0.72, n_grime) * 0.65 * boots_mask
    bt = bt * (1.0 - bt_mud[:, :, None]) + np.array([0.11, 0.095, 0.080], dtype=np.float32)[None, None, :] * bt_mud[:, :, None]
    out_col = out_col * (1.0 - boots_mask[:, :, None]) + bt * boots_mask[:, :, None]

    # -----------------------------------------------------------------------
    # F. 4K BIOLOGICAL & MATERIAL ORM MAP (R=AO, G=Roughness, B=Metallic)
    # -----------------------------------------------------------------------
    print("  [Tex] Building biological sweat/blood/fabric roughness + micro-AO ORM map...")
    rough = np.full((h, w), 0.78, dtype=np.float32)

    # Skin biological roughness: clammy sweaty brow/nose/cheekbones (0.24-0.36) vs drier jaw/neck/arms (0.54-0.68)
    sweat_brow = ellipse_mask(uu, vv, 0.755, 0.222, 0.042, 0.022, 1.3)
    sweat_nose = ellipse_mask(uu, vv, 0.755, 0.184, 0.015, 0.022, 1.3)
    sweat_cheeks = ellipse_mask(uu, vv, 0.780, 0.184, 0.022, 0.018, 1.4) + ellipse_mask(uu, vv, 0.730, 0.184, 0.022, 0.018, 1.4)
    sweat_zone = np.clip(sweat_brow * 0.90 + sweat_nose * 0.95 + sweat_cheeks * 0.78, 0.0, 1.0)
    # Base skin roughness modulated by pore cavity (higher roughness inside pores breaks up specular!)
    pore_rough_breakup = (1.0 - cavity_ao) * 0.22 + (n_fine - 0.5) * 0.10
    skin_rough = np.clip(0.60 - sweat_zone * 0.30 + pore_rough_breakup, 0.22, 0.72)
    # Dried crusted blood is semi-matte (0.46), fresh wet arterial blood is slick/glossy (0.12-0.18)!
    skin_rough = skin_rough * (1.0 - blood_dried_skin * 0.65) + 0.46 * (blood_dried_skin * 0.65)
    skin_rough = skin_rough * (1.0 - blood_wet_skin * 0.90) + 0.13 * (blood_wet_skin * 0.90)

    # Hair: damp matte strands (0.70-0.86, zero forehead specular glint!)
    hair_rough = np.clip(0.76 + (1.0 - cavity_ao) * 0.14 + (n_fine - 0.5) * 0.10, 0.68, 0.88)

    # Sweater: dry knit wool (0.86-0.95) vs wet soaked blood zones (0.18-0.28)!
    sw_rough = np.clip(0.90 + (n_fine - 0.5) * 0.08 - sw_oil * 0.28, 0.52, 0.96)
    sw_rough = sw_rough * (1.0 - sw_blood * 0.92) + 0.21 * (sw_blood * 0.92)

    # Jeans: dry denim (0.84-0.94) vs oily/wet blood smears (0.22-0.36)
    jn_rough = np.clip(0.88 + (n_fine - 0.5) * 0.08 - jn_grime * 0.22, 0.55, 0.95)
    jn_rough = jn_rough * (1.0 - thigh_blood * 0.85) + 0.26 * (thigh_blood * 0.85)

    # Boots: worn wet/muddy leather (0.36-0.64)
    bt_rough = np.clip(0.52 + (n_fine - 0.5) * 0.16 - bt_mud * 0.18, 0.28, 0.70)

    rough = (
        skin_rough * skin_mask
        + hair_rough * hair_mask
        + sw_rough * sweater_mask
        + jn_rough * jeans_mask
        + bt_rough * boots_mask
        + 0.75 * np.clip(1.0 - (skin_mask + hair_mask + sweater_mask + jeans_mask + boots_mask), 0.0, 1.0)
    )
    rough = np.clip(rough, 0.08, 0.98)

    orm = np.zeros((h, w, 3), dtype=np.float32)
    orm[:, :, 0] = np.clip(cavity_ao, 0.35, 1.0)  # R = Ambient Occlusion
    orm[:, :, 1] = rough                           # G = Roughness
    orm[:, :, 2] = 0.0                             # B = Metallic

    # -----------------------------------------------------------------------
    # G. ENHANCED 4K NORMAL MAP (Real Ten24 SubD6->SubD2 + Micro-Pore Boost + Blood Crust)
    # -----------------------------------------------------------------------
    print("  [Tex] Enhancing 4K Ten24 normal map (pore micro-relief & dried blood crust)...")
    nx_e = nx.copy()
    ny_e = ny.copy()
    # Boost facial skin micro-pores & stubble relief by 1.25x so 0.8m flashlight catches every pore!
    face_boost = 1.0 + 0.26 * head_skin_mask
    nx_e *= face_boost
    ny_e *= face_boost
    # Add subtle physical crust height bump along dried blood edges
    crust_h = (blood_dried_skin * 0.6 + sw_blood * 0.3) * n_fine
    nx_e -= np.gradient(crust_h, axis=1) * 1.8
    ny_e -= np.gradient(crust_h, axis=0) * 1.8
    nz_e = np.sqrt(np.clip(1.0 - nx_e * nx_e - ny_e * ny_e, 0.05, 1.0))
    inv_len = 1.0 / np.sqrt(nx_e * nx_e + ny_e * ny_e + nz_e * nz_e)
    nrm_out = np.stack([nx_e * inv_len * 0.5 + 0.5, ny_e * inv_len * 0.5 + 0.5, nz_e * inv_len * 0.5 + 0.5], axis=-1)

    save_image_np(out_col, paths["albedo"], "sRGB")
    save_image_np(nrm_out, paths["normal"], "Non-Color")
    save_image_np(orm, paths["orm"], "Non-Color")

    # -----------------------------------------------------------------------
    # H. DEDICATED 1K WET BLOODSHOT EYE CORNEA TEXTURES
    # -----------------------------------------------------------------------
    print("  [Tex] Generating 1K bloodshot clouded cornea & stained teeth textures...")
    eh = ew = 1024
    eu, ev = np.meshgrid(np.linspace(0.0, 1.0, ew, dtype=np.float32), np.linspace(0.0, 1.0, eh, dtype=np.float32))
    # Polar coords centered at cornea front UV (0.5, 0.5)
    dx = (eu - 0.5) * 2.0
    dy = (ev - 0.5) * 2.0
    r = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    eye_n1 = fbm_2d(eh, ew, [(16, 0.5), (48, 0.35), (128, 0.15)], seed=303)
    eye_n2 = fbm_2d(eh, ew, [(24, 0.45), (72, 0.35), (180, 0.20)], seed=409)
    # Branching scleral blood vessels radiating inward from outer sclera toward limbus
    vein_pat = np.sin(ang * 14.0 + eye_n1 * 9.0) * 0.5 + 0.5
    vein_thin = np.clip(1.0 - np.abs(vein_pat - 0.5) * 14.0, 0.0, 1.0) ** 2.0
    vein_pat2 = np.sin(ang * 26.0 - eye_n2 * 11.0) * 0.5 + 0.5
    vein_thin2 = np.clip(1.0 - np.abs(vein_pat2 - 0.5) * 16.0, 0.0, 1.0) ** 2.2
    sclera_veins = np.clip((vein_thin * 0.75 + vein_thin2 * 0.65) * smoothstep(0.24, 0.55, r), 0.0, 1.0)

    # Sclera base: realistic shadowed bloodshot off-white turning inflamed red toward outer conjunctiva
    sclera = np.zeros((eh, ew, 3), dtype=np.float32)
    # Subtle upper-lid ambient shadow baked at top of sclera (ev > 0.55) for deep realistic eye socket!
    upper_shade = 1.0 - smoothstep(0.55, 0.88, ev) * 0.34
    sclera[:, :, 0] = (0.60 - smoothstep(0.32, 0.82, r) * 0.14 + (eye_n1 - 0.5) * 0.06) * upper_shade
    sclera[:, :, 1] = (0.54 - smoothstep(0.28, 0.82, r) * 0.34 + (eye_n1 - 0.5) * 0.05) * upper_shade
    sclera[:, :, 2] = (0.49 - smoothstep(0.26, 0.82, r) * 0.34 + (eye_n1 - 0.5) * 0.04) * upper_shade
    # Overlay bloodshot capillaries
    vessel_col = np.array([0.46, 0.038, 0.036], dtype=np.float32)[None, None, :]
    sclera = sclera * (1.0 - sclera_veins[:, :, None] * 0.82) + vessel_col * (sclera_veins[:, :, None] * 0.82)

    # Iris (r < 0.295): realistic human iris diameter, clouded desaturated slate-hazel with dark limbal ring
    iris_fibers = (np.sin(ang * 54.0 + eye_n2 * 5.0) * 0.5 + 0.5) * 0.5 + (np.cos(ang * 96.0 + eye_n1 * 3.0) * 0.5 + 0.5) * 0.5
    iris_col = np.zeros((eh, ew, 3), dtype=np.float32)
    iris_col[:, :, 0] = (0.16 + iris_fibers * 0.12 + smoothstep(0.12, 0.25, r) * 0.05) * upper_shade
    iris_col[:, :, 1] = (0.17 + iris_fibers * 0.12) * upper_shade
    iris_col[:, :, 2] = (0.15 + iris_fibers * 0.11) * upper_shade
    # Milky cataract/infection haze over iris
    cataract = smoothstep(0.42, 0.80, eye_n1) * 0.36
    iris_col = iris_col * (1.0 - cataract[:, :, None]) + np.array([0.36, 0.37, 0.35], dtype=np.float32)[None, None, :] * cataract[:, :, None]
    # Dark limbal ring (r ~ 0.26..0.30)
    limbus = np.exp(-((r - 0.285) / 0.024) ** 2)
    iris_col *= (1.0 - limbus[:, :, None] * 0.80)

    # Blown dilated pupil (r < 0.132): deep abyssal black
    pupil_mask = 1.0 - smoothstep(0.122, 0.145, r)
    iris_mask = 1.0 - smoothstep(0.285, 0.310, r)

    eye_col = sclera * (1.0 - iris_mask[:, :, None]) + iris_col * iris_mask[:, :, None]
    eye_col = eye_col * (1.0 - pupil_mask[:, :, None]) + np.array([0.015, 0.012, 0.014], dtype=np.float32)[None, None, :] * pupil_mask[:, :, None]
    save_image_np(eye_col, paths["eye_albedo"], "sRGB")

    # Subtle corneal iris relief normal map
    iris_bump = iris_fibers * iris_mask * (1.0 - pupil_mask) * 0.12 + sclera_veins * 0.06
    enx = -np.gradient(iris_bump, axis=1) * 3.0
    eny = -np.gradient(iris_bump, axis=0) * 3.0
    enz = np.sqrt(np.clip(1.0 - enx * enx - eny * eny, 0.2, 1.0))
    eye_nrm = np.stack([enx * 0.5 + 0.5, eny * 0.5 + 0.5, enz * 0.5 + 0.5], axis=-1)
    save_image_np(eye_nrm, paths["eye_normal"], "Non-Color")

    # -----------------------------------------------------------------------
    # I. DEDICATED 1K STAINED/BLOODIED TEETH & GUMS TEXTURES
    # UV layout for teeth/gums/cavity:
    #   v in [0.00, 0.35]: dark wet bloodied oral cavity & tongue
    #   v in [0.35, 0.62]: inflamed bleeding gums
    #   v in [0.62, 1.00]: yellowed/plaque-stained teeth with bloody gumline (v~0.62..0.72)
    # -----------------------------------------------------------------------
    th = tw = 1024
    tu, tv = np.meshgrid(np.linspace(0.0, 1.0, tw, dtype=np.float32), np.linspace(0.0, 1.0, th, dtype=np.float32))
    tn = fbm_2d(th, tw, [(16, 0.5), (48, 0.35), (128, 0.15)], seed=521)

    t_col = np.zeros((th, tw, 3), dtype=np.float32)
    t_rough = np.full((th, tw), 0.22, dtype=np.float32)

    # Oral cavity / throat (v < 0.35): very dark wet matte-crimson mucosa (no bright white bar!)
    cav_m = tv < 0.35
    t_col[cav_m] = np.array([0.042, 0.010, 0.011], dtype=np.float32) + (tn[cav_m, None] - 0.5) * 0.018
    t_rough[cav_m] = 0.52

    # Gums (0.35 <= v < 0.62): dark inflamed burgundy-red bruised gums
    gum_m = (tv >= 0.35) & (tv < 0.62)
    t_col[gum_m] = np.array([0.21, 0.045, 0.042], dtype=np.float32) + (tn[gum_m, None] - 0.5) * 0.06
    t_rough[gum_m] = 0.30

    # Teeth enamel (v >= 0.62): realistic bone-ivory stained with dark tartar & dried blood at gumline (NOT bright yellow!)
    tooth_m = tv >= 0.62
    tooth_v = np.clip((tv - 0.62) / 0.38, 0.0, 1.0)
    inter_tooth = np.clip(np.abs(np.sin(tu * math.pi * 10.0)), 0.0, 1.0) ** 0.50
    enamel = np.zeros((th, tw, 3), dtype=np.float32)
    enamel[:, :, 0] = 0.52 - (1.0 - tooth_v) * 0.15 - (1.0 - inter_tooth) * 0.32 + (tn - 0.5) * 0.08
    enamel[:, :, 1] = 0.48 - (1.0 - tooth_v) * 0.18 - (1.0 - inter_tooth) * 0.32 + (tn - 0.5) * 0.07
    enamel[:, :, 2] = 0.39 - (1.0 - tooth_v) * 0.18 - (1.0 - inter_tooth) * 0.26 + (tn - 0.5) * 0.05
    # Blood staining creeping down/up from gumline
    gum_blood = smoothstep(0.45, 0.0, tooth_v) * smoothstep(0.24, 0.72, tn) * 0.86
    enamel = enamel * (1.0 - gum_blood[:, :, None]) + np.array([0.16, 0.018, 0.018], dtype=np.float32)[None, None, :] * gum_blood[:, :, None]
    t_col[tooth_m] = enamel[tooth_m]
    t_rough[tooth_m] = np.clip(0.28 + (1.0 - inter_tooth[tooth_m]) * 0.22 + (tn[tooth_m] - 0.5) * 0.08, 0.22, 0.50)

    t_orm = np.zeros((th, tw, 3), dtype=np.float32)
    t_orm[:, :, 0] = np.where(tooth_m, 0.55 + 0.45 * inter_tooth, 0.65)
    t_orm[:, :, 1] = t_rough
    t_orm[:, :, 2] = 0.0

    save_image_np(t_col, paths["teeth_albedo"], "sRGB")
    save_image_np(t_orm, paths["teeth_orm"], "Non-Color")
    print("  [Tex] All 4K horror & 1K eye/teeth PBR maps saved.")
    return paths


# ---------------------------------------------------------------------------
# Step 2B: Import, Normalize, Sculpt Gauntness, Open Eyes & Mouth, Build Teeth & Eyes
# ---------------------------------------------------------------------------


def import_and_normalize_ten24() -> bpy.types.Object:
    """Import Ten24 SubD Level 2 quad OBJ and normalize to 1.78m, Zmin=0, facing -Y."""
    bpy.ops.wm.obj_import(filepath=str(TEN24_OBJ))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    obj.name = "Hero_Body"
    obj.data.name = "Hero_BodyMesh"
    bpy.context.view_layer.update()

    m = obj.data
    m.transform(obj.matrix_world)
    obj.matrix_world.identity()

    verts = np.array([v.co for v in m.vertices], dtype=np.float64)
    zmin, zmax = float(verts[:, 2].min()), float(verts[:, 2].max())
    scale = TARGET_HEIGHT_M / (zmax - zmin)
    cx = float(np.median(verts[verts[:, 2] > 1.60, 0]))
    cy = float(np.median(verts[(verts[:, 2] > 0.85) & (verts[:, 2] < 1.10) & (np.abs(verts[:, 0] - cx) < 0.18), 1]))

    for v in m.vertices:
        v.co = mathutils.Vector(((v.co.x - cx) * scale, (v.co.y - cy) * scale, (v.co.z - zmin) * scale))
    m.update()

    for p in m.polygons:
        p.use_smooth = True
    print(f"  [Geo] Normalized Ten24 SubD2: {len(m.vertices):,} verts, {len(m.polygons):,} polys, height={TARGET_HEIGHT_M:.2f}m")
    return obj


def assign_body_materials(obj: bpy.types.Object, tex_paths: dict[str, Path]) -> dict[str, bpy.types.Material]:
    """Create cleanly named PBR materials and classify every Ten24 polygon cleanly."""
    albedo_img = bpy.data.images.load(str(tex_paths["albedo"]))
    albedo_img.name = "hero1_albedo_4k"
    albedo_img.colorspace_settings.name = "sRGB"
    albedo_img.pack()

    normal_img = bpy.data.images.load(str(tex_paths["normal"]))
    normal_img.name = "hero1_normal_4k"
    normal_img.colorspace_settings.name = "Non-Color"
    normal_img.pack()

    orm_img = bpy.data.images.load(str(tex_paths["orm"]))
    orm_img.name = "hero1_orm_4k"
    orm_img.colorspace_settings.name = "Non-Color"
    orm_img.pack()

    # Load 1k source color thumbnail for fast polygon material classification
    src_col_img = bpy.data.images.load(str(TEN24_COLOR_4K), check_existing=False)
    src_col_img.scale(1024, 1024)
    src_px = np.empty(1024 * 1024 * 4, dtype=np.float32)
    src_col_img.pixels.foreach_get(src_px)
    src_px = src_px.reshape((1024, 1024, 4))[:, :, :3]
    bpy.data.images.remove(src_col_img)

    def make_shared_pbr_mat(
        name: str,
        normal_strength: float = 1.0,
        specular: float = 0.45,
        sheen: float = 0.0,
        subsurface: float = 0.0,
        coat: float = 0.0,
    ) -> bpy.types.Material:
        mat = bpy.data.materials.new(name=name)
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        tex_col = nt.nodes.new("ShaderNodeTexImage")
        tex_col.image = albedo_img
        tex_nrm = nt.nodes.new("ShaderNodeTexImage")
        tex_nrm.image = normal_img
        tex_orm = nt.nodes.new("ShaderNodeTexImage")
        tex_orm.image = orm_img

        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])

        # Multiply AO into Base Color subtly for Cycles preview AND hook glTF Occlusion node!
        nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

        # Add official glTF Material Output node for Occlusion (R channel of ORM)
        gltf_ng = bpy.data.node_groups.get("glTF Material Output")
        if gltf_ng is None:
            gltf_ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
            gltf_ng.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        gltf_node = nt.nodes.new("ShaderNodeGroup")
        gltf_node.node_tree = gltf_ng
        nt.links.new(sep.outputs["Red"], gltf_node.inputs["Occlusion"])

        nrm_map = nt.nodes.new("ShaderNodeNormalMap")
        nrm_map.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_nrm.outputs["Color"], nrm_map.inputs["Color"])
        nt.links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])

        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = specular
        if sheen > 0.0 and "Sheen Weight" in bsdf.inputs:
            bsdf.inputs["Sheen Weight"].default_value = sheen
            bsdf.inputs["Sheen Roughness"].default_value = 0.65
        if subsurface > 0.0 and "Subsurface Weight" in bsdf.inputs:
            bsdf.inputs["Subsurface Weight"].default_value = subsurface
            if "Subsurface Scale" in bsdf.inputs:
                bsdf.inputs["Subsurface Scale"].default_value = 0.008
        if coat > 0.0 and "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
            bsdf.inputs["Coat Roughness"].default_value = 0.18
        return mat

    mat_skin = make_shared_pbr_mat("Hero_Skin", normal_strength=1.18, specular=0.46, subsurface=0.18, coat=0.05)
    mat_hair = make_shared_pbr_mat("Hero_Hair", normal_strength=0.72, specular=0.14, sheen=0.04)
    mat_sweater = make_shared_pbr_mat("Hero_Cloth_Sweater", normal_strength=1.12, specular=0.14, sheen=0.10)
    mat_jeans = make_shared_pbr_mat("Hero_Cloth_Jeans", normal_strength=1.08, specular=0.16, sheen=0.08)
    mat_boots = make_shared_pbr_mat("Hero_Boots", normal_strength=1.05, specular=0.42)

    # Teeth & Oral Cavity material
    t_alb = bpy.data.images.load(str(tex_paths["teeth_albedo"]))
    t_alb.name = "hero1_teeth_albedo"
    t_alb.colorspace_settings.name = "sRGB"
    t_alb.pack()
    t_orm = bpy.data.images.load(str(tex_paths["teeth_orm"]))
    t_orm.name = "hero1_teeth_orm"
    t_orm.colorspace_settings.name = "Non-Color"
    t_orm.pack()
    mat_teeth = bpy.data.materials.new("Hero_Teeth")
    tnt = mat_teeth.node_tree
    tnt.nodes.clear()
    tout = tnt.nodes.new("ShaderNodeOutputMaterial")
    tbsdf = tnt.nodes.new("ShaderNodeBsdfPrincipled")
    tnt.links.new(tbsdf.outputs["BSDF"], tout.inputs["Surface"])
    tcol = tnt.nodes.new("ShaderNodeTexImage")
    tcol.image = t_alb
    torm = tnt.nodes.new("ShaderNodeTexImage")
    torm.image = t_orm
    tsep = tnt.nodes.new("ShaderNodeSeparateColor")
    tnt.links.new(torm.outputs["Color"], tsep.inputs["Color"])
    tnt.links.new(tcol.outputs["Color"], tbsdf.inputs["Base Color"])
    tnt.links.new(tsep.outputs["Green"], tbsdf.inputs["Roughness"])
    if "Coat Weight" in tbsdf.inputs:
        tbsdf.inputs["Coat Weight"].default_value = 0.28
        tbsdf.inputs["Coat Roughness"].default_value = 0.16

    # Glossy Wet Eye Cornea material
    e_alb = bpy.data.images.load(str(tex_paths["eye_albedo"]))
    e_alb.name = "hero1_eye_albedo"
    e_alb.colorspace_settings.name = "sRGB"
    e_alb.pack()
    e_nrm = bpy.data.images.load(str(tex_paths["eye_normal"]))
    e_nrm.name = "hero1_eye_normal"
    e_nrm.colorspace_settings.name = "Non-Color"
    e_nrm.pack()
    mat_eye = bpy.data.materials.new("Hero_Eye_Cornea")
    ent = mat_eye.node_tree
    ent.nodes.clear()
    eout = ent.nodes.new("ShaderNodeOutputMaterial")
    ebsdf = ent.nodes.new("ShaderNodeBsdfPrincipled")
    ent.links.new(ebsdf.outputs["BSDF"], eout.inputs["Surface"])
    ecol = ent.nodes.new("ShaderNodeTexImage")
    ecol.image = e_alb
    enrm = ent.nodes.new("ShaderNodeTexImage")
    enrm.image = e_nrm
    enmap = ent.nodes.new("ShaderNodeNormalMap")
    enmap.inputs["Strength"].default_value = 0.45
    ent.links.new(ecol.outputs["Color"], ebsdf.inputs["Base Color"])
    ent.links.new(enrm.outputs["Color"], enmap.inputs["Color"])
    ent.links.new(enmap.outputs["Normal"], ebsdf.inputs["Normal"])
    ebsdf.inputs["Roughness"].default_value = 0.04
    ebsdf.inputs["IOR"].default_value = 1.42
    if "Specular IOR Level" in ebsdf.inputs:
        ebsdf.inputs["Specular IOR Level"].default_value = 0.85
    if "Coat Weight" in ebsdf.inputs:
        ebsdf.inputs["Coat Weight"].default_value = 1.0
        ebsdf.inputs["Coat Roughness"].default_value = 0.02

    # Assign 6 material slots on Hero_Body: 0=Skin, 1=Hair, 2=Sweater, 3=Jeans, 4=Boots, 5=Teeth(oral cavity)
    m = obj.data
    m.materials.clear()
    for mat in [mat_skin, mat_hair, mat_sweater, mat_jeans, mat_boots, mat_teeth]:
        m.materials.append(mat)

    uv_layer = m.uv_layers.active.data
    counts = [0] * 6
    for poly in m.polygons:
        c = poly.center
        us = [uv_layer[li].uv.x for li in poly.loop_indices]
        vs = [uv_layer[li].uv.y for li in poly.loop_indices]
        u = sum(us) / len(us)
        v = sum(vs) / len(vs)
        rgb = src_px[int(np.clip(v * 1023, 0, 1023)), int(np.clip(u * 1023, 0, 1023))]
        lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]

        if u > 0.505 and v < 0.360:
            # Head UV island
            if v < 0.082 and lum < 0.27:
                idx = 2  # Sweater collar
            elif (
                not (0.695 < u < 0.815 and 0.125 < v < 0.255)
                and ((v > 0.148 and lum < 0.36) or (v > 0.235 and lum < 0.45) or c.z > 1.725)
            ):
                idx = 1  # Hair
            else:
                idx = 0  # Head & neck skin
        elif u > 0.585 and v > 0.450:
            # Arm UV islands (pushed-up sweater sleeve vs forearm/hand skin)
            if lum < 0.28 and (rgb[0] - rgb[2]) < 0.055:
                idx = 2  # Sweater sleeve
            else:
                idx = 0  # Forearm & hand skin
        else:
            # Torso + Jeans + Boots island
            if v > 0.625:
                idx = 2  # Sweater
            elif c.z < 0.115 and ((rgb[0] > rgb[2] + 0.015) or v < 0.130):
                idx = 4  # Boots
            else:
                idx = 3  # Jeans
        poly.material_index = idx
        counts[idx] += 1

    # 1-pass majority smoothing on material boundaries inside head & arms to prevent stray speckles
    bm = bmesh.new()
    bm.from_mesh(m)
    bm.faces.ensure_lookup_table()
    new_mats = [f.material_index for f in bm.faces]
    for f in bm.faces:
        nbrs = [nf.material_index for e in f.edges for nf in e.link_faces if nf != f]
        if len(nbrs) >= 3 and nbrs.count(f.material_index) == 0:
            # Isolated single face -> adopt most common neighbor
            new_mats[f.index] = max(set(nbrs), key=nbrs.count)
    for f, mi in zip(bm.faces, new_mats):
        f.material_index = mi
    bm.to_mesh(m)
    bm.free()
    m.update()

    print(
        f"  [Mat] Classified polygons: Skin={counts[0]}, Hair={counts[1]}, "
        f"Sweater={counts[2]}, Jeans={counts[3]}, Boots={counts[4]}"
    )
    return {
        "Hero_Skin": mat_skin,
        "Hero_Hair": mat_hair,
        "Hero_Cloth_Sweater": mat_sweater,
        "Hero_Cloth_Jeans": mat_jeans,
        "Hero_Boots": mat_boots,
        "Hero_Teeth": mat_teeth,
        "Hero_Eye_Cornea": mat_eye,
    }


def decimate_lower_body_for_budget(obj: bpy.types.Object) -> None:
    """Gently decimate ONLY lower body/jeans/boots/mid-torso so total stays ~46-50k tris with 100% crisp cloth folds."""
    m = obj.data
    vg = obj.vertex_groups.new(name="_tmp_decimate")
    dec_verts = set()
    dec_polys = 0
    for poly in m.polygons:
        # Gently decimate Jeans (3), Boots (4), and non-armpit Sweater (2) (excluding shoulders/armpits)
        if poly.material_index in (3, 4) or (
            poly.material_index == 2 and (poly.center.z < 1.24 or poly.center.y > 0.09) and abs(poly.center.x) < 0.21
        ):
            dec_polys += 1
            for vi in poly.vertices:
                dec_verts.add(vi)
    vg.add(list(dec_verts), 1.0, "REPLACE")

    # IMPORTANT: Blender's Decimate `ratio` is measured over the ENTIRE mesh, NOT just the vertex group!
    # Target ~45k tris on Hero_Body (+ ~4.3k eyes/teeth = ~49-50k total, cleanly inside 38-52k target!)
    total_polys = len(m.polygons)
    remove_frac_of_group = 0.69
    global_ratio = max(0.74, 1.0 - (dec_polys * remove_frac_of_group) / max(total_polys, 1))

    mod = obj.modifiers.new("LowerBodyDecimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = global_ratio
    mod.vertex_group = "_tmp_decimate"
    mod.delimit = {"UV", "MATERIAL", "SEAM"}
    mod.use_collapse_triangulate = False

    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj], selected_editable_objects=[obj]):
        bpy.ops.object.modifier_apply(modifier=mod.name)

    obj.vertex_groups.remove(obj.vertex_groups["_tmp_decimate"])
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    per_mat = [0] * len(obj.data.materials)
    for p in obj.data.polygons:
        per_mat[p.material_index] += 1
    print(
        f"  [Geo] After gentle lower-body decimation (ratio={global_ratio:.3f}): {tris:,} tris "
        f"(Skin={per_mat[0]}, Hair={per_mat[1]}, Sweater={per_mat[2]}, Jeans={per_mat[3]}, Boots={per_mat[4]})"
    )
    assert per_mat[3] > 2000 and per_mat[4] > 600, f"Over-decimated lower body: {per_mat}"


def sculpt_horror_anatomy_and_open_mouth_eyes(obj: bpy.types.Object) -> dict[str, Any]:
    """Sculpt gaunt horror distress, cut real 3D eye sockets, rip lips & build dark wet oral cavity."""
    m = obj.data
    bm = bmesh.new()
    bm.from_mesh(m)
    uv_layer = bm.loops.layers.uv.active
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # -----------------------------------------------------------------------
    # 1. Grounded anatomical gauntness + subtle garment distress
    # -----------------------------------------------------------------------
    for v in bm.verts:
        p = v.co
        # Hollowed sub-zygomatic cheeks (realistic starved/infected gauntness)
        if 1.565 < p.z < 1.648 and p.y < 0.015 and 0.025 < abs(p.x) < 0.078:
            gx = math.exp(-((abs(p.x) - 0.050) / 0.018) ** 2)
            gz = math.exp(-((p.z - 1.608) / 0.020) ** 2)
            gy = math.exp(-((p.y + 0.030) / 0.028) ** 2)
            w = gx * gz * gy
            sgn = 1.0 if p.x >= 0 else -1.0
            p.x -= sgn * 0.0048 * w
            p.y += 0.0032 * w

        # Sunken temples
        if 1.665 < p.z < 1.725 and p.y < 0.020 and 0.048 < abs(p.x) < 0.085:
            w = math.exp(-((abs(p.x) - 0.065) / 0.014) ** 2) * math.exp(-((p.z - 1.692) / 0.018) ** 2)
            sgn = 1.0 if p.x >= 0 else -1.0
            p.x -= sgn * 0.0034 * w

        # Deeper sunken orbital tear troughs & slight gaunt brow prominence
        if 1.638 < p.z < 1.660 and p.y < -0.015 and 0.014 < abs(p.x) < 0.052:
            w = math.exp(-((abs(p.x) - 0.032) / 0.014) ** 2) * math.exp(-((p.z - 1.651) / 0.007) ** 2)
            p.y += 0.0028 * w

        # Slight sternocleidomastoid hollowing in neck
        if 1.495 < p.z < 1.565 and p.y < 0.020 and 0.010 < abs(p.x) < 0.055:
            w = math.exp(-((abs(p.x) - 0.028) / 0.016) ** 2) * math.exp(-((p.z - 1.530) / 0.024) ** 2)
            p.y += 0.0025 * w

        # Subtle asymmetric distressed sweater collar slump (left collar dragged slightly down/forward)
        if 1.460 < p.z < 1.535 and p.y < 0.030 and -0.08 < p.x < 0.14:
            w = math.exp(-((p.x - 0.055) / 0.055) ** 2) * math.exp(-((p.z - 1.498) / 0.022) ** 2)
            p.z -= 0.0075 * w
            p.y -= 0.0040 * w

        # Subtle organic frayed hem ripple on sweater waist hem (Z in 0.90..0.97)
        if 0.895 < p.z < 0.975 and abs(p.x) < 0.24:
            w = math.exp(-((p.z - 0.930) / 0.022) ** 2)
            ripple = math.sin(p.x * 46.0 + p.y * 31.0) * 0.0035 + math.cos(p.x * 88.0) * 0.0018
            p.z += ripple * w
            p.y += ripple * 0.5 * w

    # Relax sharp raw photogrammetry nape/back-neck hairline pinch behind jaw (both sides symmetrically!)
    nape_verts = [
        v
        for v in bm.verts
        if 1.518 < v.co.z < 1.608 and v.co.y > 0.025 and 0.024 < abs(v.co.x) < 0.098
    ]
    for _ in range(10):
        new_pos = {}
        for v in nape_verts:
            nbrs = [e.other_vert(v).co for e in v.link_edges]
            if not nbrs:
                continue
            avg = sum(nbrs, mathutils.Vector((0.0, 0.0, 0.0))) / len(nbrs)
            # Stronger smooth in the core pinch zone, feathered smoothly to 0 at edges
            wz = float(smoothstep(1.518, 1.538, v.co.z) * (1.0 - smoothstep(1.588, 1.608, v.co.z)))
            wy = float(smoothstep(0.025, 0.048, v.co.y))
            wx = float(smoothstep(0.024, 0.042, abs(v.co.x)) * (1.0 - smoothstep(0.078, 0.098, abs(v.co.x))))
            f = 0.55 * wz * wy * wx
            if f > 1e-4:
                new_pos[v] = v.co.lerp(avg, f)
        for v, np_co in new_pos.items():
            v.co = np_co

    # -----------------------------------------------------------------------
    # 2. Cut clean almond-shaped 3D eye apertures & extrude fleshy eyelid rims
    # -----------------------------------------------------------------------
    eye_aperture_faces = []
    for f in bm.faces:
        if f.material_index != 0:
            continue
        c = f.calc_center_median()
        if c.y > -0.018:
            continue
        for ecx, ecz in [(+0.0322, 1.6632), (-0.0308, 1.6632)]:
            # Almond eye aperture shape: width ~20mm (rx=0.0102), height ~7.2mm (rz=0.0038)
            dx = (c.x - ecx) / 0.0102
            # Slight downward droop on outer corner for dead tired horror gaze
            dz_shift = -0.0006 * max(0.0, (c.x - ecx) * (1.0 if ecx > 0 else -1.0) / 0.010)
            dz = (c.z - (ecz + dz_shift)) / 0.0038
            # Almond equation: dx^2 + dz^2 / (1 - 0.55*dx^2) < 1
            if abs(dx) < 0.96 and (dx * dx + (dz * dz) / max(0.25, 1.0 - 0.50 * dx * dx)) < 1.0:
                eye_aperture_faces.append(f)
                break

    print(f"  [Geo] Cutting {len(eye_aperture_faces)} flat scanned sclera faces for 3D wet corneal sockets...")
    bmesh.ops.delete(bm, geom=eye_aperture_faces, context="FACES")

    # Find the newly opened eyelid boundary edge loops and extrude inward (+Y) 4.5mm to form fleshy eyelid thickness!
    lid_boundary_edges = [
        e
        for e in bm.edges
        if e.is_boundary
        and 1.652 < e.verts[0].co.z < 1.674
        and 0.016 < abs(e.verts[0].co.x) < 0.048
        and e.verts[0].co.y < -0.015
    ]
    if lid_boundary_edges:
        res = bmesh.ops.extrude_edge_only(bm, edges=lid_boundary_edges)
        ext_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        ext_faces = [g for g in res["geom"] if isinstance(g, bmesh.types.BMFace)]
        for v in ext_verts:
            # Pull inner eyelid rim back (+Y) behind eyeball front and slightly away from eye center
            ecx = +0.0322 if v.co.x > 0 else -0.0308
            v.co.y += 0.0055
            v.co.x += (v.co.x - ecx) * 0.08
            v.co.z += (v.co.z - 1.6632) * 0.12
        for f in ext_faces:
            f.material_index = 0
            f.smooth = True
        # Cap the back of each eye socket (2nd tiny ring pushed behind eyeball + contextual cap) so mesh stays watertight!
        nv_set = set(ext_verts)
        inner_edges = [e for e in res["geom"] if isinstance(e, bmesh.types.BMEdge) and e.verts[0] in nv_set and e.verts[1] in nv_set]
        if inner_edges:
            res2 = bmesh.ops.extrude_edge_only(bm, edges=inner_edges)
            ext2_verts = [g for g in res2["geom"] if isinstance(g, bmesh.types.BMVert)]
            ext2_faces = [g for g in res2["geom"] if isinstance(g, bmesh.types.BMFace)]
            for v in ext2_verts:
                v.co.y += 0.018
            for f in ext2_faces:
                f.material_index = 5  # dark interior
                f.smooth = True
                for l in f.loops:
                    l[uv_layer].uv = (0.5, 0.12)
            nv2_set = set(ext2_verts)
            back_edges = [e for e in res2["geom"] if isinstance(e, bmesh.types.BMEdge) and e.verts[0] in nv2_set and e.verts[1] in nv2_set]
            # Split into Left (+X) and Right (-X) loops before capping
            for side_fn in (lambda v: v.co.x > 0, lambda v: v.co.x <= 0):
                se = [e for e in back_edges if side_fn(e.verts[0]) and side_fn(e.verts[1])]
                if len(se) >= 3:
                    try:
                        cap = bmesh.ops.contextual_create(bm, geom=se)
                        for cf in cap.get("faces", []):
                            cf.material_index = 5
                            cf.smooth = True
                            for l in cf.loops:
                                l[uv_layer].uv = (0.5, 0.10)
                    except Exception:
                        pass

    # -----------------------------------------------------------------------
    # 3. Trace FULL commissure-to-commissure quad-loop lip seam (~44.5mm wide), open U/oval jaw, & extrude oral cavity
    # -----------------------------------------------------------------------
    best_e = None
    best_d = 1e9
    for e in bm.edges:
        c = (e.verts[0].co + e.verts[1].co) * 0.5
        if abs(c.x) < 0.006 and c.y < -0.046 and 1.591 < c.z < 1.597:
            dx = abs(e.verts[1].co.x - e.verts[0].co.x)
            dz = abs(e.verts[1].co.z - e.verts[0].co.z)
            if dx > dz * 1.8 and e.verts[0].link_loops:
                uv0 = e.verts[0].link_loops[0][uv_layer].uv
                d = abs(uv0.y - LIP_SEAM_UV_V) + abs(c.x)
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
                if abs(nxt_v.co.x) > 0.0235 or nxt_v.co.y > -0.036:
                    break
                lip_seam_edges.append(nxt_e)
                cur_e = nxt_e
                cur_v = nxt_v

    print(f"  [Geo] Splitting full quad-loop lip seam ({len(lip_seam_edges)} horizontal edges)...")
    if lip_seam_edges:
        bmesh.ops.split_edges(bm, edges=lip_seam_edges)

    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Identify the two newly opened lip boundary loops (upper vs lower lip inner rim)
    mouth_open_edges = [
        e
        for e in bm.edges
        if e.is_boundary
        and abs(e.verts[0].co.x) < 0.027
        and abs(e.verts[1].co.x) < 0.027
        and 1.586 < e.verts[0].co.z < 1.602
        and e.verts[0].co.y < -0.035
    ]

    # Classify mouth boundary vertices as upper vs lower by their adjacent face center Z relative to lip line
    upper_lip_verts = set()
    lower_lip_verts = set()
    for e in mouth_open_edges:
        if not e.link_faces:
            continue
        fz = e.link_faces[0].calc_center_median().z
        ez = 0.5 * (e.verts[0].co.z + e.verts[1].co.z)
        for v in e.verts:
            if fz >= ez:
                upper_lip_verts.add(v)
            else:
                lower_lip_verts.add(v)

    corners = upper_lip_verts & lower_lip_verts
    upper_lip_verts -= corners
    lower_lip_verts -= corners
    corner_half_w = max((abs(v.co.x) for v in corners), default=0.0222)
    print(f"  [Geo] Mouth commissure half-width: {corner_half_w*1000:.1f}mm (corners={len(corners)})")

    # Track extruded oral cavity vertices separately (classified as upper vs lower roof/floor!)
    oral_cavity_vert_objs: set[bmesh.types.BMVert] = set()
    if mouth_open_edges:
        cur_edges = mouth_open_edges
        ring_specs = [
            (0.010, 0.96, 1.00, 0.000),
            (0.024, 1.15, 1.24, -0.002),
            (0.022, 0.68, 0.72, -0.005),
        ]
        last_verts = []
        for dy, sx, sz, dz in ring_specs:
            res = bmesh.ops.extrude_edge_only(bm, edges=cur_edges)
            new_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
            new_edges = [g for g in res["geom"] if isinstance(g, bmesh.types.BMEdge)]
            new_faces = [g for g in res["geom"] if isinstance(g, bmesh.types.BMFace)]
            for v in new_verts:
                oral_cavity_vert_objs.add(v)
                v.co.y += dy
                v.co.x *= sx
                v.co.z = 1.594 + (v.co.z - 1.594) * sz + dz
            for f in new_faces:
                f.material_index = 5
                f.smooth = True
                for l in f.loops:
                    l[uv_layer].uv = (0.5, 0.14)
            nv_set = set(new_verts)
            cur_edges = [e for e in new_edges if e.verts[0] in nv_set and e.verts[1] in nv_set]
            last_verts = new_verts
        if len(last_verts) >= 3:
            try:
                cap_res = bmesh.ops.contextual_create(bm, geom=cur_edges)
                for g in cap_res.get("faces", []):
                    g.material_index = 5
                    g.smooth = True
                    for l in g.loops:
                        l[uv_layer].uv = (0.5, 0.10)
            except Exception:
                pass

    bm.normal_update()

    # Apply subtle anatomical wide U/oval resting slack jaw part (~5.0 deg) with full chin follow-through!
    jaw_rest_angle = math.radians(5.0)
    rot_jaw_rest = mathutils.Matrix.Rotation(+jaw_rest_angle, 3, "X")

    bm.verts.ensure_lookup_table()

    def bfs_lip_side(seeds: set[bmesh.types.BMVert], max_hops: int = 5) -> dict[int, int]:
        dist = {v.index: 0 for v in seeds}
        q = deque(seeds)
        while q:
            cur = q.popleft()
            d = dist[cur.index]
            if d >= max_hops:
                continue
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in dist and o not in corners:
                    dist[o.index] = d + 1
                    q.append(o)
        return dist

    d_upper = bfs_lip_side(upper_lip_verts, max_hops=5)
    d_lower = bfs_lip_side(lower_lip_verts, max_hops=5)

    upper_zone_indices: set[int] = set()
    lower_zone_indices: set[int] = set()
    corner_indices: set[int] = {v.index for v in corners}
    oral_indices: set[int] = {v.index for v in oral_cavity_vert_objs}
    for v in bm.verts:
        if v.index in corner_indices:
            continue
        du = d_upper.get(v.index, 999)
        dl = d_lower.get(v.index, 999)
        if du < dl:
            upper_zone_indices.add(v.index)
        elif dl < du:
            lower_zone_indices.add(v.index)

    hw_lip = max(corner_half_w - 0.0004, 0.020)
    for v in bm.verts:
        if v.index in corner_indices:
            continue
        p = v.co
        # Broad U/oval plateau profile (flat across central 65% of mouth, curves cleanly to 0 at commissures!)
        u_m = min(1.0, abs(p.x) / hw_lip)
        oval_u = (1.0 - (u_m ** 2.6)) ** 0.72
        if v.index in upper_zone_indices and abs(p.x) < corner_half_w and p.y < -0.025:
            w = oval_u * max(0.0, 1.0 - d_upper.get(v.index, 5) / 5.0)
            p.z += 0.0018 * w
            p.y -= 0.0009 * w
        if v.index not in upper_zone_indices and 1.500 < p.z < 1.600 and p.y < 0.026:
            # Full mandible & chin rotate smoothly together with lower lip!
            lip_band = float(smoothstep(1.576, 1.592, p.z))
            chin_wx = float(1.0 - smoothstep(0.038, 0.076, abs(p.x)))
            wx = oval_u * lip_band + chin_wx * (1.0 - lip_band)
            wz = float(smoothstep(1.502, 1.538, p.z) * (1.0 - smoothstep(1.591, 1.600, p.z)))
            if v.index in lower_zone_indices:
                wz = max(wz, 0.98)
                wx = oval_u
            elif v.index in oral_indices:
                wx = oval_u
            wy = float(1.0 - smoothstep(-0.018, 0.026, p.y))
            w = wz * wx * wy
            if w > 1e-4:
                asym = 1.0 + 0.09 * np.clip(p.x / 0.03, -1.0, 1.0)
                rel = p - TMJ_PIVOT
                rotated = TMJ_PIVOT + (rot_jaw_rest @ rel)
                p.x = p.x + (rotated.x - p.x) * w * asym
                p.y = p.y + (rotated.y - p.y) * w * asym
                p.z = p.z + (rotated.z - p.z) * w * asym

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(m)
    bm.free()
    m.update()

    return {
        "upper_zone_indices": upper_zone_indices,
        "lower_zone_indices": lower_zone_indices,
        "corner_indices": corner_indices,
        "oral_indices": oral_indices,
        "corner_half_w": corner_half_w,
    }


def build_wet_corneal_eyeballs(mat_eye: bpy.types.Material) -> bpy.types.Object:
    """Build two anatomical 3D wet eyeballs with corneal front bulge seated in the eye sockets."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    for side, center, gaze_yaw in [
        ("L", EYE_L_CENTER, math.radians(-2.5)),   # Subtle unsettling asymmetric gaze
        ("R", EYE_R_CENTER, math.radians(+3.5)),
    ]:
        # Create UV sphere oriented so pole faces -Y (front corneal center)
        sub_bm = bmesh.new()
        bmesh.ops.create_uvsphere(sub_bm, u_segments=28, v_segments=18, radius=EYE_RADIUS)
        # Rotate +Z pole to -Y (+90 deg around X)
        rot_front = mathutils.Matrix.Rotation(math.radians(90.0), 4, "X")
        bmesh.ops.transform(sub_bm, matrix=rot_front, verts=sub_bm.verts)

        # Add subtle anatomical corneal bulge on front (-Y)
        for v in sub_bm.verts:
            if v.co.y < -EYE_RADIUS * 0.72:
                front_t = (-v.co.y - EYE_RADIUS * 0.72) / (EYE_RADIUS * 0.28)
                v.co.y -= 0.0014 * (front_t ** 1.4)

        # Assign planar polar front UV before moving to socket!
        sub_uv = sub_bm.loops.layers.uv.new("UVMap")
        for f in sub_bm.faces:
            f.smooth = True
            for l in f.loops:
                p = l.vert.co
                # Front projection mapping iris at center (0.5, 0.5)
                if p.y < 0.0:
                    u = 0.5 + (p.x / (EYE_RADIUS * 1.15)) * 0.45
                    v_coord = 0.5 + (p.z / (EYE_RADIUS * 1.15)) * 0.45
                else:
                    # Back of eyeball maps safely to outer sclera edge
                    ang = math.atan2(p.z, p.x)
                    u = 0.5 + math.cos(ang) * 0.46
                    v_coord = 0.5 + math.sin(ang) * 0.46
                l[sub_uv].uv = (float(np.clip(u, 0.02, 0.98)), float(np.clip(v_coord, 0.02, 0.98)))

        # Apply slight gaze rotation and place in orbital socket
        rot_gaze = mathutils.Matrix.Rotation(gaze_yaw, 4, "Z") @ mathutils.Matrix.Rotation(math.radians(-2.0), 4, "X")
        bmesh.ops.transform(sub_bm, matrix=mathutils.Matrix.Translation(center) @ rot_gaze, verts=sub_bm.verts)

        # Merge into combined eye bmesh
        tmp_mesh = bpy.data.meshes.new("_tmp_eye")
        sub_bm.to_mesh(tmp_mesh)
        sub_bm.free()
        bm.from_mesh(tmp_mesh)
        bpy.data.meshes.remove(tmp_mesh)

    eye_mesh = bpy.data.meshes.new("Hero_Eye_CorneaMesh")
    bm.to_mesh(eye_mesh)
    bm.free()
    eye_mesh.materials.append(mat_eye)
    for p in eye_mesh.polygons:
        p.use_smooth = True

    eye_obj = bpy.data.objects.new("Hero_Eye_Cornea", eye_mesh)
    bpy.context.scene.collection.objects.link(eye_obj)
    print(f"  [Geo] Built 3D wet corneal eyeballs: {sum(len(p.vertices)-2 for p in eye_mesh.polygons):,} tris")
    return eye_obj


def build_dental_arches_and_tongue(mat_teeth: bpy.types.Material) -> tuple[bpy.types.Object, set[int]]:
    """Build sculpted upper & lower stained dental arches (gums + individual teeth) and recessed tongue.

    Returns (teeth_obj, lower_arch_vert_indices) so FACS jawOpen moves lower teeth + tongue in lockstep!
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    lower_vert_markers: list[bool] = []  # track which vertices belong to lower jaw!

    def add_arch(is_upper: bool, z_base: float, y_front: float, arch_rx: float, arch_ry: float, jaw_tilt_rad: float) -> None:
        sub = bmesh.new()
        sub_uv = sub.loops.layers.uv.new("UVMap")

        # 1. Horseshoe gum ridge (18 arc segments x 8 cross-section rings)
        n_arc = 18
        n_ring = 8
        gum_rings = []
        for i in range(n_arc + 1):
            t = i / n_arc
            ang = math.radians(-82.0 + t * 164.0)  # -82..+82 deg around horseshoe
            cx = math.sin(ang) * arch_rx
            cy = y_front + (1.0 - math.cos(ang)) * arch_ry
            nx = math.sin(ang)
            ny = -math.cos(ang)
            ring = []
            for j in range(n_ring):
                phi = 2.0 * math.pi * j / n_ring
                rad_out = 0.0042 * math.cos(phi)
                rad_z = 0.0052 * math.sin(phi)
                vx = cx + nx * rad_out
                vy = cy + ny * rad_out
                vz = z_base + (0.0045 if is_upper else -0.0045) + rad_z
                ring.append(sub.verts.new((vx, vy, vz)))
            gum_rings.append(ring)
        for i in range(n_arc):
            for j in range(n_ring):
                jn = (j + 1) % n_ring
                f = sub.faces.new((gum_rings[i][j], gum_rings[i + 1][j], gum_rings[i + 1][jn], gum_rings[i][jn]))
                f.smooth = True
                for l in f.loops:
                    l[sub_uv].uv = (0.1 + 0.8 * (i / n_arc), 0.48)

        # 2. 10 Individual sculpted teeth along the arch (central/lateral incisors, canines, premolars, molars)
        n_teeth = 10
        for ti in range(n_teeth):
            u_t = (ti + 0.5) / n_teeth
            ang = math.radians(-68.0 + u_t * 136.0)
            # Central incisors slightly wider & longer, canines pointed, slight horror crookedness
            dist_center = abs(ti - (n_teeth - 1) / 2.0)
            w_tooth = 0.0056 if dist_center < 1.2 else (0.0048 if dist_center < 2.2 else 0.0052)
            h_tooth = 0.0084 if (is_upper and dist_center < 1.2) else (0.0076 if dist_center < 2.6 else 0.0068)
            if not is_upper:
                w_tooth *= 0.90
                h_tooth *= 0.94
            d_tooth = 0.0038

            # Slight organic horror irregularity (mild tilt/wear)
            jitter_z = math.sin(ti * 3.7 + (0.0 if is_upper else 2.1)) * 0.0006
            jitter_tilt = math.cos(ti * 5.1) * math.radians(4.0)

            cx = math.sin(ang) * arch_rx
            cy = y_front + (1.0 - math.cos(ang)) * arch_ry
            cz = z_base + (-h_tooth * 0.36 if is_upper else +h_tooth * 0.36) + jitter_z

            tb = bmesh.new()
            bmesh.ops.create_icosphere(tb, subdivisions=2, radius=1.0)
            for v in tb.verts:
                # Sculpt realistic flat-chiseled human incisor/canine crown (NOT spiky needle pegs!)
                x, y, z = v.co.x, v.co.y, v.co.z
                tip_t = (-z if is_upper else z) * 0.5 + 0.5
                y_scale = d_tooth * (1.0 - 0.50 * tip_t)
                # Flatten front/back and widen incisor biting edge so teeth look like real human teeth!
                is_canine = (1.8 < dist_center < 2.7)
                edge_width = 0.72 if is_canine else 0.94
                x_scale = w_tooth * 0.48 * (edge_width + (1.0 - edge_width) * (1.0 - tip_t))
                canine_extra = 1.12 if is_canine else 1.0
                z_scale = h_tooth * 0.54 * canine_extra
                # Slightly square off incisor tips
                z_sq = z * (0.92 if (not is_canine and tip_t > 0.7) else 1.0)
                v.co = mathutils.Vector((x * x_scale, y * y_scale, z_sq * z_scale))

            # Orient tooth outward along arch normal
            rot = mathutils.Matrix.Rotation(-ang, 4, "Z") @ mathutils.Matrix.Rotation(jitter_tilt, 4, "Y")
            bmesh.ops.transform(tb, matrix=mathutils.Matrix.Translation((cx, cy, cz)) @ rot, verts=tb.verts)

            # Copy into arch sub-bmesh with tooth enamel UVs (v in [0.64, 0.96])
            t_uv = tb.loops.layers.uv.new("UVMap")
            for f in tb.faces:
                f.smooth = True
                for l in f.loops:
                    lz = l.vert.co.z - cz
                    # Gumline maps to v=0.63, biting tip maps to v=0.96
                    tv = 0.63 + 0.33 * np.clip((-lz / h_tooth + 0.5) if is_upper else (lz / h_tooth + 0.5), 0.0, 1.0)
                    tu = np.clip((ti + 0.5 + (l.vert.co.x - cx) / max(w_tooth, 0.002) * 0.45) / n_teeth, 0.02, 0.98)
                    l[t_uv].uv = (float(tu), float(tv))

            tmp = bpy.data.meshes.new("_tmp_tooth")
            tb.to_mesh(tmp)
            tb.free()
            sub.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)

        # If lower jaw, also add recessed dark wet tongue sitting deeper inside lower arch
        if not is_upper:
            tgb = bmesh.new()
            bmesh.ops.create_uvsphere(tgb, u_segments=14, v_segments=10, radius=1.0)
            tgb_uv = tgb.loops.layers.uv.new("UVMap")
            for v in tgb.verts:
                v.co = mathutils.Vector((v.co.x * 0.013, v.co.y * 0.019 + y_front + 0.029, v.co.z * 0.0045 + z_base - 0.002))
            for f in tgb.faces:
                f.smooth = True
                for l in f.loops:
                    l[tgb_uv].uv = (0.5, 0.16)
            tmp = bpy.data.meshes.new("_tmp_tongue")
            tgb.to_mesh(tmp)
            tgb.free()
            sub.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)

        # Apply resting jaw rotation to lower arch
        if jaw_tilt_rad != 0.0:
            rot_m = mathutils.Matrix.Rotation(jaw_tilt_rad, 3, "X")
            for v in sub.verts:
                v.co = TMJ_PIVOT + (rot_m @ (v.co - TMJ_PIVOT))

        prev_n = len(bm.verts)
        tmp = bpy.data.meshes.new("_tmp_arch")
        sub.to_mesh(tmp)
        sub.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
        added = len(bm.verts) - prev_n
        lower_vert_markers.extend([not is_upper] * added)

    # Upper arch tucked cleanly right behind upper lip so snarling upper incisors & canines catch flashlight!
    add_arch(is_upper=True, z_base=1.5972, y_front=-0.0480, arch_rx=0.0208, arch_ry=0.022, jaw_tilt_rad=0.0)
    # Lower arch positioned right behind lower lip vermilion so jawOpen clearly exposes lower stained teeth too!
    add_arch(is_upper=False, z_base=1.5922, y_front=-0.0468, arch_rx=0.0192, arch_ry=0.020, jaw_tilt_rad=math.radians(5.0))

    teeth_mesh = bpy.data.meshes.new("Hero_TeethMesh")
    bm.to_mesh(teeth_mesh)
    bm.free()
    teeth_mesh.materials.append(mat_teeth)
    for p in teeth_mesh.polygons:
        p.use_smooth = True

    teeth_obj = bpy.data.objects.new("Hero_Teeth", teeth_mesh)
    bpy.context.scene.collection.objects.link(teeth_obj)
    lower_indices = {i for i, is_low in enumerate(lower_vert_markers) if is_low}
    print(
        f"  [Geo] Built sculpted upper+lower dental arches & tongue: "
        f"{sum(len(p.vertices)-2 for p in teeth_mesh.polygons):,} tris (lower verts={len(lower_indices)})"
    )
    return teeth_obj, lower_indices


# ---------------------------------------------------------------------------
# Step 3: Author All 16 Exact FACS Morph Targets (Vertex-Level Shape Keys)
# ---------------------------------------------------------------------------


def author_16_facs_shape_keys(
    body_obj: bpy.types.Object,
    teeth_obj: bpy.types.Object,
    eye_obj: bpy.types.Object,
    mouth_meta: dict[str, Any],
    lower_teeth_indices: set[int],
) -> None:
    """Author all 16 exact FACS shape keys across body, teeth, and eye meshes."""
    upper_lip_idx: set[int] = mouth_meta["upper_zone_indices"]
    lower_lip_idx: set[int] = mouth_meta["lower_zone_indices"]
    corner_idx: set[int] = mouth_meta.get("corner_indices", set())
    oral_idx: set[int] = mouth_meta.get("oral_indices", set())
    corner_hw: float = float(mouth_meta.get("corner_half_w", 0.0215))

    # Ensure Basis shape key on all 3 meshes
    for ob in (body_obj, teeth_obj, eye_obj):
        ob.shape_key_clear()
        ob.shape_key_add(name="Basis", from_mix=False)

    body_base = np.array([v.co for v in body_obj.data.vertices], dtype=np.float64)
    teeth_base = np.array([v.co for v in teeth_obj.data.vertices], dtype=np.float64)
    eye_base = np.array([v.co for v in eye_obj.data.vertices], dtype=np.float64)

    # Precompute head twitch rotation matrix (subtle unsettling involuntary cranial roll+yaw)
    twitch_pivot = mathutils.Vector((0.0, 0.015, 1.565))
    twitch_rot = (
        mathutils.Matrix.Rotation(math.radians(5.8), 3, "Y")
        @ mathutils.Matrix.Rotation(math.radians(3.4), 3, "Z")
        @ mathutils.Matrix.Rotation(math.radians(-2.2), 3, "X")
    )
    jaw_open_rot = mathutils.Matrix.Rotation(math.radians(17.0), 3, "X")
    jaw_open_teeth_rot = mathutils.Matrix.Rotation(math.radians(14.8), 3, "X")
    frown_jaw_rot = mathutils.Matrix.Rotation(math.radians(9.0), 3, "X")

    def make_body_deltas(name: str) -> np.ndarray:
        d = np.zeros_like(body_base)
        x = body_base[:, 0]
        y = body_base[:, 1]
        z = body_base[:, 2]

        # Only operate on head/neck verts (z > 1.48)
        head_mask = z > 1.48

        if name in ("blink_L", "blink_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            ecx = 0.0322 * sgn if sgn > 0 else -0.0308
            ecz = 1.6632
            # Upper eyelid drops ~7.2mm over eyeball surface (curving slightly forward -Y so zero cornea clip!)
            m = head_mask & (y < -0.014) & (z > ecz - 0.001) & (z < ecz + 0.018) & (np.abs(x - ecx) < 0.019)
            wx = np.exp(-((x[m] - ecx) / 0.0105) ** 2)
            wz = np.exp(-((z[m] - (ecz + 0.0045)) / 0.0065) ** 2)
            w = wx * wz
            d[m, 2] = -0.0078 * w
            d[m, 1] = -0.0028 * w  # Arc around front corneal bulge!
            # Subtle lower lid lift (+1.4mm)
            ml = head_mask & (y < -0.014) & (z <= ecz - 0.001) & (z > ecz - 0.012) & (np.abs(x - ecx) < 0.018)
            wl = np.exp(-((x[ml] - ecx) / 0.010) ** 2) * np.exp(-((z[ml] - (ecz - 0.0042)) / 0.0045) ** 2)
            d[ml, 2] = +0.0016 * wl
            d[ml, 1] = -0.0008 * wl

        elif name in ("eyeWide_L", "eyeWide_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            ecx = 0.0322 * sgn if sgn > 0 else -0.0308
            ecz = 1.6632
            m = head_mask & (y < -0.014) & (z > ecz + 0.0005) & (z < ecz + 0.024) & (np.abs(x - ecx) < 0.022)
            w = np.exp(-((x[m] - ecx) / 0.012) ** 2) * np.exp(-((z[m] - (ecz + 0.006)) / 0.008) ** 2)
            d[m, 2] = +0.0048 * w
            d[m, 1] = +0.0015 * w

        elif name in ("browDown_L", "browDown_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            ecx = 0.028 * sgn
            m = head_mask & (y < -0.012) & (z > 1.664) & (z < 1.725) & (x * sgn > -0.005) & (x * sgn < 0.068)
            w = np.exp(-((x[m] - ecx) / 0.022) ** 2) * np.exp(-((z[m] - 1.686) / 0.016) ** 2)
            d[m, 2] = -0.0072 * w
            d[m, 0] = -sgn * 0.0036 * w  # Furrow inward toward glabella
            d[m, 1] = -0.0026 * w        # Heavy predatory brow overhang

        elif name == "browInnerUp":
            m = head_mask & (y < -0.012) & (z > 1.668) & (z < 1.730) & (np.abs(x) < 0.036)
            w = np.exp(-(x[m] / 0.018) ** 2) * np.exp(-((z[m] - 1.688) / 0.016) ** 2)
            d[m, 2] = +0.0075 * w
            d[m, 1] = -0.0015 * w

        elif name in ("noseSneer_L", "noseSneer_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            m = head_mask & (y < -0.018) & (z > 1.592) & (z < 1.665) & (x * sgn > 0.002) & (x * sgn < 0.048)
            w = np.exp(-((x[m] - 0.019 * sgn) / 0.015) ** 2) * np.exp(-((z[m] - 1.622) / 0.018) ** 2)
            # Exclude lower lip vertices
            for idx in np.where(m)[0]:
                if idx in lower_lip_idx:
                    continue
                wi = float(
                    math.exp(-((x[idx] - 0.019 * sgn) / 0.015) ** 2)
                    * math.exp(-((z[idx] - 1.622) / 0.018) ** 2)
                )
                d[idx, 2] = +0.0068 * wi
                d[idx, 1] = -0.0022 * wi
                d[idx, 0] = +sgn * 0.0018 * wi

        elif name in ("cheekSquint_L", "cheekSquint_R"):
            sgn = 1.0 if name.endswith("_L") else -1.0
            m = head_mask & (y < -0.008) & (z > 1.605) & (z < 1.665) & (x * sgn > 0.012) & (x * sgn < 0.070)
            w = np.exp(-((x[m] - 0.038 * sgn) / 0.020) ** 2) * np.exp(-((z[m] - 1.640) / 0.016) ** 2)
            d[m, 2] = +0.0052 * w
            d[m, 1] = -0.0032 * w
            d[m, 0] = +sgn * 0.0020 * w

        elif name == "jawOpen":
            # Rotate ENTIRE mandible + chin + lower lip + lower oral cavity cleanly around TMJ in a wide anatomical U/oval!
            hw = max(corner_hw - 0.0004, 0.020)
            for idx in np.where(head_mask & (z < 1.602) & (y < 0.030))[0]:
                if idx in upper_lip_idx or idx in corner_idx:
                    continue
                pz = z[idx]
                px = x[idx]
                py = y[idx]
                u_m = min(1.0, abs(px) / hw)
                # Broad U-shaped plateau curve across central mouth width (never narrow vertical V-pinch!)
                oval_u = (1.0 - (u_m ** 2.6)) ** 0.72
                lip_band = float(smoothstep(1.576, 1.592, pz))
                # Entire mandible & chin drop smoothly together (broad wx across jaw/masseter!)
                chin_wx = float(1.0 - smoothstep(0.038, 0.078, abs(px)))
                wx = oval_u * lip_band + chin_wx * (1.0 - lip_band)
                # Full 1.0 weight over chin (z=1.538..1.588), tapering cleanly into submental neck (1.498..1.538)
                wz = float(smoothstep(1.498, 1.538, pz) * (1.0 - smoothstep(1.591, 1.600, pz)))
                if idx in lower_lip_idx:
                    wz = 1.0
                    wx = oval_u
                elif idx in oral_idx:
                    wx = oval_u
                wy = float(1.0 - smoothstep(-0.016, 0.030, py))
                w = wz * wx * wy
                if w > 1e-4:
                    rel = mathutils.Vector((px, py, pz)) - TMJ_PIVOT
                    rot_p = TMJ_PIVOT + (jaw_open_rot @ rel)
                    d[idx, 0] = (rot_p.x - px) * w
                    d[idx, 1] = (rot_p.y - py) * w
                    d[idx, 2] = (rot_p.z - pz) * w

        elif name == "mouthSnarl":
            # Wide anatomical upper-lip & alae snarl lift + slight outward corner flare (NEVER pinching corners inward!)
            hw = max(corner_hw - 0.0004, 0.020)
            for idx in np.where(head_mask & (z > 1.565) & (z < 1.646) & (y < -0.012) & (np.abs(x) < 0.056))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                u_m = min(1.0, abs(px) / hw)
                oval_u = (1.0 - (u_m ** 2.4)) ** 0.72
                # Slight outward lateral flare at mouth corners & cheeks (widens snarl naturally!)
                w_corner_flare = math.exp(-((abs(px) - hw) / 0.014) ** 2) * math.exp(-((pz - 1.595) / 0.015) ** 2)
                if idx in corner_idx:
                    d[idx, 0] = (1.0 if px >= 0 else -1.0) * 0.0022
                    d[idx, 1] = +0.0012
                    continue
                if idx in upper_lip_idx or (pz >= 1.5935 and idx not in lower_lip_idx and idx not in oral_idx):
                    wx = oval_u if abs(px) < hw else 0.0
                    # Nasolabial & alae flare on either side of nose
                    w_alae = math.exp(-((abs(px) - 0.018) / 0.015) ** 2) * math.exp(-((pz - 1.615) / 0.016) ** 2)
                    wz = math.exp(-((pz - 1.600) / 0.015) ** 2)
                    w = max(wx * wz, w_alae * 0.55)
                    if idx in upper_lip_idx:
                        w = max(w, 0.95 * oval_u)
                    d[idx, 2] = +0.0086 * w
                    d[idx, 1] = -0.0038 * w
                    d[idx, 0] = (1.0 if px >= 0 else -1.0) * (0.0024 * w_alae + 0.0024 * w_corner_flare)
                elif idx in lower_lip_idx or (pz < 1.5935 and pz > 1.570 and idx not in oral_idx):
                    wz = math.exp(-((pz - 1.584) / 0.013) ** 2)
                    w = oval_u * wz
                    d[idx, 2] = -0.0030 * w
                    d[idx, 1] = -0.0020 * w
                    d[idx, 0] = (1.0 if px >= 0 else -1.0) * 0.0022 * w_corner_flare

        elif name == "mouthOpenFrown":
            # Agonized slack open frown: corners dragged strongly down + moderate jaw drop
            for idx in np.where(head_mask & (z < 1.615) & (y < 0.020))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                # Mouth corner depression
                if abs(px) > 0.010 and abs(px) < 0.048 and 1.572 < pz < 1.612 and py < -0.025:
                    wc = math.exp(-((abs(px) - 0.024) / 0.012) ** 2) * math.exp(-((pz - 1.594) / 0.014) ** 2)
                    d[idx, 2] -= 0.0085 * wc
                    d[idx, 1] += 0.0020 * wc
                if idx not in upper_lip_idx and pz < 1.602:
                    wz = float(smoothstep(1.520, 1.562, pz) * (1.0 - smoothstep(1.590, 1.602, pz)))
                    if idx in lower_lip_idx:
                        wz = 0.95
                    w = wz * float(1.0 - smoothstep(0.030, 0.068, abs(px))) * float(1.0 - smoothstep(-0.025, 0.020, py))
                    if w > 1e-4:
                        rel = mathutils.Vector((px, py, pz)) - TMJ_PIVOT
                        rot_p = TMJ_PIVOT + (frown_jaw_rot @ rel)
                        d[idx, 0] += (rot_p.x - px) * w
                        d[idx, 1] += (rot_p.y - py) * w
                        d[idx, 2] += (rot_p.z - pz) * w

        elif name == "painWince":
            # Asymmetric flinch: brow slams down, eyes squint shut, left cheek/lip grimace back
            for idx in np.where(head_mask & (y < -0.005) & (z > 1.565) & (z < 1.725))[0]:
                px, py, pz = x[idx], y[idx], z[idx]
                asym = 1.18 if px >= 0 else 0.84
                # Brow crush
                if pz > 1.665:
                    wb = math.exp(-((abs(px) - 0.026) / 0.024) ** 2) * math.exp(-((pz - 1.682) / 0.018) ** 2)
                    d[idx, 2] -= 0.0062 * wb * asym
                    d[idx, 0] -= (1.0 if px >= 0 else -1.0) * 0.0028 * wb
                # Cheek & mouth grimace pull outward/back
                if 1.575 < pz < 1.655:
                    wm = math.exp(-((abs(px) - 0.032) / 0.022) ** 2) * math.exp(-((pz - 1.612) / 0.028) ** 2)
                    d[idx, 0] += (1.0 if px >= 0 else -1.0) * 0.0052 * wm * asym
                    d[idx, 1] += 0.0032 * wm * asym
                    d[idx, 2] += 0.0035 * wm * asym

        elif name == "headTwitchOffset":
            # Unsettling neurological head roll+yaw twitch from neck base upward
            for idx in np.where(z > 1.515)[0]:
                w = float(smoothstep(1.518, 1.585, z[idx]))
                if w > 1e-4:
                    rel = mathutils.Vector((x[idx], y[idx], z[idx])) - twitch_pivot
                    rot_p = twitch_pivot + (twitch_rot @ rel)
                    d[idx, 0] = (rot_p.x - x[idx]) * w
                    d[idx, 1] = (rot_p.y - y[idx]) * w
                    d[idx, 2] = (rot_p.z - z[idx]) * w

        return d

    for fname in FACS_NAMES:
        # 1. Body mesh shape key
        sk_body = body_obj.shape_key_add(name=fname, from_mix=False)
        deltas = make_body_deltas(fname)
        new_co = (body_base + deltas).astype(np.float32)
        sk_body.data.foreach_set("co", new_co.ravel())

        # 2. Teeth mesh shape key (synced jawOpen, mouthOpenFrown, headTwitchOffset)
        sk_teeth = teeth_obj.shape_key_add(name=fname, from_mix=False)
        t_new = teeth_base.copy()
        if fname == "jawOpen":
            for idx in lower_teeth_indices:
                rel = mathutils.Vector(teeth_base[idx]) - TMJ_PIVOT
                t_new[idx] = np.array(TMJ_PIVOT + (jaw_open_teeth_rot @ rel))
        elif fname == "mouthOpenFrown":
            for idx in lower_teeth_indices:
                rel = mathutils.Vector(teeth_base[idx]) - TMJ_PIVOT
                t_new[idx] = np.array(TMJ_PIVOT + (frown_jaw_rot @ rel))
        elif fname == "headTwitchOffset":
            for idx in range(len(teeth_base)):
                rel = mathutils.Vector(teeth_base[idx]) - twitch_pivot
                t_new[idx] = np.array(twitch_pivot + (twitch_rot @ rel))
        sk_teeth.data.foreach_set("co", t_new.astype(np.float32).ravel())

        # 3. Eye cornea mesh shape key (synced headTwitchOffset)
        sk_eye = eye_obj.shape_key_add(name=fname, from_mix=False)
        e_new = eye_base.copy()
        if fname == "headTwitchOffset":
            for idx in range(len(eye_base)):
                rel = mathutils.Vector(eye_base[idx]) - twitch_pivot
                e_new[idx] = np.array(twitch_pivot + (twitch_rot @ rel))
        sk_eye.data.foreach_set("co", e_new.astype(np.float32).ravel())

    print(f"  [FACS] Authored all {len(FACS_NAMES)} exact FACS shape keys across Body, Teeth & Eyes.")


# ---------------------------------------------------------------------------
# Step 4: Exact 31-Bone cmu_mb Rig Fitted to Ten24 + Polished Skin Weights + 10 Mocap Clips
# ---------------------------------------------------------------------------


def build_cmu_mb_rig_for_ten24() -> bpy.types.Object:
    """Create the exact 31-bone cmu_mb armature fitted precisely inside Ten24's A-pose joints."""
    arm_data = bpy.data.armatures.new("Hero_RigData")
    arm_obj = bpy.data.objects.new("Hero_Rig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    arm_obj.select_set(True)

    # Exact joint coordinates measured directly from Ten24 SubD2 slices (1.78m, facing -Y)
    # (name, parent, head, tail)
    bone_defs: list[tuple[str, str | None, tuple[float, float, float], tuple[float, float, float]]] = [
        ("Hips", None, (0.000, 0.045, 0.960), (0.000, 0.045, 1.050)),
        ("LowerBack", "Hips", (0.000, 0.045, 1.050), (0.000, 0.045, 1.180)),
        ("Spine", "LowerBack", (0.000, 0.045, 1.180), (0.000, 0.048, 1.325)),
        ("Spine1", "Spine", (0.000, 0.048, 1.325), (0.000, 0.060, 1.475)),
        ("Neck", "Spine1", (0.000, 0.056, 1.495), (0.000, 0.048, 1.545)),
        ("Neck1", "Neck", (0.000, 0.048, 1.545), (0.000, 0.036, 1.595)),
        ("Head", "Neck1", (0.000, 0.036, 1.595), (0.000, 0.025, 1.725)),

        # Left Arm (+X) following Ten24's measured A-pose arm centerline (glenohumeral center Z=1.385)
        ("LeftShoulder", "Spine1", (+0.032, 0.062, 1.425), (+0.180, 0.082, 1.385)),
        ("LeftArm", "LeftShoulder", (+0.180, 0.082, 1.385), (+0.295, 0.062, 1.215)),
        ("LeftForeArm", "LeftArm", (+0.295, 0.062, 1.215), (+0.382, -0.068, 1.045)),
        ("LeftHand", "LeftForeArm", (+0.382, -0.068, 1.045), (+0.408, -0.105, 0.992)),
        ("LeftFingerBase", "LeftHand", (+0.408, -0.105, 0.992), (+0.422, -0.128, 0.945)),
        ("LeftHandFinger1", "LeftFingerBase", (+0.422, -0.128, 0.945), (+0.424, -0.145, 0.885)),
        ("LThumb", "LeftHand", (+0.386, -0.108, 1.005), (+0.388, -0.170, 0.922)),

        # Right Arm (-X)
        ("RightShoulder", "Spine1", (-0.032, 0.062, 1.425), (-0.180, 0.088, 1.385)),
        ("RightArm", "RightShoulder", (-0.180, 0.088, 1.385), (-0.298, 0.075, 1.200)),
        ("RightForeArm", "RightArm", (-0.298, 0.075, 1.200), (-0.382, -0.072, 1.025)),
        ("RightHand", "RightForeArm", (-0.382, -0.072, 1.025), (-0.405, -0.102, 0.975)),
        ("RightFingerBase", "RightHand", (-0.405, -0.102, 0.975), (-0.420, -0.118, 0.930)),
        ("RightHandFinger1", "RightFingerBase", (-0.420, -0.118, 0.930), (-0.426, -0.132, 0.875)),
        ("RThumb", "RightHand", (-0.382, -0.112, 0.988), (-0.382, -0.172, 0.905)),

        # Left Leg (+X)
        ("LHipJoint", "Hips", (0.000, 0.045, 0.960), (+0.112, 0.040, 0.915)),
        ("LeftUpLeg", "LHipJoint", (+0.112, 0.040, 0.915), (+0.118, 0.095, 0.485)),
        ("LeftLeg", "LeftUpLeg", (+0.118, 0.095, 0.485), (+0.160, 0.065, 0.092)),
        ("LeftFoot", "LeftLeg", (+0.160, 0.065, 0.092), (+0.195, -0.045, 0.038)),
        ("LeftToeBase", "LeftFoot", (+0.195, -0.045, 0.038), (+0.212, -0.138, 0.020)),

        # Right Leg (-X)
        ("RHipJoint", "Hips", (0.000, 0.045, 0.960), (-0.112, 0.040, 0.915)),
        ("RightUpLeg", "RHipJoint", (-0.112, 0.040, 0.915), (-0.118, 0.092, 0.485)),
        ("RightLeg", "RightUpLeg", (-0.118, 0.092, 0.485), (-0.150, 0.065, 0.092)),
        ("RightFoot", "RightLeg", (-0.150, 0.065, 0.092), (-0.185, -0.042, 0.038)),
        ("RightToeBase", "RightFoot", (-0.185, -0.042, 0.038), (-0.205, -0.132, 0.020)),
    ]

    with bpy.context.temp_override(object=arm_obj, active_object=arm_obj, selected_objects=[arm_obj]):
        bpy.ops.object.mode_set(mode="EDIT")
        ebones = arm_data.edit_bones
        created: dict[str, bpy.types.EditBone] = {}
        for name, parent, head, tail in bone_defs:
            eb = ebones.new(name)
            eb.head = mathutils.Vector(head)
            eb.tail = mathutils.Vector(tail)
            eb.use_deform = True
            if parent is not None:
                eb.parent = created[parent]
                eb.use_connect = (eb.head - eb.parent.tail).length < 1e-4
            # Align bone roll consistently so local +Z points roughly forward (-Y) on torso/legs and up (+Z) on arms
            if name in ("LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftFingerBase", "LeftHandFinger1", "LThumb",
                        "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightFingerBase", "RightHandFinger1", "RThumb"):
                eb.align_roll(mathutils.Vector((0.0, 0.0, 1.0)))
            elif "Foot" in name or "Toe" in name:
                eb.align_roll(mathutils.Vector((0.0, 0.0, 1.0)))
            else:
                eb.align_roll(mathutils.Vector((0.0, -1.0, 0.0)))
            created[name] = eb
        bpy.ops.object.mode_set(mode="OBJECT")

    print(f"  [Rig] Built 31-bone cmu_mb armature fitted to Ten24 A-pose.")
    return arm_obj


def bind_watertight_bone_heat(arm_obj: bpy.types.Object, body_obj: bpy.types.Object) -> None:
    """Run Blender Biharmonic Bone Heat on the clean watertight mesh BEFORE eye/mouth cuts."""
    for bname in ("LHipJoint", "RHipJoint"):
        arm_obj.data.bones[bname].use_deform = False

    bpy.ops.object.select_all(action="DESELECT")
    body_obj.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    with bpy.context.temp_override(
        object=arm_obj,
        active_object=arm_obj,
        selected_objects=[body_obj, arm_obj],
        selected_editable_objects=[body_obj, arm_obj],
    ):
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    for bname in ("LHipJoint", "RHipJoint"):
        arm_obj.data.bones[bname].use_deform = True
        if bname not in body_obj.vertex_groups:
            body_obj.vertex_groups.new(name=bname)

    m = body_obj.data
    weighted = sum(1 for v in m.vertices if sum(g.weight for g in v.groups) > 1e-3)
    print(f"  [Skin] Watertight Bone Heat bound: {weighted:,}/{len(m.vertices):,} vertices solved.")


def polish_skin_weights(
    arm_obj: bpy.types.Object,
    body_obj: bpy.types.Object,
    teeth_obj: bpy.types.Object,
    eye_obj: bpy.types.Object,
) -> None:
    """Bind rigid head attachments (eyes/teeth), guard armpits/ribcage, lock cranial zone, smooth & normalize."""
    # 1. Rigid 100% Head-bone weighting for Eyes & Teeth
    for rigid_obj in (eye_obj, teeth_obj):
        rigid_obj.parent = arm_obj
        mod = rigid_obj.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
        vg = rigid_obj.vertex_groups.new(name="Head")
        vg.add(list(range(len(rigid_obj.data.vertices))), 1.0, "REPLACE")

    m = body_obj.data
    # 2. Fill any interior eye/mouth extruded verts that lack weights
    bone_segs = [
        (b.name, arm_obj.matrix_world @ b.head_local, arm_obj.matrix_world @ b.tail_local)
        for b in arm_obj.data.bones
        if b.name not in ("LHipJoint", "RHipJoint")
    ]

    def dist_to_seg(pt: mathutils.Vector, a: mathutils.Vector, b: mathutils.Vector) -> float:
        ab = b - a
        l2 = ab.length_squared
        if l2 < 1e-8:
            return (pt - a).length
        t = max(0.0, min(1.0, (pt - a).dot(ab) / l2))
        return (pt - (a + ab * t)).length

    unweighted_verts = [v for v in m.vertices if sum(g.weight for g in v.groups) < 1e-3]
    fixed_unweighted = len(unweighted_verts)
    for v in unweighted_verts:
        if v.co.z > 1.54:
            body_obj.vertex_groups["Head"].add([v.index], 1.0, "REPLACE")
        else:
            dists = []
            for bname, a, b in bone_segs:
                if (bname.startswith("Left") or bname == "LThumb") and v.co.x < -0.02:
                    continue
                if (bname.startswith("Right") or bname == "RThumb") and v.co.x > 0.02:
                    continue
                if any(k in bname for k in ("Arm", "Hand", "Finger", "Thumb")) and abs(v.co.x) < 0.19 and v.co.z < 1.33:
                    continue
                if any(k in bname for k in ("Leg", "Foot", "Toe")) and abs(v.co.x) > 0.24 and v.co.z > 0.78:
                    continue
                dists.append((dist_to_seg(v.co, a, b), bname))
            dists.sort(key=lambda item: item[0])
            top = dists[:3]
            inv_w = [1.0 / ((d + 0.015) ** 3) for d, _ in top]
            s_inv = sum(inv_w)
            for (_, bname), w in zip(top, inv_w):
                body_obj.vertex_groups[bname].add([v.index], w / s_inv, "REPLACE")

    # 3. Hard anatomical torso/armpit guard: ribcage below armpit crease NEVER moves with arms!
    arm_group_indices = {
        vg.index
        for vg in body_obj.vertex_groups
        if any(k in vg.name for k in ("Arm", "ForeArm", "Hand", "Finger", "Thumb"))
    }
    spine_vg = body_obj.vertex_groups["Spine"]
    spine1_vg = body_obj.vertex_groups["Spine1"]
    lowerback_vg = body_obj.vertex_groups["LowerBack"]
    for v in m.vertices:
        p = v.co
        # Lateral torso below armpit (|X| < 0.195 and Z in [0.90, 1.31]) must stay attached to Spine/Spine1/LowerBack
        if 0.88 < p.z < 1.32 and abs(p.x) < 0.195:
            # Smoothly strip arm influence deeper inside torso
            strip = float(smoothstep(1.32, 1.24, p.z)) * float(smoothstep(0.195, 0.165, abs(p.x)))
            if strip > 0.05:
                removed_w = 0.0
                for g in list(v.groups):
                    if g.group in arm_group_indices:
                        keep = g.weight * (1.0 - strip)
                        removed_w += g.weight - keep
                        if keep < 1e-4:
                            body_obj.vertex_groups[g.group].remove([v.index])
                        else:
                            body_obj.vertex_groups[g.group].add([v.index], keep, "REPLACE")
                if removed_w > 1e-4:
                    target_vg = spine1_vg if p.z > 1.22 else (spine_vg if p.z > 1.08 else lowerback_vg)
                    target_vg.add([v.index], removed_w, "ADD")

    # 4. C1-continuous cranial/neck lock (eliminates hard Z=1.575 step crease on back of neck!)
    head_vg = body_obj.vertex_groups["Head"]
    neck1_vg = body_obj.vertex_groups["Neck1"]
    neck_vg = body_obj.vertex_groups["Neck"]
    head_set = {head_vg.index, neck1_vg.index, neck_vg.index}
    locked_head_verts: set[int] = set()

    for v in m.vertices:
        p = v.co
        # Strict cranial/face lock ONLY above Z=1.595 or front face/jaw (Y < -0.020 and Z > 1.540)
        if p.z > 1.595 or (p.z > 1.540 and p.y < -0.020 and abs(p.x) < 0.088):
            for g in list(v.groups):
                body_obj.vertex_groups[g.group].remove([v.index])
            head_vg.add([v.index], 1.0, "REPLACE")
            locked_head_verts.add(v.index)
        elif 1.505 < p.z <= 1.595 and abs(p.x) < 0.095:
            # Smooth C1 transition from Spine1/Neck -> Neck1 -> Head across neck/nape (zero step!)
            for g in list(v.groups):
                if g.group not in head_set and "Spine" not in body_obj.vertex_groups[g.group].name:
                    body_obj.vertex_groups[g.group].remove([v.index])
            t = float(smoothstep(1.515, 1.592, p.z))
            for g in list(v.groups):
                body_obj.vertex_groups[g.group].remove([v.index])
            if t >= 0.5:
                hw = (t - 0.5) * 2.0
                head_vg.add([v.index], hw, "REPLACE")
                neck1_vg.add([v.index], 1.0 - hw, "REPLACE")
            else:
                nw = t * 2.0
                neck1_vg.add([v.index], nw, "REPLACE")
                neck_vg.add([v.index], 0.75 * (1.0 - nw), "REPLACE")
                spine1_vg.add([v.index], 0.25 * (1.0 - nw), "REPLACE")

    # 5. Pure-Python mesh-graph Laplacian weight smoothing + dedicated shoulder/deltoid polish + top-4 clamp!
    n_verts = len(m.vertices)
    n_groups = len(body_obj.vertex_groups)
    weights = np.zeros((n_verts, n_groups), dtype=np.float32)
    for v in m.vertices:
        for g in v.groups:
            weights[v.index, g.group] = g.weight
    row_sums = weights.sum(axis=1, keepdims=True)
    weights = np.where(row_sums > 1e-6, weights / np.maximum(row_sums, 1e-6), weights)

    adj: list[list[int]] = [[] for _ in range(n_verts)]
    for e in m.edges:
        a, b = e.vertices[0], e.vertices[1]
        adj[a].append(b)
        adj[b].append(a)

    # Identify shoulder/deltoid/armpit ring vertices for extra smooth high-arm-raise transitions
    shoulder_ring = [
        v.index
        for v in m.vertices
        if 1.22 < v.co.z < 1.51 and 0.10 < abs(v.co.x) < 0.32 and v.index not in locked_head_verts
    ]

    alpha = 0.42
    smooth_passes = 6 if fixed_unweighted > 1000 else 3
    for _ in range(smooth_passes):
        new_w = weights.copy()
        for vi in range(n_verts):
            if vi in locked_head_verts or not adj[vi]:
                continue
            nbr_mean = weights[adj[vi]].mean(axis=0)
            new_w[vi] = (1.0 - alpha) * weights[vi] + alpha * nbr_mean
        weights = new_w

    # 14 extra localized Laplacian diffusion passes strictly across the shoulder/deltoid/armpit junction
    # so overhead arm raises (e.g. lunge_reach) deform organically with zero deltoid/armpit pinching!
    for _ in range(14):
        new_w = weights.copy()
        for vi in shoulder_ring:
            if not adj[vi]:
                continue
            nbr_mean = weights[adj[vi]].mean(axis=0)
            new_w[vi] = 0.55 * weights[vi] + 0.45 * nbr_mean
        weights = new_w

    for vi in range(n_verts):
        row = weights[vi]
        nz = np.flatnonzero(row > 1e-4)
        if len(nz) > 4:
            top4 = nz[np.argpartition(row[nz], -4)[-4:]]
            mask = np.zeros_like(row, dtype=bool)
            mask[top4] = True
            row[~mask] = 0.0
        s = float(row.sum())
        if s > 1e-6:
            row /= s

    for vg in body_obj.vertex_groups:
        vg.remove(list(range(n_verts)))
    for gi, vg in enumerate(body_obj.vertex_groups):
        col = weights[:, gi]
        nz = np.flatnonzero(col > 1e-4)
        for vi in nz:
            vg.add([int(vi)], float(col[vi]), "REPLACE")

    nz_bones = sum(1 for gi in range(n_groups) if (weights[:, gi] > 0.01).any())
    print(
        f"  [Skin] Weights finalized ({nz_bones}/{n_groups} active bones, "
        f"fallback_filled={fixed_unweighted}, passes={smooth_passes})."
    )


def compute_ten24_tpose_world_rots(arm_obj: bpy.types.Object) -> dict[str, mathutils.Quaternion]:
    """Compute canonical T-pose world rotations for our Ten24 A-pose cmu_mb rig.

    Maps each bone's rest orientation into a strict T-pose (arms horizontal +-X, legs straight -Z,
    spine/head +Z, feet -Y) so `mocap_retarget._retarget_clip_core` transfers CMU BVH and Quaternius
    world-space quaternion deltas with zero shoulder, elbow, wrist, or hip twist!
    """
    mocap_retarget._reset_pose(arm_obj)
    bpy.context.view_layer.update()

    # For each limb bone, find shortest-arc rotation aligning its rest bone vector (head->tail)
    # to the canonical T-pose world axis!
    desired_dir: dict[str, mathutils.Vector] = {
        "LeftShoulder": mathutils.Vector((+1.0, 0.0, 0.0)),
        "LeftArm": mathutils.Vector((+1.0, 0.0, 0.0)),
        "LeftForeArm": mathutils.Vector((+1.0, 0.0, 0.0)),
        "LeftHand": mathutils.Vector((+1.0, 0.0, 0.0)),
        "LeftFingerBase": mathutils.Vector((+1.0, 0.0, 0.0)),
        "LeftHandFinger1": mathutils.Vector((+1.0, 0.0, 0.0)),
        "RightShoulder": mathutils.Vector((-1.0, 0.0, 0.0)),
        "RightArm": mathutils.Vector((-1.0, 0.0, 0.0)),
        "RightForeArm": mathutils.Vector((-1.0, 0.0, 0.0)),
        "RightHand": mathutils.Vector((-1.0, 0.0, 0.0)),
        "RightFingerBase": mathutils.Vector((-1.0, 0.0, 0.0)),
        "RightHandFinger1": mathutils.Vector((-1.0, 0.0, 0.0)),
        "LeftUpLeg": mathutils.Vector((0.0, 0.0, -1.0)),
        "LeftLeg": mathutils.Vector((0.0, 0.0, -1.0)),
        "RightUpLeg": mathutils.Vector((0.0, 0.0, -1.0)),
        "RightLeg": mathutils.Vector((0.0, 0.0, -1.0)),
        "LeftFoot": mathutils.Vector((0.0, -0.92, -0.39)).normalized(),
        "RightFoot": mathutils.Vector((0.0, -0.92, -0.39)).normalized(),
        "LeftToeBase": mathutils.Vector((0.0, -1.0, 0.0)),
        "RightToeBase": mathutils.Vector((0.0, -1.0, 0.0)),
    }

    rest_wrots = mocap_retarget._compute_rest_world_rots(arm_obj)
    tpose_rots: dict[str, mathutils.Quaternion] = {}
    for b in arm_obj.data.bones:
        rest_q = rest_wrots[b.name]
        if b.name in desired_dir:
            rest_dir = (b.tail_local - b.head_local).normalized()
            tgt = desired_dir[b.name]
            q_align = rest_dir.rotation_difference(tgt)
            tpose_rots[b.name] = (q_align @ rest_q).normalized()
        else:
            tpose_rots[b.name] = rest_q
    return tpose_rots


def retarget_10_clips_onto_ten24(
    arm_obj: bpy.types.Object, hero_meshes: list[bpy.types.Object]
) -> list[dict[str, Any]]:
    """Retarget all 10 CMU + Quaternius optical mocap clips cleanly onto Ten24's cmu_mb rig."""
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.render.fps_base = 1.0

    dst_tpose_rots = compute_ten24_tpose_world_rots(arm_obj)
    dst_local_rest = mocap_retarget._compute_bone_local_rest_rots(arm_obj)
    dst_hips_rest_z = (arm_obj.matrix_world @ arm_obj.data.bones["Hips"].head_local).z

    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    for trk in list(arm_obj.animation_data.nla_tracks):
        arm_obj.animation_data.nla_tracks.remove(trk)

    # Pre-import Quaternius glTF once
    before_objs = set(bpy.data.objects)
    before_acts = set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=QUATERNIUS_GLTF)
    q_objs = [o for o in bpy.data.objects if o not in before_objs]
    q_acts = [a for a in bpy.data.actions if a not in before_acts]
    q_arm = next(o for o in q_objs if o.type == "ARMATURE")
    q_tpose_rots = mocap_retarget._compute_rest_world_rots(q_arm)
    q_hips_rest_z = (q_arm.matrix_world @ q_arm.data.bones["DEF-hips"].head_local).z
    q_action_by_name = {a.name: a for a in q_acts}

    baked_actions: list[tuple[str, bpy.types.Action]] = []
    clip_reports: list[dict[str, Any]] = []

    for spec in mocap_retarget.CLIP_SPECS:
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
            bvh_arm = next(o for o in b_objs if o.type == "ARMATURE")
            scene.frame_set(1)
            bpy.context.view_layer.update()
            src_tpose_rots = {b.name: mocap_retarget._get_bone_world_rot(bvh_arm, b.name) for b in bvh_arm.data.bones}
            lf_head_z = mocap_retarget._get_bone_world_pos(bvh_arm, "LeftFoot").z
            hips_head_z = mocap_retarget._get_bone_world_pos(bvh_arm, "Hips").z
            src_hips_rest_z = max(0.55, abs(hips_head_z - lf_head_z) + 0.08)

            f_start = max(4, int(spec["start_frame"]))
            f_end = int(spec["end_frame"])
            stride = int(spec.get("stride", 4))
            if spec.get("auto_loop_gait", False):
                f_start, f_end = mocap_retarget._find_best_gait_loop(bvh_arm, f_start, f_end, stride)
            frames = list(range(f_start, f_end + 1, stride))
            act, report = mocap_retarget._retarget_clip_core(
                dst_arm=arm_obj,
                src_arm=bvh_arm,
                bone_map=mocap_retarget.CMU_TO_MPFB,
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
            for o in b_objs:
                bpy.data.objects.remove(o, do_unlink=True)
            for a in b_acts:
                if a.users == 0:
                    bpy.data.actions.remove(a)
        else:
            q_act = q_action_by_name[spec["action"]]
            if q_arm.animation_data is None:
                q_arm.animation_data_create()
            q_arm.animation_data.action = q_act
            f0 = int(round(q_act.frame_range[0]))
            f1 = int(round(q_act.frame_range[1]))
            frames = list(range(f0, f1 + 1))
            act, report = mocap_retarget._retarget_clip_core(
                dst_arm=arm_obj,
                src_arm=q_arm,
                bone_map=mocap_retarget.QUATERNIUS_TO_MPFB,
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

    for o in q_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in q_acts:
        if a.users == 0:
            bpy.data.actions.remove(a)

    arm_obj.animation_data.action = None
    mocap_retarget._reset_pose(arm_obj)
    for cname, act in baked_actions:
        trk = arm_obj.animation_data.nla_tracks.new()
        trk.name = cname
        strip = trk.strips.new(name=cname, start=0, action=act)
        strip.action_frame_start = 0
        strip.action_frame_end = act.frame_range[1]
        trk.mute = True

    for cr in clip_reports:
        print(
            f"  [Anim] {cr['name']:15s}: {cr['frames']:3d}f ({cr['duration_s']:.2f}s) "
            f"yaw={cr['yaw_align_deg']:5.1f} dz={cr['z_ground_offset_m']:+.3f}m minZ={cr['final_min_z_m']:+.3f}m"
        )
    return clip_reports


# ---------------------------------------------------------------------------
# Step 5: Harsh-Flashlight 5600K Cycles Metal GPU QA Renders
# ---------------------------------------------------------------------------


def render_qa_shots(
    arm_obj: bpy.types.Object,
    hero_meshes: list[bpy.types.Object],
) -> list[str]:
    """Render all 5 mandatory harsh-flashlight 5600K Cycles Metal GPU QA PNGs."""
    OUT_WORK_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = (d.type == "METAL")
    scene.cycles.device = "GPU"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.0

    # Dim cold hospital ambient world
    world = bpy.data.worlds.new("QA_World")
    scene.world = world
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.025, 0.036, 0.044, 1.0)
    bg.inputs[1].default_value = 0.25

    # Ground plane for realistic boot grounding shadow
    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "_QA_Floor"
    fmat = bpy.data.materials.new("_QA_FloorMat")
    fbsdf = fmat.node_tree.nodes["Principled BSDF"]
    fbsdf.inputs["Base Color"].default_value = (0.07, 0.075, 0.072, 1.0)
    fbsdf.inputs["Roughness"].default_value = 0.65
    floor.data.materials.append(fmat)

    # Harsh 5600K directional flashlight (attached to camera offset) + subtle hospital rim fill
    flash_data = bpy.data.lights.new("_QA_Flashlight", type="SPOT")
    flash_data.color = (0.96, 0.98, 1.0)  # 5600K cold white LED beam
    flash_data.spot_size = math.radians(44)
    flash_data.spot_blend = 0.35
    flash_data.shadow_soft_size = 0.035  # Crisp bodycam torch shadows!
    flash_obj = bpy.data.objects.new("_QA_Flashlight", flash_data)
    scene.collection.objects.link(flash_obj)

    fill_data = bpy.data.lights.new("_QA_HospitalFill", type="AREA")
    fill_data.color = (0.62, 0.78, 0.85)  # Dim flickering hospital fluorescent overhead-back rim
    fill_data.energy = 14.0
    fill_data.size = 1.4
    fill_obj = bpy.data.objects.new("_QA_HospitalFill", fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = (-1.1, 1.2, 2.35)
    fill_obj.rotation_euler = (mathutils.Vector((0.0, 0.0, 1.25)) - fill_obj.location).to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("_QA_Cam")
    cam_obj = bpy.data.objects.new("_QA_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def set_facs(values: dict[str, float]) -> None:
        for ob in hero_meshes:
            if not ob.data.shape_keys:
                continue
            for kb in ob.data.shape_keys.key_blocks:
                if kb.name == "Basis":
                    continue
                kb.value = float(values.get(kb.name, 0.0))

    def set_clip_frame(clip_name: str | None, frame: int) -> None:
        for trk in arm_obj.animation_data.nla_tracks:
            trk.mute = True
        arm_obj.animation_data.action = None
        if clip_name is None:
            mocap_retarget._reset_pose(arm_obj)
        else:
            trk = next(t for t in arm_obj.animation_data.nla_tracks if t.name == clip_name)
            trk.mute = False
            scene.frame_set(frame)
        bpy.context.view_layer.update()

    def get_head_frame() -> tuple[mathutils.Vector, mathutils.Vector, mathutils.Vector]:
        """Return (head_center, head_forward_world, head_right_world) from evaluated pose."""
        deps = bpy.context.evaluated_depsgraph_get()
        ev_arm = arm_obj.evaluated_get(deps)
        pb = ev_arm.pose.bones["Head"]
        m_w = ev_arm.matrix_world @ pb.matrix
        pos = ev_arm.matrix_world @ ((pb.head + pb.tail) * 0.5)
        # Head bone local +Z was aligned to -Y (face forward!) in build_cmu_mb_rig_for_ten24
        fwd = (m_w.to_3x3() @ mathutils.Vector((0.0, 0.0, 1.0))).normalized()
        right = (m_w.to_3x3() @ mathutils.Vector((1.0, 0.0, 0.0))).normalized()
        return pos, fwd, right

    def shoot(filename: str, cam_pos: tuple[float, float, float], tgt: tuple[float, float, float], lens: float, flash_energy: float, flash_offset: tuple[float, float, float] = (0.14, 0.05, 0.08)) -> str:
        cpos = mathutils.Vector(cam_pos)
        tpos = mathutils.Vector(tgt)
        cam_obj.location = cpos
        cam_obj.rotation_euler = (tpos - cpos).to_track_quat("-Z", "Y").to_euler()
        cam_data.lens = lens
        flash_obj.location = cpos + mathutils.Vector(flash_offset)
        flash_obj.rotation_euler = (tpos - flash_obj.location).to_track_quat("-Z", "Y").to_euler()
        flash_data.energy = flash_energy
        out_path = str(OUT_WORK_DIR / filename)
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        print(f"  [QA] Rendered {out_path}")
        return out_path

    rendered: list[str] = []

    # Shot 1: 0.72m eye-level front/three-quarter close-up neutral face under harsh flashlight
    set_clip_frame("idle_sway", 12)
    set_facs({})
    hp, hfwd, hright = get_head_frame()
    face_tgt = hp + hfwd * 0.04 + mathutils.Vector((0.0, 0.0, -0.025))
    cam1 = face_tgt + hfwd * 0.68 + hright * 0.14 + mathutils.Vector((0.0, 0.0, -0.03))
    rendered.append(shoot(
        "01_closeup_face_neutral.png",
        tuple(cam1),
        tuple(face_tgt),
        lens=82.0,
        flash_energy=34.0,
        flash_offset=(0.14, 0.02, 0.05),
    ))

    # Shot 2: 0.72m eye-level close-up terrifying FACS snarl!
    set_facs({
        "jawOpen": 0.85,
        "mouthSnarl": 0.85,
        "browDown_L": 0.90,
        "browDown_R": 0.90,
        "noseSneer_L": 0.70,
        "noseSneer_R": 0.70,
        "cheekSquint_L": 0.45,
        "cheekSquint_R": 0.45,
        "eyeWide_L": 0.55,
        "eyeWide_R": 0.40,
        "headTwitchOffset": 0.30,
    })
    bpy.context.view_layer.update()
    cam2 = face_tgt + hfwd * 0.66 + hright * 0.10 + mathutils.Vector((0.0, 0.0, -0.05))
    rendered.append(shoot(
        "02_closeup_face_snarl_facs.png",
        tuple(cam2),
        tuple(face_tgt + mathutils.Vector((0.0, 0.0, -0.015))),
        lens=82.0,
        flash_energy=36.0,
        flash_offset=(0.12, 0.02, 0.04),
    ))

    # Shot 3: 2.5m three-quarter standing bodycam view (clean floor + full silhouette)
    set_facs({"jawOpen": 0.25, "browDown_L": 0.55, "browDown_R": 0.55})
    set_clip_frame("idle_sway", 24)
    rendered.append(shoot(
        "03_fullbody_threequarter.png",
        (0.75, -2.40, 1.18),
        (0.0, 0.0, 0.90),
        lens=42.0,
        flash_energy=250.0,
        flash_offset=(0.22, 0.05, 0.10),
    ))

    # Shot 4: Mid-stride lunge_reach pose (verify zero armpit/hip/elbow tearing & separated fingers)
    set_facs({"jawOpen": 0.80, "mouthSnarl": 0.80, "browDown_L": 0.85, "browDown_R": 0.85})
    set_clip_frame("lunge_reach", 28)
    hp_l, _, _ = get_head_frame()
    rendered.append(shoot(
        "04_pose_stalk_lunge.png",
        (hp_l.x + 1.15, hp_l.y - 2.15, 1.24),
        (hp_l.x, hp_l.y, 0.94),
        lens=40.0,
        flash_energy=260.0,
        flash_offset=(0.25, 0.08, 0.14),
    ))

    # Shot 5: 1.5m side/back profile (verify seamless neck/hair/collar & clean silhouette from behind)
    set_facs({})
    set_clip_frame("idle_sway", 12)
    hp_b, _, _ = get_head_frame()
    rendered.append(shoot(
        "05_side_profile_back.png",
        (hp_b.x - 1.22, hp_b.y + 1.12, 1.32),
        (hp_b.x, hp_b.y, 1.10),
        lens=44.0,
        flash_energy=155.0,
        flash_offset=(-0.22, 0.08, 0.12),
    ))

    # Clean up temporary QA scene objects & reset FACS/pose
    set_facs({})
    set_clip_frame(None, 0)
    for o in (floor, flash_obj, fill_obj, cam_obj):
        bpy.data.objects.remove(o, do_unlink=True)
    return rendered


# ---------------------------------------------------------------------------
# Main Build Entrypoint
# ---------------------------------------------------------------------------


def main() -> None:
    print("=== Latchlight M2 Hero #1 Builder (Ten24 Studio Photogrammetry) ===")
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # 1. Generate 4K non-destructive horror PBR textures & 1K eye/teeth maps
    tex_paths = generate_horror_pbr_textures()

    # 2. Import Ten24 SubD Level 2 quad scan & normalize to 1.78m facing -Y
    body_obj = import_and_normalize_ten24()
    mats = assign_body_materials(body_obj, tex_paths)

    # 3. Decimate ONLY lower body/jeans/boots to hit ~47-51k tris while keeping head/hands/armpits 100% untouched
    decimate_lower_body_for_budget(body_obj)

    # 4. Build custom-fitted 31-bone cmu_mb armature & run Biharmonic Bone Heat on CLEAN WATERTIGHT Ten24 mesh!
    arm_obj = build_cmu_mb_rig_for_ten24()
    bind_watertight_bone_heat(arm_obj, body_obj)

    # 5. Sculpt gaunt horror distress, cut 3D eye sockets, rip lips & build dark wet oral cavity
    mouth_meta = sculpt_horror_anatomy_and_open_mouth_eyes(body_obj)

    # 6. Build separate 3D glossy wet corneal eyeballs & sculpted stained dental arches + tongue
    eye_obj = build_wet_corneal_eyeballs(mats["Hero_Eye_Cornea"])
    teeth_obj, lower_teeth_indices = build_dental_arches_and_tongue(mats["Hero_Teeth"])

    # 7. Author all 16 exact FACS shape keys across Body, Teeth & Eyes
    author_16_facs_shape_keys(body_obj, teeth_obj, eye_obj, mouth_meta, lower_teeth_indices)

    # 8. Polish skin weights (rigid head attachments, ribcage/armpit guard, cranial lock, smooth & normalize)
    hero_meshes = [body_obj, teeth_obj, eye_obj]
    polish_skin_weights(arm_obj, body_obj, teeth_obj, eye_obj)

    # 8. Retarget all 10 optical CMU + Quaternius mocap clips
    clip_reports = retarget_10_clips_onto_ten24(arm_obj, hero_meshes)

    # 9. Save .blend checkpoint for inspection/debugging
    OUT_WORK_DIR.mkdir(parents=True, exist_ok=True)
    blend_path = OUT_WORK_DIR / "hero1_ten24.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 10. Export clean WebP-embedded GLB (zero Draco, all 16 FACS morphs, all 10 NLA clips, ASCII names)
    for trk in arm_obj.animation_data.nla_tracks:
        trk.mute = False
    mocap_retarget._reset_pose(arm_obj)
    for ob in hero_meshes:
        if ob.data.shape_keys:
            for kb in ob.data.shape_keys.key_blocks:
                if kb.name != "Basis":
                    kb.value = 0.0

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for ob in hero_meshes:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=85,
        export_image_webp_fallback=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_morph_animation=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_anim_slide_to_zero=True,
    )

    total_tris = sum(sum(len(p.vertices) - 2 for p in ob.data.polygons) for ob in hero_meshes)
    glb_bytes = OUT_GLB.stat().st_size
    print(f"=== EXPORTED {OUT_GLB}: {total_tris:,} tris, {glb_bytes / (1024 * 1024):.2f} MB ===")

    # 11. Render all 5 mandatory harsh-flashlight Cycles Metal GPU QA PNGs
    qa_paths = render_qa_shots(arm_obj, hero_meshes)

    report = {
        "glb_path": str(OUT_GLB),
        "glb_bytes": glb_bytes,
        "glb_mb": round(glb_bytes / (1024 * 1024), 2),
        "total_tris": total_tris,
        "tri_breakdown": {ob.name: sum(len(p.vertices) - 2 for p in ob.data.polygons) for ob in hero_meshes},
        "materials": list(mats.keys()),
        "bones": [b.name for b in arm_obj.data.bones],
        "facs_morphs": FACS_NAMES,
        "clips": clip_reports,
        "qa_renders": qa_paths,
    }
    (OUT_WORK_DIR / "build-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("=== BUILD COMPLETE ===")


if __name__ == "__main__":
    main()
