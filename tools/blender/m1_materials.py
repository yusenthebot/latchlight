"""M1 Track 1 PBR Material Library & Non-Repeating Institutional Wall Atlases.

Combines verified repo CC0 Poly Haven scans (plastered_wall_03, damaged_plaster,
concrete_floor_worn_02, rusty_metal_02, quarters-tile, seep-wall) with
deterministic NumPy macro-weathering, institutional dado paint, water-seepage
streaks, and crisp pixel-drawn hero prop graphics (Noticeboard pinned papers,
VHF Duty Radio backlit dial scale, CRT standby phosphor, NEMA warning plate).

All generated and composited materials output glTF-clean Principled BSDF graphs
with BaseColor (sRGB), packed ORM (R=AO, G=Roughness, B=Metallic, Non-Color),
and tangent-space Normal maps (Non-Color).
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, Tuple

import bpy
import numpy as np

from pbr_wear import build_pbr_material, fbm, height_to_normal, make_image_from_array

REPO_ROOT = Path(__file__).resolve().parents[2]
ASSETS_DIR = REPO_ROOT / "assets"

# ---------------------------------------------------------------------------
# Compact 5x7 bitmap pixel font for crisp diegetic textures (Noticeboard, Radio)
# ---------------------------------------------------------------------------
_FONT_5X7: Dict[str, Tuple[str, ...]] = {
    "A": ("01110", "10001", "10001", "11111", "10001", "10001", "10001"),
    "B": ("11110", "10001", "10001", "11110", "10001", "10001", "11110"),
    "C": ("01110", "10001", "10000", "10000", "10000", "10001", "01110"),
    "D": ("11110", "10001", "10001", "10001", "10001", "10001", "11110"),
    "E": ("11111", "10000", "10000", "11110", "10000", "10000", "11111"),
    "F": ("11111", "10000", "10000", "11110", "10000", "10000", "10000"),
    "G": ("01110", "10001", "10000", "10111", "10001", "10001", "01110"),
    "H": ("10001", "10001", "10001", "11111", "10001", "10001", "10001"),
    "I": ("01110", "00100", "00100", "00100", "00100", "00100", "01110"),
    "J": ("00111", "00010", "00010", "00010", "10010", "10010", "01100"),
    "K": ("10001", "10010", "10100", "11000", "10100", "10010", "10001"),
    "L": ("10000", "10000", "10000", "10000", "10000", "10000", "11111"),
    "M": ("10001", "11011", "10101", "10101", "10001", "10001", "10001"),
    "N": ("10001", "11001", "10101", "10011", "10001", "10001", "10001"),
    "O": ("01110", "10001", "10001", "10001", "10001", "10001", "01110"),
    "P": ("11110", "10001", "10001", "11110", "10000", "10000", "10000"),
    "Q": ("01110", "10001", "10001", "10001", "10101", "10010", "01101"),
    "R": ("11110", "10001", "10001", "11110", "10100", "10010", "10001"),
    "S": ("01111", "10000", "10000", "01110", "00001", "00001", "11110"),
    "T": ("11111", "00100", "00100", "00100", "00100", "00100", "00100"),
    "U": ("10001", "10001", "10001", "10001", "10001", "10001", "01110"),
    "V": ("10001", "10001", "10001", "10001", "10001", "01010", "00100"),
    "W": ("10001", "10001", "10001", "10101", "10101", "11011", "10001"),
    "X": ("10001", "10001", "01010", "00100", "01010", "10001", "10001"),
    "Y": ("10001", "10001", "01010", "00100", "00100", "00100", "00100"),
    "Z": ("11111", "00001", "00010", "00100", "01000", "10000", "11111"),
    "0": ("01110", "10011", "10101", "10101", "11001", "10001", "01110"),
    "1": ("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
    "2": ("01110", "10001", "00001", "00110", "01000", "10000", "11111"),
    "3": ("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
    "4": ("00010", "00110", "01010", "10010", "11111", "00010", "00010"),
    "5": ("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
    "6": ("01110", "10000", "11110", "10001", "10001", "10001", "01110"),
    "7": ("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
    "8": ("01110", "10001", "10001", "01110", "10001", "10001", "01110"),
    "9": ("01110", "10001", "10001", "01111", "00001", "00001", "01110"),
    "-": ("00000", "00000", "00000", "11111", "00000", "00000", "00000"),
    ":": ("00000", "00100", "00100", "00000", "00100", "00100", "00000"),
    ".": ("00000", "00000", "00000", "00000", "00000", "01100", "01100"),
    "/": ("00001", "00010", "00100", "00100", "01000", "10000", "00000"),
    " ": ("00000", "00000", "00000", "00000", "00000", "00000", "00000"),
}


def draw_text(
    canvas: np.ndarray,
    text: str,
    x0: int,
    y0: int,
    scale: int = 2,
    color: Tuple[float, float, float] = (0.12, 0.11, 0.10),
    alpha: float = 0.88,
) -> None:
    """Draw crisp bitmap text onto an (H, W, 3) float32 image (row 0 = top)."""
    h, w = canvas.shape[:2]
    col = np.array(color, dtype=np.float32)
    cx = x0
    for ch in text.upper():
        glyph = _FONT_5X7.get(ch, _FONT_5X7[" "])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == "1":
                    py0 = y0 + ry * scale
                    px0 = cx + rx * scale
                    py1 = min(h, py0 + scale)
                    px1 = min(w, px0 + scale)
                    if py0 >= 0 and px0 >= 0 and py0 < h and px0 < w:
                        canvas[py0:py1, px0:px1] = (
                            canvas[py0:py1, px0:px1] * (1.0 - alpha) + col * alpha
                        )
        cx += 6 * scale


# ---------------------------------------------------------------------------
# CC0 Texture Loading & Resampling Utilities
# ---------------------------------------------------------------------------
_TEX_CACHE: Dict[Tuple[str, int, int], np.ndarray] = {}


def load_cc0_rgb(rel_path: str, target_h: int, target_w: int) -> np.ndarray:
    """Load an existing repo CC0 texture via Blender into a top-down (H, W, 3) float32 array."""
    key = (rel_path, target_h, target_w)
    if key in _TEX_CACHE:
        return _TEX_CACHE[key].copy()

    full_path = ASSETS_DIR / rel_path
    if not full_path.exists():
        raise FileNotFoundError(f"Missing CC0 source texture: {full_path}")

    img = bpy.data.images.load(str(full_path), check_existing=False)
    try:
        iw, ih = img.size[0], img.size[1]
        buf = np.empty(iw * ih * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        rgba = buf.reshape((ih, iw, 4))
        # Flip vertically so row 0 is top of image (matching make_image_from_array convention)
        rgb = np.flip(rgba[:, :, :3], axis=0)
    finally:
        bpy.data.images.remove(img)

    # Bilinear resample to (target_h, target_w)
    if rgb.shape[0] != target_h or rgb.shape[1] != target_w:
        ys = np.linspace(0.0, rgb.shape[0] - 1.0, target_h, dtype=np.float32)
        xs = np.linspace(0.0, rgb.shape[1] - 1.0, target_w, dtype=np.float32)
        y0 = np.floor(ys).astype(np.int32)
        x0 = np.floor(xs).astype(np.int32)
        y1 = np.minimum(y0 + 1, rgb.shape[0] - 1)
        x1 = np.minimum(x0 + 1, rgb.shape[1] - 1)
        fy = (ys - y0)[:, None, None]
        fx = (xs - x0)[None, :, None]
        top = rgb[y0[:, None], x0[None, :]] * (1.0 - fx) + rgb[y0[:, None], x1[None, :]] * fx
        bot = rgb[y1[:, None], x0[None, :]] * (1.0 - fx) + rgb[y1[:, None], x1[None, :]] * fx
        rgb = (top * (1.0 - fy) + bot * fy).astype(np.float32)

    _TEX_CACHE[key] = rgb
    return rgb.copy()


def _tile_cc0(rel_path: str, tile_h: int, tile_w: int, rep_y: int, rep_x: int) -> np.ndarray:
    base = load_cc0_rgb(rel_path, tile_h, tile_w)
    return np.tile(base, (rep_y, rep_x, 1))


def _combine_normals(n_a: np.ndarray, n_b: np.ndarray, weight_b: float = 0.5) -> np.ndarray:
    """Whiteout blend of two tangent-space [0..1] RGB normal maps."""
    a = n_a * 2.0 - 1.0
    b = (n_b * 2.0 - 1.0) * np.array([weight_b, weight_b, 1.0], dtype=np.float32)
    nx = a[..., 0] + b[..., 0]
    ny = a[..., 1] + b[..., 1]
    nz = np.maximum(a[..., 2] * b[..., 2], 0.05)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1)
    return np.clip(out, 0.0, 1.0).astype(np.float32)


# ---------------------------------------------------------------------------
# Non-Repeating Institutional Wall Atlases (Zero Tiling Across Any 90-deg View)
# ---------------------------------------------------------------------------

def _build_institutional_wall_atlas(
    name: str,
    seed: int,
    dado_rgb: Tuple[float, float, float],
    upper_rgb: Tuple[float, float, float],
    dado_frac: float = 0.40,
    seep_positions: Tuple[float, ...] = (0.14, 0.47, 0.78),
    peel_spots: Tuple[Tuple[float, float, float], ...] = ((0.22, 0.34, 0.045), (0.63, 0.68, 0.055)),
    damp_intensity: float = 0.36,
    is_concrete_wall: bool = False,
) -> bpy.types.Material:
    """Synthesize a 2048x1024 16 m wall atlas grounded in Poly Haven CC0 micro-detail.

    Row 0 = ceiling (v=1), Row H-1 = floor (v=0).
    Uses fine micro-grain from Poly Haven plastered_wall_03 / concrete_floor_worn_02,
    then layers unique world-scale plaster variation, institutional dado enamel,
    mop-water baseboard grime, non-periodic water-seepage streaks, and localized paint chips
    so NO motif repeats within any 90-degree camera frustum.
    """
    H, W = 1024, 2048
    # y_up: 0 at floor (bottom row), 1 at ceiling (top row)
    y_up = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    x_u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    if is_concrete_wall:
        # Smooth board-formed architectural cast concrete (subtle formwork grain, never gravelly)
        cc0_col = _tile_cc0("factory-concrete.jpg", 512, 512, 2, 4)
        cc0_nor = _tile_cc0("plastered_wall_03-normal.jpg", 512, 512, 2, 4)
        cc0_rgh = _tile_cc0("plastered_wall_03-rough.jpg", 512, 512, 2, 4)[..., 0]
    else:
        # Fine plaster micro-grain + subtle aged institutional wall character from CC0 scans
        cc0_nor = _tile_cc0("plastered_wall_03-normal.jpg", 512, 512, 2, 4)
        cc0_rgh = _tile_cc0("plastered_wall_03-rough.jpg", 512, 512, 2, 4)[..., 0]
        raw_plaster = _tile_cc0("masonry-color.jpg", 512, 512, 2, 4)
        raw_seep = _tile_cc0("pump-room/seep-wall.webp", 512, 1024, 2, 2)
        cc0_col = 0.5 + (raw_plaster - raw_plaster.mean(axis=(0, 1), keepdims=True)) * 0.65 + (raw_seep - raw_seep.mean(axis=(0, 1), keepdims=True)) * 0.35

    # Generate one continuous field across the 16 m projection used by the shell.
    n_macro = fbm(H, W, 3, 9, 4, seed=seed)
    n_mid = fbm(H, W, 10, 28, 4, seed=seed + 31)
    n_fine = fbm(H, W, 36, 72, 3, seed=seed + 67)
    n_streak = fbm(H, W, 3, 62, 4, seed=seed + 109)
    n_crack = fbm(H, W, 18, 48, 4, seed=seed + 157)

    # Break up any micro-tile periodicity by modulating CC0 micro-detail with macro noise
    micro_luma = (cc0_col.mean(axis=-1) - 0.5) * (0.55 + 0.55 * n_mid)

    base = np.zeros((H, W, 3), dtype=np.float32)
    rough = np.full((H, W), 0.84, dtype=np.float32)
    height = 0.50 + 0.05 * n_mid + 0.03 * n_fine

    if is_concrete_wall:
        # Board-formed institutional cast concrete with crisp horizontal lift lines & tie holes
        c_tone = np.array(upper_rgb, dtype=np.float32)
        base = c_tone[None, None, :] * (0.76 + 0.28 * n_macro[..., None] + 0.22 * micro_luma[..., None])
        rough = np.clip(0.76 + 0.16 * cc0_rgh + 0.08 * (1.0 - n_macro), 0.58, 0.97)
        for fy in (0.21, 0.42, 0.63, 0.84):
            seam = np.exp(-((y_up - fy) / 0.004) ** 2)
            base *= (1.0 - 0.24 * seam[..., None])
            height -= 0.10 * seam
        for tx in (0.09, 0.24, 0.41, 0.58, 0.74, 0.91):
            for ty in (0.31, 0.73):
                d2 = ((x_u - tx) * 2.7) ** 2 + (y_up - ty) ** 2
                hole = np.exp(-d2 / (0.011 ** 2))
                base *= (1.0 - 0.40 * hole[..., None])
                height -= 0.14 * hole
        lower_scuff = np.clip((0.36 - y_up) / 0.36, 0.0, 1.0) * (0.35 + 0.65 * n_mid)
        base *= (1.0 - 0.20 * lower_scuff[..., None])
    else:
        # Layered aged institutional wall: scuffed dado enamel bottom + mottled damp lime plaster top
        dado_mask = np.clip((dado_frac - y_up) / 0.008 + 0.5, 0.0, 1.0)
        stripe = np.exp(-((y_up - dado_frac) / 0.007) ** 2)

        u_col = np.array(upper_rgb, dtype=np.float32)
        d_col = np.array(dado_rgb, dtype=np.float32)

        # Organic aged plaster mottling + fine hairline settlement fissures
        hairline = np.exp(-((n_crack - 0.50) / 0.014) ** 2) * np.clip((n_macro - 0.38) * 2.4, 0.0, 1.0)
        upper_layer = u_col[None, None, :] * (0.78 + 0.26 * n_macro[..., None] + 0.26 * micro_luma[..., None])
        upper_layer *= (1.0 - 0.20 * hairline[..., None])
        damp_patches = np.clip((0.65 * n_macro + 0.35 * n_streak - 0.41) * 2.5, 0.0, 1.0)
        upper_layer *= 1.0 - 0.28 * damp_patches[..., None]
        dado_layer = d_col[None, None, :] * (0.78 + 0.28 * n_macro[..., None] + 0.20 * micro_luma[..., None])
        dado_layer *= (1.0 - 0.18 * hairline[..., None])
        base = upper_layer * (1.0 - dado_mask[..., None]) + dado_layer * dado_mask[..., None]
        base *= (1.0 - 0.24 * stripe[..., None])
        height -= 0.08 * hairline

        rough = (
            (0.84 + 0.12 * cc0_rgh + 0.06 * n_fine) * (1.0 - dado_mask)
            + (0.58 + 0.16 * cc0_rgh + 0.10 * n_mid) * dado_mask
        )

        # Horizontal cart-scrape zone around y ~ 0.85m (y_up ~ 0.29)
        scrape_band = np.exp(-((y_up - 0.29) / 0.048) ** 2)
        scrape = np.clip((n_mid * 0.7 + n_fine * 0.6 - 0.68) * 3.2, 0.0, 1.0) * scrape_band
        base = base * (1.0 - 0.56 * scrape[..., None]) + np.array([0.12, 0.12, 0.11], dtype=np.float32) * (0.56 * scrape[..., None])
        rough = np.clip(rough + 0.18 * scrape, 0.35, 0.98)

    # Organic, jagged (non-circular!) flaking plaster & dampness patches along natural moisture zones
    # Uses domain-warped fBm thresholded only in localized windows so zero oval blobs or repeating motifs exist!
    exposed_col = np.array([0.32, 0.29, 0.24], dtype=np.float32)
    for px, py, rad in peel_spots:
        wx = (x_u - px) * 2.3 + (n_macro - 0.5) * 0.14
        wy = (y_up - py) + (n_mid - 0.5) * 0.16
        window = np.exp(-(wx * wx + wy * wy) / max(rad * rad * 3.8, 1e-4))
        flake_field = window * (0.55 * n_mid + 0.45 * n_fine + 0.25 * n_crack)
        peel = np.clip((flake_field - 0.44) * 9.5, 0.0, 1.0)
        rim = np.clip((flake_field - 0.39) * 12.0, 0.0, 1.0) * (1.0 - peel)
        base = base * (1.0 - 0.82 * peel[..., None]) + (exposed_col * (0.72 + 0.38 * n_fine[..., None])) * (0.82 * peel[..., None])
        base *= (1.0 - 0.30 * rim[..., None])
        rough = rough * (1.0 - peel) + 0.95 * peel
        height -= 0.16 * peel - 0.05 * rim

    # Unique vertical water-seepage stains descending from ceiling pipes / window sills
    stain_col = np.array([0.18, 0.17, 0.13], dtype=np.float32)
    for sx in seep_positions:
        width_s = 0.036 + 0.026 * ((int(sx * 100) % 3) * 0.5)
        horiz = np.exp(-((x_u - sx) / width_s) ** 2)
        drip_reach = 0.42 + 0.44 * n_streak
        vert = np.clip((y_up - (1.0 - drip_reach)) / np.maximum(drip_reach, 0.1), 0.0, 1.0)
        seep = horiz * (vert ** 0.72) * np.clip(n_streak * 1.45 - 0.20, 0.0, 1.0) * damp_intensity
        base = base * (1.0 - seep[..., None]) + stain_col * seep[..., None]
        rough = np.clip(rough - 0.22 * seep, 0.36, 0.98)

    # Subtle ceiling cornice shadow/dust band & floor baseboard mop-tide darkening
    top_grime = np.clip((y_up - 0.84) / 0.16, 0.0, 1.0) * (0.30 + 0.26 * n_macro)
    bot_grime = np.clip((0.12 - y_up) / 0.12, 0.0, 1.0) * (0.38 + 0.26 * n_mid)
    base *= (1.0 - top_grime[..., None] * 0.58)
    base *= (1.0 - bot_grime[..., None] * 0.65)
    rough = np.clip(rough + 0.08 * bot_grime, 0.35, 0.98)

    macro_nor = height_to_normal(height, strength=1.5 if is_concrete_wall else 2.0)
    final_nor = _combine_normals(cc0_nor, macro_nor, weight_b=0.55)

    return build_pbr_material(
        name,
        albedo=np.clip(base, 0.03, 0.88),
        roughness=np.clip(rough, 0.34, 0.97),
        metallic=0.0,
        normal_rgb=final_nor,
        normal_strength=0.42 if is_concrete_wall else 0.68,
    )


# ---------------------------------------------------------------------------
# Floors, Wet Puddles, Ceilings, Trim & Metal Architectural Materials
# ---------------------------------------------------------------------------

def _make_corridor_linoleum() -> bpy.types.Material:
    """Worn institutional terrazzo/linoleum square tiles with crisp grout & scuff tracks."""
    H, W = 1024, 1024
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_m = fbm(H, W, 6, 6, 4, seed=211)
    n_f = fbm(H, W, 42, 42, 3, seed=223)
    cc0_nor = load_cc0_rgb("quarters-tile/tile-normal.webp", H, W)

    cells = 4
    gx = np.floor(xx * cells).astype(np.int32)
    gy = np.floor(yy * cells).astype(np.int32)
    fx = (xx * cells) % 1.0
    fy = (yy * cells) % 1.0
    rng = np.random.default_rng(41911)
    tile_tone = rng.uniform(-0.045, 0.045, size=(cells, cells)).astype(np.float32)
    tile_shift = tile_tone[gy % cells, gx % cells]

    # Grout lines at cell edges
    grout_w = 0.022
    grout = ((fx < grout_w) | (fx > 1.0 - grout_w) | (fy < grout_w) | (fy > 1.0 - grout_w)).astype(np.float32)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.34 + tile_shift + 0.06 * n_m + 0.03 * n_f
    base[..., 1] = 0.37 + tile_shift + 0.06 * n_m + 0.03 * n_f
    base[..., 2] = 0.35 + tile_shift + 0.05 * n_m + 0.02 * n_f

    # Terrazzo mineral flecks
    fleck = np.clip((n_f - 0.68) * 5.0, 0.0, 1.0)
    base = base * (1.0 - 0.25 * fleck[..., None]) + np.array([0.52, 0.51, 0.47], dtype=np.float32) * (0.25 * fleck[..., None])

    # Dark grimy grout seams
    base = base * (1.0 - 0.72 * grout[..., None]) + np.array([0.09, 0.10, 0.095], dtype=np.float32) * (0.72 * grout[..., None])

    # Scuffed rubber heel marks
    n_scuff = fbm(H, W, 24, 8, 3, seed=239)
    scuff = np.clip((n_scuff - 0.64) * 3.5, 0.0, 1.0) * (1.0 - grout)
    base *= (1.0 - 0.28 * scuff[..., None])

    rough = np.clip(0.46 + 0.24 * n_m + 0.16 * scuff + 0.36 * grout, 0.28, 0.96)
    height = 0.55 - 0.28 * grout + 0.05 * n_f
    nor = _combine_normals(cc0_nor, height_to_normal(height, strength=3.0), weight_b=0.75)

    return build_pbr_material("Mat_Floor_CorridorLinoleum", np.clip(base, 0.04, 0.85), rough, 0.0, nor, normal_strength=0.8)


def _make_sideroom_tile() -> bpy.types.Material:
    H, W = 1024, 1024
    col = load_cc0_rgb("quarters-tile/tile-color.webp", H, W)
    nor = load_cc0_rgb("quarters-tile/tile-normal.webp", H, W)
    rgh = load_cc0_rgb("quarters-tile/tile-rough.webp", H, W)[..., 0]
    n_grime = fbm(H, W, 6, 6, 4, seed=251)
    # Slightly darken and desaturate to sit naturally under institutional fluorescent & night GI
    col = col * (0.72 + 0.18 * n_grime[..., None])
    rough = np.clip(0.38 + 0.44 * rgh + 0.10 * n_grime, 0.26, 0.95)
    return build_pbr_material("Mat_Floor_SideRoomTile", np.clip(col, 0.04, 0.85), rough, 0.0, nor, normal_strength=0.85)


def _make_stair_concrete() -> bpy.types.Material:
    H, W = 1024, 1024
    col = load_cc0_rgb("floor-color.jpg", H, W)
    nor = load_cc0_rgb("concrete_floor_worn_02-normal.jpg", H, W)
    rgh = load_cc0_rgb("concrete_floor_worn_02-rough.jpg", H, W)[..., 0]
    n_m = fbm(H, W, 8, 8, 4, seed=277)
    col = col * (0.78 + 0.18 * n_m[..., None])
    rough = np.clip(0.58 + 0.34 * rgh, 0.42, 0.96)
    return build_pbr_material("Mat_Floor_StairConcrete", np.clip(col, 0.05, 0.85), rough, 0.0, nor, normal_strength=0.9)


def _make_upper_plank() -> bpy.types.Material:
    H, W = 1024, 1024
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    n_grain = fbm(H, W, 6, 64, 4, seed=307)
    n_wear = fbm(H, W, 8, 8, 4, seed=313)

    planks = 10
    p_idx = np.floor(xx * planks).astype(np.int32)
    fx = (xx * planks) % 1.0
    rng = np.random.default_rng(77319)
    p_tone = rng.uniform(-0.05, 0.05, size=planks).astype(np.float32)
    p_joint = rng.uniform(0.18, 0.82, size=planks).astype(np.float32)

    seam_x = ((fx < 0.025) | (fx > 0.975)).astype(np.float32)
    joint_y = (np.abs(yy - p_joint[p_idx % planks]) < 0.006).astype(np.float32)
    seam = np.maximum(seam_x, joint_y)

    base = np.zeros((H, W, 3), dtype=np.float32)
    shift = p_tone[p_idx % planks]
    base[..., 0] = 0.27 + shift + 0.09 * n_grain - 0.05 * n_wear
    base[..., 1] = 0.22 + shift * 0.85 + 0.07 * n_grain - 0.04 * n_wear
    base[..., 2] = 0.17 + shift * 0.70 + 0.05 * n_grain - 0.03 * n_wear
    base = base * (1.0 - 0.72 * seam[..., None]) + np.array([0.05, 0.04, 0.03], dtype=np.float32) * (0.72 * seam[..., None])

    rough = np.clip(0.54 + 0.24 * n_wear + 0.12 * n_grain + 0.30 * seam, 0.36, 0.95)
    nor = height_to_normal(0.55 - 0.25 * seam + 0.07 * n_grain, strength=2.6)
    return build_pbr_material("Mat_Floor_UpperPlank", np.clip(base, 0.03, 0.80), rough, 0.0, nor, normal_strength=0.85)


def _make_wet_puddle() -> bpy.types.Material:
    """Thin clear translucent rainwater puddle with low roughness (0.06-0.10) & feathered alpha edge.

    Reads as authentic wet rainwater over floor tiles in Cycles AND provides ultra-clean
    low-roughness geometry for Track 2's WebGPU SSRNode reflections!
    """
    H, W = 512, 512
    yy = np.linspace(-1.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, W, dtype=np.float32)[None, :]
    n_rip = fbm(H, W, 14, 14, 3, seed=347)
    n_edge = fbm(H, W, 6, 6, 3, seed=353)
    rad = np.sqrt(xx * xx + yy * yy) + (n_edge - 0.5) * 0.20
    alpha_ch = np.clip((0.94 - rad) / 0.24, 0.0, 1.0) * 0.30

    rgba = np.zeros((H, W, 4), dtype=np.float32)
    rgba[..., 0] = 0.16 + 0.03 * n_rip
    rgba[..., 1] = 0.20 + 0.03 * n_rip
    rgba[..., 2] = 0.21 + 0.03 * n_rip
    rgba[..., 3] = alpha_ch

    rough = np.clip(0.045 + 0.030 * n_rip, 0.04, 0.08)
    nor = height_to_normal(0.5 + 0.012 * n_rip, strength=0.45)

    mat = bpy.data.materials.new("Mat_WetPuddle")
    nt = mat.node_tree
    nodes, links = nt.nodes, nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["IOR"].default_value = 1.333
    bsdf.inputs["Specular IOR Level"].default_value = 0.65

    base_img = make_image_from_array("Mat_WetPuddle_BaseColor", rgba, "sRGB")
    tex_base = nodes.new("ShaderNodeTexImage")
    tex_base.image = base_img
    tex_base.location = (-520, 320)
    links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(tex_base.outputs["Alpha"], bsdf.inputs["Alpha"])

    orm = np.stack([np.ones((H, W), dtype=np.float32), rough, np.full((H, W), 0.02, dtype=np.float32)], axis=-1)
    orm_img = make_image_from_array("Mat_WetPuddle_ORM", orm, "Non-Color")
    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.image = orm_img
    tex_orm.location = (-520, 40)
    sep = nodes.new("ShaderNodeSeparateColor")
    sep.location = (-240, 40)
    links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nor_img = make_image_from_array("Mat_WetPuddle_Normal", nor, "Non-Color")
    tex_nor = nodes.new("ShaderNodeTexImage")
    tex_nor.image = nor_img
    tex_nor.location = (-520, -240)
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.30
    nmap.location = (-240, -240)
    links.new(tex_nor.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def _make_acoustic_ceiling_tile() -> bpy.types.Material:
    """Perforated mineral-fiber acoustic ceiling tile with subtle water-stain rings.

    Kept light-valued (~0.56..0.68) so multi-bounce GI makes ceiling grids cleanly readable
    and eliminates the dead-black #000000 ceiling void defect.
    """
    H, W = 1024, 1024
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_m = fbm(H, W, 6, 6, 4, seed=401)
    n_pin = fbm(H, W, 72, 72, 2, seed=409)

    # Pinhole acoustic perforations
    holes = np.clip((n_pin - 0.72) * 6.0, 0.0, 1.0)
    # Subtle yellow-brown water stain ring near one corner of the tile atlas
    r_stain = np.sqrt(((xx - 0.34) * 1.1) ** 2 + ((yy - 0.62) * 1.1) ** 2) + (n_m - 0.5) * 0.14
    ring = np.exp(-((r_stain - 0.24) / 0.045) ** 2) * 0.55 + np.clip((0.22 - r_stain) * 2.2, 0.0, 1.0) * 0.25

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.64 + 0.07 * n_m - 0.16 * holes
    base[..., 1] = 0.63 + 0.07 * n_m - 0.16 * holes
    base[..., 2] = 0.58 + 0.06 * n_m - 0.15 * holes
    stain_col = np.array([0.39, 0.33, 0.23], dtype=np.float32)
    base = base * (1.0 - 0.42 * ring[..., None]) + stain_col * (0.42 * ring[..., None])

    # Edge bevel darkening around tile perimeter
    edge_d = np.minimum(np.minimum(xx, 1.0 - xx), np.minimum(yy, 1.0 - yy))
    edge = np.clip((0.03 - edge_d) / 0.03, 0.0, 1.0)
    base *= (1.0 - 0.22 * edge[..., None])

    rough = np.clip(0.86 + 0.10 * n_m + 0.04 * holes, 0.78, 0.98)
    nor = height_to_normal(0.55 - 0.22 * holes - 0.12 * edge + 0.04 * n_m, strength=2.2)
    return build_pbr_material("Mat_Ceiling_AcousticTile", np.clip(base, 0.12, 0.82), rough, 0.0, nor, normal_strength=0.75)


def _make_ceiling_concrete_slab() -> bpy.types.Material:
    """Rough poured concrete ceiling plenum slab exposed above missing acoustic tiles & stairwell."""
    H, W = 1024, 1024
    col = load_cc0_rgb("factory-concrete.jpg", H, W)
    nor = load_cc0_rgb("plastered_wall_03-normal.jpg", H, W)
    n_m = fbm(H, W, 6, 6, 4, seed=433)
    col = col * (0.87 + 0.22 * n_m[..., None]) + 0.025
    rough = np.clip(0.84 + 0.12 * n_m, 0.72, 0.98)
    return build_pbr_material("Mat_Ceiling_ConcreteSlab", np.clip(col, 0.23, 0.74), rough, 0.0, nor, normal_strength=0.45)


def _make_tbar_aluminum() -> bpy.types.Material:
    H, W = 512, 512
    n_b = fbm(H, W, 6, 36, 3, seed=449)
    n_d = fbm(H, W, 12, 12, 3, seed=457)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.58 + 0.08 * n_b - 0.10 * n_d
    base[..., 1] = 0.60 + 0.08 * n_b - 0.10 * n_d
    base[..., 2] = 0.59 + 0.07 * n_b - 0.09 * n_d
    rough = np.clip(0.32 + 0.22 * n_d + 0.08 * n_b, 0.22, 0.68)
    metal = np.clip(0.76 - 0.18 * n_d, 0.45, 0.90)
    nor = height_to_normal(0.5 + 0.06 * n_b, strength=1.2)
    return build_pbr_material("Mat_Ceiling_TBar", base, rough, metal, nor, normal_strength=0.45)


def _make_hvac_galvanized() -> bpy.types.Material:
    H, W = 512, 512
    n_sp = fbm(H, W, 22, 22, 4, seed=467)
    n_g = fbm(H, W, 8, 8, 4, seed=479)
    rust = np.clip((n_g - 0.68) * 3.5, 0.0, 1.0)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.44 + 0.12 * n_sp - 0.06 * rust
    base[..., 1] = 0.46 + 0.11 * n_sp - 0.18 * rust
    base[..., 2] = 0.47 + 0.11 * n_sp - 0.24 * rust
    rough = np.clip(0.34 + 0.26 * n_g + 0.28 * rust, 0.24, 0.92)
    metal = np.clip(0.84 - 0.50 * rust, 0.20, 0.94)
    nor = height_to_normal(0.5 + 0.08 * n_sp + 0.10 * rust, strength=1.8)
    return build_pbr_material("Mat_HVAC_Galvanized", np.clip(base, 0.08, 0.78), rough, metal, nor, normal_strength=0.6)


def _make_rusted_pipe() -> bpy.types.Material:
    H, W = 512, 512
    col = load_cc0_rgb("rusty_metal_02-color.jpg", H, W)
    nor = load_cc0_rgb("rusty_metal_02-normal.jpg", H, W)
    rgh = load_cc0_rgb("rusty_metal_02-rough.jpg", H, W)[..., 0]
    n_m = fbm(H, W, 8, 8, 4, seed=503)
    # Blend faded institutional olive-grey pipe paint with exposed CC0 rust
    paint = np.array([0.28, 0.31, 0.28], dtype=np.float32)
    rust_m = np.clip((n_m - 0.42) * 2.5, 0.0, 1.0)
    base = paint * (1.0 - rust_m[..., None]) + col * 0.85 * rust_m[..., None]
    rough = np.clip(0.48 + 0.38 * rgh, 0.30, 0.95)
    metal = np.clip(0.55 - 0.35 * rust_m, 0.15, 0.72)
    return build_pbr_material("Mat_Metal_RustedPipe", np.clip(base, 0.05, 0.75), rough, metal, nor, normal_strength=0.85)


def _make_painted_steel_frame(name: str, rgb: Tuple[float, float, float], seed: int, metal_base: float = 0.42) -> bpy.types.Material:
    H, W = 512, 512
    col_r = load_cc0_rgb("rusty_metal_02-color.jpg", H, W)
    nor_r = load_cc0_rgb("rusty_metal_02-normal.jpg", H, W)
    n_m = fbm(H, W, 10, 10, 4, seed=seed)
    n_f = fbm(H, W, 32, 32, 3, seed=seed + 17)
    chip = np.clip((n_m - 0.67) * 3.8, 0.0, 1.0)
    c = np.array(rgb, dtype=np.float32)
    base = c * (0.85 + 0.24 * n_f[..., None]) * (1.0 - 0.75 * chip[..., None]) + col_r * 0.65 * (0.75 * chip[..., None])
    rough = np.clip(0.42 + 0.24 * n_m + 0.24 * chip, 0.24, 0.92)
    metal = np.clip(metal_base + 0.28 * chip, 0.10, 0.85)
    return build_pbr_material(name, np.clip(base, 0.04, 0.85), rough, metal, nor_r, normal_strength=0.45)


def _make_brushed_steel(nosing: bool = False) -> bpy.types.Material:
    H, W = 512, 512
    n_b = fbm(H, W, 6, 44, 4, seed=541)
    n_g = fbm(H, W, 10, 10, 3, seed=557)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.56 + 0.12 * n_b - 0.12 * n_g
    base[..., 1] = 0.57 + 0.12 * n_b - 0.12 * n_g
    base[..., 2] = 0.58 + 0.11 * n_b - 0.11 * n_g
    rough = np.clip(0.24 + 0.22 * n_g + 0.08 * n_b, 0.16, 0.62)
    metal = np.clip(0.88 - 0.16 * n_g, 0.60, 0.96)
    nor = height_to_normal(0.5 + 0.08 * n_b, strength=1.5)
    if nosing:
        rough = 0.38 + 0.06 * n_g
        metal = 0.60 + 0.10 * n_b
        return build_pbr_material("Mat_Stair_BrushedNosing", base * 0.78, rough, metal, nor, normal_strength=0.20)
    return build_pbr_material("Mat_Metal_BrushedSteel", np.clip(base, 0.15, 0.82), rough, metal, nor, normal_strength=0.45)


def _make_trim_baseboard() -> bpy.types.Material:
    H, W = 256, 512
    y_up = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    n_m = fbm(H, W, 8, 16, 4, seed=571)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.11 + 0.04 * n_m
    base[..., 1] = 0.13 + 0.04 * n_m
    base[..., 2] = 0.125 + 0.04 * n_m
    tide = np.exp(-((y_up - 0.26) / 0.14) ** 2) * (0.4 + 0.6 * n_m)
    base = base * (1.0 - 0.42 * tide[..., None]) + np.array([0.32, 0.30, 0.25], dtype=np.float32) * (0.42 * tide[..., None])
    rough = np.clip(0.56 + 0.26 * tide + 0.12 * n_m, 0.38, 0.94)
    nor = height_to_normal(0.5 + 0.08 * n_m, strength=1.8)
    return build_pbr_material("Mat_Trim_Baseboard", base, rough, 0.08, nor, normal_strength=0.55)


def _make_trim_bumper_rail() -> bpy.types.Material:
    H, W = 256, 512
    y_up = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    n_h = fbm(H, W, 16, 6, 4, seed=587)
    n_f = fbm(H, W, 24, 24, 3, seed=593)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.25 + 0.06 * n_f
    base[..., 1] = 0.28 + 0.06 * n_f
    base[..., 2] = 0.26 + 0.05 * n_f
    band = np.exp(-((y_up - 0.50) / 0.22) ** 2)
    scuff = np.clip((n_h * 0.85 + n_f * 0.4 - 0.50) * 3.0, 0.0, 1.0) * band
    base = base * (1.0 - 0.78 * scuff[..., None]) + np.array([0.05, 0.05, 0.048], dtype=np.float32) * (0.78 * scuff[..., None])
    rough = np.clip(0.44 + 0.36 * scuff + 0.12 * n_f, 0.26, 0.92)
    metal = np.clip(0.28 - 0.22 * scuff, 0.04, 0.38)
    nor = height_to_normal(0.5 - 0.14 * scuff + 0.05 * n_h, strength=2.2)
    return build_pbr_material("Mat_Trim_BumperRail", base, rough, metal, nor, normal_strength=0.65)


def _make_wood(name: str, rgb: Tuple[float, float, float], seed: int, rough_base: float = 0.62) -> bpy.types.Material:
    H, W = 512, 512
    n_g = fbm(H, W, 6, 48, 4, seed=seed)
    n_m = fbm(H, W, 10, 10, 3, seed=seed + 19)
    c = np.array(rgb, dtype=np.float32)
    base = c * (0.78 + 0.30 * n_g[..., None] - 0.12 * n_m[..., None])
    rough = np.clip(rough_base + 0.20 * n_m - 0.08 * n_g, 0.28, 0.94)
    nor = height_to_normal(0.5 + 0.09 * n_g, strength=1.8)
    return build_pbr_material(name, np.clip(base, 0.04, 0.85), rough, 0.0, nor, normal_strength=0.6)


def _make_window_glass() -> bpy.types.Material:
    """Subtle rainy-night dirty glazing placeholder (Track 2 replaces WindowGlass_* shader)."""
    mat = bpy.data.materials.new("Mat_Window_Glass")
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.48, 0.58, 0.64, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["IOR"].default_value = 1.50
    bsdf.inputs["Alpha"].default_value = 0.24
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.72
    mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else "HASHED"
    return mat


# ---------------------------------------------------------------------------
# Hero Prop Materials (Duty Radio, CRT Monitor, Noticeboard, Breaker, Fixtures)
# ---------------------------------------------------------------------------

def _make_radio_dial_material() -> bpy.types.Material:
    """High-res 1024x512 backlit warm-amber institutional VHF frequency dial & S-meter."""
    H, W = 512, 1024
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_g = fbm(H, W, 16, 32, 3, seed=701)

    # Warm incandescent backlit cream-amber dial plate with soft edge vignetting (bulbs at left/right)
    bulb_l = np.exp(-(((xx - 0.24) / 0.34) ** 2 + ((yy - 0.52) / 0.55) ** 2))
    bulb_r = np.exp(-(((xx - 0.74) / 0.34) ** 2 + ((yy - 0.52) / 0.55) ** 2))
    glow = np.clip(0.32 + 0.68 * np.maximum(bulb_l, bulb_r), 0.18, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = (0.92 - 0.08 * n_g) * glow
    base[..., 1] = (0.64 - 0.06 * n_g) * glow
    base[..., 2] = (0.26 - 0.04 * n_g) * glow

    # Dark outer frame border
    border = (xx < 0.025) | (xx > 0.975) | (yy < 0.05) | (yy > 0.95)
    base[border] = (0.06, 0.05, 0.04)

    # Horizontal frequency scale tracks (VHF 144-174 MHz + CH-01..CH-12)
    ink = (0.09, 0.07, 0.05)
    base[220:226, 55:720] = ink
    base[330:335, 55:720] = ink
    # Tick marks along frequency rail
    for i in range(41):
        tx = 60 + i * 16
        tall = 42 if i % 5 == 0 else 22
        base[220 - tall : 222, tx : tx + 3] = ink
        if i % 2 == 0:
            base[332 : 332 + (26 if i % 4 == 0 else 14), tx : tx + 2] = ink

    # Frequency numbers along top scale
    for idx, lbl in enumerate(("148", "152", "156", "160", "164", "168", "172")):
        draw_text(base, lbl, 54 + idx * 96, 118, scale=4, color=ink, alpha=0.92)
    draw_text(base, "VHF DISPATCH  MHZ", 62, 52, scale=4, color=(0.14, 0.09, 0.05), alpha=0.9)
    draw_text(base, "CH01   CH04   CH08   EMG-12", 62, 378, scale=3, color=ink, alpha=0.9)

    # Red analog tuning needle sitting near CH-04 (~156.8 MHz)
    base[105:365, 344:351] = (0.86, 0.14, 0.08)

    # Right-side S-meter sub-panel box (x in [760..975], y in [95..415])
    base[95:103, 760:975] = ink
    base[407:415, 760:975] = ink
    base[95:415, 760:768] = ink
    base[95:415, 967:975] = ink
    # Arc ticks & S-meter needle
    cx_m, cy_m = 868, 375
    for ang_deg in range(-48, 52, 8):
        rad = math.radians(ang_deg)
        for r_px in range(155, 180):
            px = int(cx_m + math.sin(rad) * r_px)
            py = int(cy_m - math.cos(rad) * r_px)
            if 0 <= py < H and 0 <= px < W:
                base[py - 1 : py + 2, px - 1 : px + 2] = (0.78, 0.14, 0.08) if ang_deg > 18 else ink
    # Deflected needle pointing at +20dB
    rad_n = math.radians(14)
    for r_px in range(18, 175):
        px = int(cx_m + math.sin(rad_n) * r_px)
        py = int(cy_m - math.cos(rad_n) * r_px)
        if 0 <= py < H and 0 <= px < W:
            base[py - 1 : py + 2, px - 1 : px + 2] = (0.82, 0.12, 0.06)
    draw_text(base, "SIG", 832, 305, scale=4, color=ink, alpha=0.92)

    emi = np.clip(base * 0.95, 0.0, 1.0)
    rough = np.full((H, W), 0.14, dtype=np.float32)
    return build_pbr_material(
        "Mat_Radio_Dial",
        albedo=base,
        roughness=rough,
        metallic=0.0,
        emissive=emi,
        emissive_strength=2.2,
    )


def _make_radio_faceplate_material() -> bpy.types.Material:
    H, W = 512, 1024
    n_b = fbm(H, W, 6, 48, 3, seed=719)
    n_g = fbm(H, W, 14, 14, 3, seed=727)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.24 + 0.06 * n_b - 0.06 * n_g
    base[..., 1] = 0.26 + 0.06 * n_b - 0.06 * n_g
    base[..., 2] = 0.24 + 0.05 * n_b - 0.05 * n_g
    # Crisp silkscreened labels
    draw_text(base, "NORTH-WING VHF  DR-408", 52, 16, scale=3, color=(0.76, 0.75, 0.68), alpha=0.86)
    draw_text(base, "SQL", 515, 425, scale=3, color=(0.74, 0.73, 0.66), alpha=0.85)
    draw_text(base, "VOL", 650, 425, scale=3, color=(0.74, 0.73, 0.66), alpha=0.85)
    draw_text(base, "TUNE", 805, 425, scale=3, color=(0.74, 0.73, 0.66), alpha=0.85)
    rough = np.clip(0.36 + 0.22 * n_g + 0.08 * n_b, 0.22, 0.75)
    metal = np.clip(0.68 - 0.18 * n_g, 0.35, 0.85)
    nor = height_to_normal(0.5 + 0.06 * n_b, strength=1.4)
    return build_pbr_material("Mat_Radio_Faceplate", np.clip(base, 0.05, 0.85), rough, metal, nor, normal_strength=0.45)


def _make_crt_screen_material() -> bpy.types.Material:
    """Dedicated UV [0..1] curved CRT glass screen (fallback monochrome CCTV raster; Track 3 overrides)."""
    H, W = 512, 512
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_s = fbm(H, W, 64, 64, 2, seed=743)
    scan = 0.82 + 0.18 * np.sin(yy * math.pi * 180.0)
    r2 = ((xx - 0.5) * 1.9) ** 2 + ((yy - 0.5) * 1.9) ** 2
    vig = np.clip(1.0 - 0.55 * r2, 0.18, 1.0)

    # Dark phosphor-green/slate standby CCTV raster with subtle static & camera stamp
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = (0.08 + 0.06 * n_s) * scan * vig
    base[..., 1] = (0.14 + 0.09 * n_s) * scan * vig
    base[..., 2] = (0.12 + 0.08 * n_s) * scan * vig
    draw_text(base, "CAM-02  CORRIDOR N", 34, 34, scale=3, color=(0.56, 0.72, 0.64), alpha=0.88)
    draw_text(base, "NO SIGNAL / STBY", 118, 240, scale=4, color=(0.48, 0.66, 0.58), alpha=0.80)
    draw_text(base, "02:14:09  CH-B", 34, 452, scale=3, color=(0.46, 0.62, 0.54), alpha=0.82)

    emi = np.clip(base * 1.15, 0.0, 1.0)
    rough = np.full((H, W), 0.10, dtype=np.float32)
    return build_pbr_material(
        "Mat_CRT_Screen",
        albedo=base,
        roughness=rough,
        metallic=0.05,
        emissive=emi,
        emissive_strength=1.1,
    )


def _make_noticeboard_papers_material() -> bpy.types.Material:
    """1024x1024 aged paper atlas (2x2 grid of 4 distinct yellowed damp-edged institutional notices).

    Mapped onto physically curved 3D paper sheets pinned with real 3D pushpins!
    """
    H, W = 1024, 1024
    n_p = fbm(H, W, 10, 10, 4, seed=769)
    n_f = fbm(H, W, 48, 48, 3, seed=773)

    # Aged yellowed manila/ivory paper stock (matte, never glowing!)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.66 + 0.07 * n_p - 0.04 * n_f
    base[..., 1] = 0.62 + 0.06 * n_p - 0.04 * n_f
    base[..., 2] = 0.51 + 0.05 * n_p - 0.04 * n_f

    # Add damp water-stain edges per quadrant (2x2 sheets)
    for qy in range(2):
        for qx in range(2):
            y0, y1 = qy * 512, (qy + 1) * 512
            x0, x1 = qx * 512, (qx + 1) * 512
            sub_y = np.linspace(0.0, 1.0, 512, dtype=np.float32)[:, None]
            sub_x = np.linspace(0.0, 1.0, 512, dtype=np.float32)[None, :]
            edge = np.minimum(np.minimum(sub_x, 1.0 - sub_x), np.minimum(sub_y, 1.0 - sub_y))
            damp = np.clip((0.12 - edge) / 0.12, 0.0, 1.0) * (0.45 + 0.55 * n_p[y0:y1, x0:x1])
            base[y0:y1, x0:x1] *= (1.0 - 0.30 * damp[..., None])
            # Slight per-sheet paper tint shift
            tint = [(1.0, 0.99, 0.95), (0.94, 0.96, 0.91), (0.98, 0.93, 0.84), (0.93, 0.91, 0.88)][qy * 2 + qx]
            base[y0:y1, x0:x1] *= np.array(tint, dtype=np.float32)[None, None, :]

    ink = (0.14, 0.13, 0.12)
    red_ink = (0.52, 0.14, 0.11)

    # Quadrant 0 (top-left): Night Shift Rounds Sheet
    draw_text(base, "NIGHT SHIFT ROUNDS", 46, 44, scale=4, color=ink)
    base[86:92, 42:468] = ink
    for idx, line in enumerate((
        "21:30  EAST CORRIDOR   OK",
        "22:00  DUTY RECORDS    OK",
        "23:15  FIRE DOOR SEAL  CHK",
        "00:30  STAIR LANDING   OK",
        "01:15  2F GALLERY      --",
        "02:00  BREAKER TRIP    !!",
    )):
        draw_text(base, line, 44, 118 + idx * 44, scale=3, color=red_ink if "!!" in line else ink)
        base[148 + idx * 44 : 150 + idx * 44, 42:468] = (0.44, 0.41, 0.36)
    draw_text(base, "LOG KEYS BEFORE 06:00", 48, 418, scale=3, color=ink, alpha=0.78)

    # Quadrant 1 (top-right): Electrical Fault Memo
    draw_text(base, "MAINTENANCE MEMO 4B", 554, 44, scale=4, color=red_ink)
    base[86:92, 550:978] = red_ink
    for idx, line in enumerate((
        "SUB-PANEL B2 IN DUTY RM",
        "MAIN RELAY TRIPS ON WET",
        "SEAL LEAK AT N RADIATOR",
        "DO NOT FORCE FIRE DOOR",
        "USE 2F VHF ON CH-04 IF",
        "LINE PHONE DROPS OUT",
    )):
        draw_text(base, line, 554, 124 + idx * 46, scale=3, color=ink)
    draw_text(base, "SIGNED: H. KOWALSKI", 564, 426, scale=3, color=(0.18, 0.22, 0.34), alpha=0.84)

    # Quadrant 2 (bottom-left): Floor Schematic Diagram
    draw_text(base, "ANNEX WING B - 1F PLAN", 44, 554, scale=4, color=ink)
    # Draw architectural box schematic lines
    base[610:910, 62:68] = ink
    base[610:910, 446:452] = ink
    base[610:616, 62:452] = ink
    base[904:910, 62:452] = ink
    base[610:910, 268:274] = ink
    base[610:910, 356:362] = ink
    base[710:716, 62:362] = ink
    draw_text(base, "DUTY RM", 98, 765, scale=3, color=ink)
    draw_text(base, "BRK", 150, 650, scale=3, color=red_ink)
    draw_text(base, "STAIR", 368, 760, scale=2, color=ink)
    draw_text(base, "EXIT", 282, 652, scale=3, color=red_ink)
    draw_text(base, "FIRE DOOR NORTH", 96, 944, scale=3, color=ink)

    # Quadrant 3 (bottom-right): Radio Dispatch Extensions
    draw_text(base, "DISPATCH CHANNELS", 560, 554, scale=4, color=ink)
    base[596:602, 556:974] = ink
    for idx, line in enumerate((
        "CH-01  GATEHOUSE",
        "CH-04  NIGHT DISPATCH",
        "CH-07  BOILER / PUMP",
        "CH-09  MAINTENANCE",
        "CH-12  EMERGENCY",
    )):
        draw_text(base, line, 560, 634 + idx * 50, scale=3, color=red_ink if "CH-04" in line else ink)
    draw_text(base, "2F DESK TRANSCEIVER", 562, 926, scale=3, color=ink, alpha=0.80)

    rough = np.clip(0.84 + 0.12 * n_p + 0.04 * n_f, 0.74, 0.98)
    nor = height_to_normal(0.5 + 0.08 * n_p + 0.03 * n_f, strength=1.4)
    return build_pbr_material("Mat_Notice_Papers", np.clip(base, 0.06, 0.80), rough, 0.0, nor, normal_strength=0.4)


def _make_breaker_enamel_material() -> bpy.types.Material:
    H, W = 1024, 1024
    y_up = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    x_u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_m = fbm(H, W, 6, 6, 5, seed=809)
    n_f = fbm(H, W, 32, 32, 4, seed=821)
    n_d = fbm(H, W, 4, 28, 4, seed=829)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.28 + 0.07 * n_m + 0.03 * n_f
    base[..., 1] = 0.32 + 0.07 * n_m + 0.03 * n_f
    base[..., 2] = 0.33 + 0.06 * n_m + 0.02 * n_f
    rough = 0.56 + 0.20 * n_m + 0.08 * n_f
    metal = np.full((H, W), 0.36, dtype=np.float32)
    height = 0.52 + 0.06 * n_f

    edge_d = np.minimum(np.minimum(x_u, 1.0 - x_u), np.minimum(y_up, 1.0 - y_up))
    edge = np.clip((0.045 - edge_d) / 0.045, 0.0, 1.0)
    rust = np.clip((edge * 0.95 + n_m * 0.80 - 0.92) * 3.0, 0.0, 1.0)
    rust_col = np.array([0.22, 0.105, 0.058], dtype=np.float32)
    base = base * (1.0 - 0.76 * rust[..., None]) + rust_col * (0.76 * rust[..., None])
    rough = rough * (1.0 - 0.82 * rust) + 0.92 * (0.82 * rust)
    metal = metal * (1.0 - 0.65 * rust) + 0.16 * (0.65 * rust)
    height += 0.14 * rust

    drip = np.clip((n_d - 0.56) * 2.8, 0.0, 1.0) * np.clip((y_up - 0.25) / 0.75, 0.0, 1.0)
    base *= (1.0 - 0.34 * drip[..., None])

    # Embossed high-voltage yellow/black warning plate on front center
    in_plate = (x_u >= 0.22) & (x_u <= 0.62) & (y_up >= 0.44) & (y_up <= 0.74)
    border = in_plate & ((x_u < 0.245) | (x_u > 0.595) | (y_up < 0.465) | (y_up > 0.715))
    plate_rgb = np.where(border[..., None], np.array([0.05, 0.05, 0.045], dtype=np.float32), np.array([0.68, 0.54, 0.15], dtype=np.float32) * (0.85 + 0.15 * n_f[..., None]))
    base = np.where(in_plate[..., None], plate_rgb, base)
    draw_text(base, "DANGER", 285, 315, scale=5, color=(0.06, 0.05, 0.04), alpha=0.95)
    draw_text(base, "440V MAIN", 268, 385, scale=4, color=(0.06, 0.05, 0.04), alpha=0.92)
    draw_text(base, "PANEL B2", 280, 445, scale=4, color=(0.06, 0.05, 0.04), alpha=0.90)
    height += 0.03 * in_plate.astype(np.float32)

    nor = height_to_normal(height, strength=2.4)
    return build_pbr_material("Mat_Breaker_Enamel", np.clip(base, 0.03, 0.85), np.clip(rough, 0.24, 0.96), metal, nor)


def _make_emissive_solid(
    name: str,
    albedo_rgb: Tuple[float, float, float],
    emi_rgb: Tuple[float, float, float],
    emi_strength: float,
    roughness: float = 0.22,
) -> bpy.types.Material:
    H, W = 64, 64
    base = np.broadcast_to(np.array(albedo_rgb, dtype=np.float32), (H, W, 3)).copy()
    emi = np.broadcast_to(np.array(emi_rgb, dtype=np.float32), (H, W, 3)).copy()
    rgh = np.full((H, W), roughness, dtype=np.float32)
    return build_pbr_material(name, base, rgh, 0.0, emissive=emi, emissive_strength=emi_strength)


def _make_plaque_material(name: str, line1: str, line2: str, bg_rgb: Tuple[float, float, float]) -> bpy.types.Material:
    H, W = 192, 512
    n_f = fbm(H, W, 16, 32, 3, seed=911 + len(name) * 13)
    base = np.broadcast_to(np.array(bg_rgb, dtype=np.float32), (H, W, 3)).copy()
    base *= (0.86 + 0.22 * n_f[..., None])
    # Scratched enamel border
    ink = (0.76, 0.74, 0.66)
    base[12:16, 14:W - 14] = ink
    base[H - 16:H - 12, 14:W - 14] = ink
    base[12:H - 12, 14:18] = ink
    base[12:H - 12, W - 18:W - 14] = ink
    draw_text(base, line1, 34, 40, scale=5, color=ink, alpha=0.92)
    base[96:100, 34:W - 34] = ink
    draw_text(base, line2, 34, 118, scale=3, color=ink, alpha=0.84)
    rough = np.clip(0.56 + 0.24 * n_f, 0.34, 0.92)
    nor = height_to_normal(0.5 + 0.06 * n_f, strength=1.2)
    return build_pbr_material(name, np.clip(base, 0.04, 0.84), rough, 0.22, nor, normal_strength=0.4)


# ---------------------------------------------------------------------------
# Master Material Registry
# ---------------------------------------------------------------------------

def create_m1_materials() -> Dict[str, bpy.types.Material]:
    """Build and return the complete M1 PBR material library."""
    mats: Dict[str, bpy.types.Material] = {}

    # 1. Non-repeating 8m/6m institutional wall atlases
    mats["wall_corridor"] = _build_institutional_wall_atlas(
        "Mat_Wall_Corridor",
        seed=101,
        dado_rgb=(0.18, 0.28, 0.26),
        upper_rgb=(0.64, 0.62, 0.55),
        dado_frac=0.40,
        seep_positions=(0.11, 0.44, 0.73, 0.91),
        peel_spots=((0.19, 0.28, 0.036), (0.56, 0.66, 0.042), (0.83, 0.32, 0.032)),
        damp_intensity=0.42,
        is_concrete_wall=False,
    )
    mats["wall_sideroom"] = _build_institutional_wall_atlas(
        "Mat_Wall_SideRoom",
        seed=203,
        dado_rgb=(0.17, 0.25, 0.24),
        upper_rgb=(0.60, 0.58, 0.51),
        dado_frac=0.40,
        seep_positions=(0.18, 0.39, 0.68, 0.87),
        peel_spots=((0.27, 0.58, 0.045), (0.62, 0.26, 0.038), (0.81, 0.71, 0.034)),
        damp_intensity=0.52,
        is_concrete_wall=False,
    )
    mats["wall_stair"] = _build_institutional_wall_atlas(
        "Mat_Wall_StairConcrete",
        seed=307,
        dado_rgb=(0.36, 0.37, 0.35),
        upper_rgb=(0.45, 0.46, 0.43),
        dado_frac=0.35,
        seep_positions=(0.16, 0.52, 0.82),
        peel_spots=((0.34, 0.48, 0.038), (0.71, 0.62, 0.044)),
        damp_intensity=0.40,
        is_concrete_wall=True,
    )
    mats["wall_upper"] = _build_institutional_wall_atlas(
        "Mat_Wall_UpperGallery",
        seed=409,
        dado_rgb=(0.20, 0.26, 0.25),
        upper_rgb=(0.61, 0.59, 0.53),
        dado_frac=0.38,
        seep_positions=(0.22, 0.59, 0.84),
        peel_spots=((0.14, 0.64, 0.040), (0.48, 0.30, 0.035), (0.76, 0.54, 0.042)),
        damp_intensity=0.44,
        is_concrete_wall=False,
    )

    # 2. Floors & wet puddles
    mats["floor_corridor"] = _make_corridor_linoleum()
    mats["floor_sideroom"] = _make_sideroom_tile()
    mats["floor_concrete"] = _make_stair_concrete()
    mats["floor_upper_plank"] = _make_upper_plank()
    mats["wet_puddle"] = _make_wet_puddle()

    # 3. Ceilings, plenum, HVAC, conduits & pipes
    mats["ceiling_tile"] = _make_acoustic_ceiling_tile()
    mats["ceiling_slab"] = _make_ceiling_concrete_slab()
    mats["ceiling_tbar"] = _make_tbar_aluminum()
    mats["hvac_duct"] = _make_hvac_galvanized()
    mats["rusted_pipe"] = _make_rusted_pipe()
    mats["cable_rubber"] = _make_painted_steel_frame("Mat_Cable_Rubber", (0.08, 0.085, 0.085), 511, metal_base=0.04)

    # 4. Architectural trim, door/window frames & metals
    mats["trim_baseboard"] = _make_trim_baseboard()
    mats["trim_bumper"] = _make_trim_bumper_rail()
    mats["trim_dado"] = _make_wood("Mat_Trim_DadoWood", (0.28, 0.24, 0.19), 521, rough_base=0.66)
    mats["door_frame"] = _make_painted_steel_frame("Mat_Metal_DoorFrame", (0.16, 0.19, 0.19), 523, metal_base=0.48)
    mats["door_steel"] = _make_painted_steel_frame("Mat_Metal_DoorSteel", (0.26, 0.31, 0.29), 529, metal_base=0.38)
    mats["window_frame"] = _make_painted_steel_frame("Mat_Window_Frame", (0.14, 0.16, 0.17), 533, metal_base=0.52)
    mats["window_sill"] = _make_painted_steel_frame("Mat_Window_Sill", (0.50, 0.49, 0.45), 537, metal_base=0.05)
    mats["window_glass"] = _make_window_glass()
    mats["brushed_steel"] = _make_brushed_steel()
    mats["stair_nosing"] = _make_brushed_steel(nosing=True)
    mats["brass"] = _make_painted_steel_frame("Mat_Metal_Brass", (0.62, 0.51, 0.26), 547, metal_base=0.78)
    mats["valve_red"] = _make_painted_steel_frame("Mat_Metal_ValveRed", (0.48, 0.11, 0.08), 557, metal_base=0.25)
    mats["cabinet_steel"] = _make_painted_steel_frame("Mat_Furniture_Steel", (0.27, 0.31, 0.30), 563, metal_base=0.42)
    mats["rack_steel"] = _make_painted_steel_frame("Mat_Furniture_RackSteel", (0.23, 0.24, 0.23), 569, metal_base=0.58)
    mats["desk_wood"] = _make_wood("Mat_Furniture_DeskWood", (0.24, 0.19, 0.14), 577, rough_base=0.62)
    mats["cardboard"] = _make_wood("Mat_Prop_Cardboard", (0.44, 0.34, 0.23), 583, rough_base=0.88)
    mats["ceramic_mug"] = _make_painted_steel_frame("Mat_Prop_Ceramic", (0.72, 0.70, 0.64), 599, metal_base=0.02)

    # 5. Lighting fixtures
    mats["troffer_body"] = _make_painted_steel_frame("Mat_Fixture_TrofferBody", (0.66, 0.68, 0.66), 607, metal_base=0.35)
    mats["troffer_tube"] = _make_emissive_solid(
        "Mat_Fixture_FluorescentTube",
        albedo_rgb=(0.82, 0.88, 0.85),
        emi_rgb=(0.74, 0.96, 0.90),
        emi_strength=0.15,  # Boosted during Power-On bake/render; subtle glass look in GLB
        roughness=0.18,
    )
    mats["bulkhead_glass"] = _make_emissive_solid(
        "Mat_Fixture_BulkheadAmber",
        albedo_rgb=(0.92, 0.64, 0.30),
        emi_rgb=(1.0, 0.60, 0.22),
        emi_strength=3.2,
        roughness=0.22,
    )

    # 6. Hero Props
    mats["radio_chassis"] = _make_painted_steel_frame("Mat_Radio_Chassis", (0.20, 0.23, 0.21), 613, metal_base=0.52)
    mats["radio_faceplate"] = _make_radio_faceplate_material()
    mats["radio_dial"] = _make_radio_dial_material()
    mats["radio_bakelite"] = _make_painted_steel_frame("Mat_Radio_Bakelite", (0.06, 0.06, 0.062), 619, metal_base=0.08)
    mats["radio_chrome"] = _make_brushed_steel()
    mats["radio_led"] = _make_emissive_solid("Mat_Radio_RedLED", (0.85, 0.10, 0.06), (1.0, 0.14, 0.06), 3.0, 0.16)

    mats["crt_plastic"] = _make_painted_steel_frame("Mat_CRT_Plastic", (0.46, 0.44, 0.39), 631, metal_base=0.06)
    mats["crt_bezel"] = _make_painted_steel_frame("Mat_CRT_Bezel", (0.17, 0.18, 0.17), 641, metal_base=0.12)
    mats["crt_screen"] = _make_crt_screen_material()
    mats["crt_led"] = _make_emissive_solid("Mat_CRT_GreenLED", (0.12, 0.82, 0.28), (0.16, 1.0, 0.34), 2.8, 0.18)

    mats["notice_cork"] = _make_wood("Mat_Notice_Cork", (0.38, 0.26, 0.16), 647, rough_base=0.92)
    mats["notice_frame"] = _make_wood("Mat_Notice_WoodFrame", (0.22, 0.15, 0.10), 653, rough_base=0.56)
    mats["notice_papers"] = _make_noticeboard_papers_material()
    mats["pushpin_red"] = _make_painted_steel_frame("Mat_Pushpin_Red", (0.64, 0.12, 0.10), 661, metal_base=0.08)

    mats["breaker_enamel"] = _make_breaker_enamel_material()
    mats["breaker_lever_red"] = _make_painted_steel_frame("Mat_Breaker_LeverRed", (0.62, 0.11, 0.08), 673, metal_base=0.12)
    mats["breaker_led"] = _make_emissive_solid("Mat_Breaker_LED", (0.90, 0.12, 0.05), (1.0, 0.16, 0.05), 3.8, 0.16)

    # Small physical riveted wall plaques (NOT huge glowing webpage banners!)
    mats["plaque_duty"] = _make_plaque_material("Mat_Plaque_DutyRoom", "DUTY RECORDS", "PANEL B2 / ACCESS", (0.14, 0.21, 0.20))
    mats["plaque_stair"] = _make_plaque_material("Mat_Plaque_EastStair", "EAST STAIR", "LEVEL 2 GALLERY", (0.15, 0.21, 0.20))
    mats["plaque_restricted"] = _make_plaque_material("Mat_Plaque_Sealed", "SEALED WING", "NO ACCESS", (0.32, 0.14, 0.12))

    return mats
