"""Build real-scale worn Heavy Steel Fire Door Assembly (fire-door-assembly.glb).

Dimensions match solo-layout DOOR opening: 1.24m W x 2.18m H x 0.12m D.
Exports two cleanly named nodes:
  - FireDoorFrame (origin at bottom-center of opening)
  - FireDoorLeaf  (origin at east hinge axis X=+0.62m so Y-rotation swings it cleanly)
Includes real-world contact wear: glossy dark hand-grease smudge around pushbar (~1.0m),
rubber boot kick scuffs along bottom 0.35m, chipped edge paint, wired vision slit glass,
heavy panic crash-bar, hydraulic closer, and three knuckle butt hinges.
"""

from __future__ import annotations

import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from pbr_wear import (
    add_beveled_box,
    add_cylinder,
    box_project_uvs,
    build_pbr_material,
    clear_scene,
    export_glb,
    fbm,
    finalize_mesh,
    height_to_normal,
    render_raking_preview,
)

DOOR_W = 1.24
DOOR_H = 2.18
DOOR_D = 0.12
LEAF_W = 1.16
LEAF_H = 2.13
LEAF_T = 0.056


def _make_door_enamel_material() -> bpy.types.Material:
    """1024x1024 institutional grey-green steel enamel with hand-grease, boot scuffs, chipped edges."""
    H, W = 1024, 1024
    # v=0 is bottom (floor), v=1 is top (2.13m); u=0 is latch edge (west), u=1 is hinge edge (east)
    yy = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]  # row 0 = top (v=1)
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]  # col 0 = u=0 (latch side)

    n_macro = fbm(H, W, 6, 6, 5, seed=401)
    n_micro = fbm(H, W, 32, 32, 4, seed=409)
    n_streaks = fbm(H, W, 4, 24, 4, seed=421)
    n_horiz = fbm(H, W, 28, 5, 4, seed=433)

    # Base institutional grey-green painted steel (#6d7b73) so dark hand-grease & scuffs read crisply
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.34 + 0.08 * n_macro + 0.03 * n_micro
    base[..., 1] = 0.39 + 0.08 * n_macro + 0.03 * n_micro
    base[..., 2] = 0.36 + 0.07 * n_macro + 0.02 * n_micro

    rough = 0.72 + 0.14 * n_macro + 0.07 * n_micro
    metal = np.full((H, W), 0.18, dtype=np.float32)
    height = 0.55 + 0.06 * n_micro + 0.04 * n_macro
    ao = np.ones((H, W), dtype=np.float32)

    # Subtle grime gradient near bottom & top edges
    bottom_damp = np.clip((0.26 - yy) / 0.26, 0.0, 1.0) ** 1.6
    top_dust = np.clip((yy - 0.84) / 0.16, 0.0, 1.0) ** 1.8
    base *= (1.0 - 0.32 * bottom_damp[..., None] * (0.5 + 0.5 * n_streaks[..., None]))
    base *= (1.0 - 0.18 * top_dust[..., None])
    ao *= (1.0 - 0.28 * bottom_damp - 0.15 * top_dust)

    # 1. GLOSSY DARK HAND-GREASE SMUDGE around panic pushbar (y ~ 1.0m -> v ~ 0.47, latch side u ~ 0.14..0.55)
    g1 = np.exp(-(((xx - 0.28) / 0.19) ** 2 + ((yy - 0.50) / 0.11) ** 2))
    g2 = np.exp(-(((xx - 0.56) / 0.22) ** 2 + ((yy - 0.47) / 0.08) ** 2))
    g3 = np.exp(-(((xx - 0.12) / 0.09) ** 2 + ((yy - 0.54) / 0.14) ** 2))
    grease = np.clip((g1 * 0.95 + g2 * 0.58 + g3 * 0.72) * (0.55 + 0.75 * n_macro), 0.0, 1.0)
    # Hand grease darkens paint into oily brown-charcoal AND makes it noticeably glossier (low roughness)
    grease_col = np.array([0.075, 0.072, 0.062], dtype=np.float32)
    base = base * (1.0 - 0.68 * grease[..., None]) + grease_col * (0.68 * grease[..., None])
    rough = rough * (1.0 - 0.68 * grease) + 0.21 * (0.68 * grease)

    # 2. RUBBER BOOT KICK SCUFFS along bottom 0.36m (v < 0.17)
    kick_band = np.clip((0.185 - yy) / 0.185, 0.0, 1.0)
    scuff_arcs = np.clip((n_horiz * 0.7 + n_micro * 0.5 - 0.48) * 3.1, 0.0, 1.0)
    scuffs = np.clip(kick_band * scuff_arcs * (0.5 + 0.8 * np.exp(-((xx - 0.38) / 0.35) ** 2)), 0.0, 1.0)
    scuff_col = np.array([0.045, 0.044, 0.042], dtype=np.float32)
    base = base * (1.0 - 0.82 * scuffs[..., None]) + scuff_col * (0.82 * scuffs[..., None])
    rough = rough * (1.0 - 0.55 * scuffs) + 0.86 * (0.55 * scuffs)
    height -= 0.10 * scuffs

    # 3. CHIPPED EDGE PAINT & OXIDIZED RUST along latch stile, bottom seam, and hinge edges
    edge_dist = np.minimum(np.minimum(xx, 1.0 - xx), np.minimum(yy, 1.0 - yy))
    edge_mask = np.clip((0.048 - edge_dist) / 0.048, 0.0, 1.0)
    chip_noise = fbm(H, W, 24, 24, 4, seed=457)
    chips = np.clip((edge_mask * 1.15 + 0.18 * bottom_damp + chip_noise - 0.92) * 5.0, 0.0, 1.0)
    rust_patches = np.clip((n_streaks * 0.65 + n_macro * 0.55 + bottom_damp * 0.45 - 0.88) * 4.0, 0.0, 1.0)

    bare_steel = np.array([0.28, 0.29, 0.30], dtype=np.float32)
    rust_col = np.array([0.22, 0.10, 0.055], dtype=np.float32)

    base = base * (1.0 - chips[..., None]) + bare_steel * chips[..., None]
    metal = metal * (1.0 - chips) + 0.86 * chips
    rough = rough * (1.0 - chips) + 0.36 * chips
    height -= 0.18 * chips

    base = base * (1.0 - 0.85 * rust_patches[..., None]) + rust_col * (0.85 * rust_patches[..., None])
    rough = rough * (1.0 - 0.8 * rust_patches) + 0.90 * (0.8 * rust_patches)
    metal = metal * (1.0 - 0.7 * rust_patches) + 0.25 * (0.7 * rust_patches)
    height += 0.08 * rust_patches

    # Fine vertical drip streaks from vision slit & closer
    drip = np.clip((n_streaks - 0.64) * 3.0, 0.0, 1.0) * np.clip((0.88 - yy) / 0.6, 0.0, 1.0) * 0.35
    base *= (1.0 - 0.35 * drip[..., None])

    normal = height_to_normal(height, strength=2.6)
    return build_pbr_material(
        "FireDoor_PaintedSteel",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
        ao=ao,
        normal_strength=1.0,
    )


def _make_hardware_steel_material() -> bpy.types.Material:
    """512x512 brushed worn stainless & steel hardware (panic pushbar, kickplate, hinges)."""
    H, W = 512, 512
    n_brush = fbm(H, W, 4, 48, 4, seed=503)
    n_grime = fbm(H, W, 10, 10, 4, seed=521)
    yy = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.44 + 0.12 * n_brush - 0.18 * (n_grime > 0.62)
    base[..., 1] = 0.45 + 0.12 * n_brush - 0.19 * (n_grime > 0.62)
    base[..., 2] = 0.46 + 0.11 * n_brush - 0.18 * (n_grime > 0.62)

    # Boot scuffs across kickplate/bar
    scuff = np.clip((fbm(H, W, 18, 6, 3, seed=541) - 0.56) * 2.8, 0.0, 1.0) * (1.0 - yy * 0.5)
    base *= (1.0 - 0.55 * scuff[..., None])
    rough = np.clip(0.28 + 0.24 * n_grime + 0.30 * scuff - 0.08 * n_brush, 0.16, 0.88)
    metal = np.clip(0.86 - 0.42 * scuff - 0.20 * (n_grime > 0.68), 0.25, 0.94)
    normal = height_to_normal(0.5 + 0.08 * n_brush - 0.12 * scuff, strength=2.2)

    return build_pbr_material(
        "FireDoor_HardwareSteel",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_dark_frame_material() -> bpy.types.Material:
    """512x512 dark oxidized charcoal steel frame & closer housings."""
    H, W = 512, 512
    n_m = fbm(H, W, 8, 8, 4, seed=601)
    n_f = fbm(H, W, 32, 32, 3, seed=613)
    rust = np.clip((n_m - 0.64) * 3.5, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.11 + 0.05 * n_f + 0.14 * rust
    base[..., 1] = 0.12 + 0.05 * n_f + 0.06 * rust
    base[..., 2] = 0.12 + 0.04 * n_f + 0.02 * rust
    rough = np.clip(0.54 + 0.26 * n_m + 0.20 * rust, 0.30, 0.94)
    metal = np.clip(0.62 - 0.35 * rust + 0.18 * n_f, 0.15, 0.85)
    normal = height_to_normal(0.5 + 0.12 * n_f + 0.10 * rust, strength=2.0)

    return build_pbr_material(
        "FireDoor_DarkSteelFrame",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_wired_glass_material() -> bpy.types.Material:
    """256x256 dusty institutional wired safety glass for the fire-door vision slit."""
    H, W = 256, 256
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    # Diamond wire mesh pattern
    d1 = np.abs(((xx + yy) % 24.0) - 12.0)
    d2 = np.abs(((xx - yy) % 24.0) - 12.0)
    wire = ((d1 < 1.15) | (d2 < 1.15)).astype(np.float32)
    dust = fbm(H, W, 8, 8, 4, seed=677)
    edge = np.clip(
        np.maximum(np.abs(xx / W - 0.5) * 2.0, np.abs(yy / H - 0.5) * 2.0) ** 3.0, 0.0, 1.0
    )

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.22 + 0.12 * dust - 0.14 * wire
    base[..., 1] = 0.27 + 0.11 * dust - 0.16 * wire
    base[..., 2] = 0.25 + 0.09 * dust - 0.15 * wire
    base *= (1.0 - 0.35 * edge[..., None])
    rough = np.clip(0.28 + 0.42 * dust + 0.25 * edge, 0.18, 0.88)
    metal = 0.12 + 0.65 * wire
    normal = height_to_normal(0.5 + 0.14 * wire + 0.06 * dust, strength=1.6)

    return build_pbr_material(
        "FireDoor_WiredGlass",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
        alpha=0.44,
    )


def build_fire_door_assembly(
    out_glb: str | Path,
    preview_png: str | Path | None = None,
) -> dict:
    clear_scene()
    mat_enamel = _make_door_enamel_material()
    mat_hardware = _make_hardware_steel_material()
    mat_frame = _make_dark_frame_material()
    mat_glass = _make_wired_glass_material()
    materials = [mat_enamel, mat_hardware, mat_frame, mat_glass]

    # ------------------------------------------------------------------
    # 1. FireDoorFrame (origin at bottom center of doorway)
    # ------------------------------------------------------------------
    bm_frame = bmesh.new()
    frame_d = 0.175
    jamb_w = 0.048
    # Left (west) & Right (east) steel jambs
    for sx in (-1.0, 1.0):
        jx = sx * (DOOR_W * 0.5 - jamb_w * 0.5)
        add_beveled_box(bm_frame, (jx, 0.0, DOOR_H * 0.5), (jamb_w, frame_d, DOOR_H), bevel=0.005, mat_index=2)
        # Rabbeted doorstop lip inside jamb
        add_beveled_box(
            bm_frame,
            (sx * (DOOR_W * 0.5 - jamb_w - 0.008), 0.022, DOOR_H * 0.5),
            (0.018, 0.044, DOOR_H - 0.04),
            bevel=0.002,
            mat_index=2,
        )
        # Perimeter wall-wrap trim flanges (both sides of wall)
        for sy in (-1.0, 1.0):
            add_beveled_box(
                bm_frame,
                (sx * (DOOR_W * 0.5 + 0.015), sy * (frame_d * 0.5 - 0.009), DOOR_H * 0.5),
                (0.056, 0.018, DOOR_H + 0.04),
                bevel=0.003,
                mat_index=2,
            )

    # Top header jamb + casing flanges
    add_beveled_box(bm_frame, (0.0, 0.0, DOOR_H - 0.026), (DOOR_W + 0.04, frame_d, 0.052), bevel=0.005, mat_index=2)
    for sy in (-1.0, 1.0):
        add_beveled_box(
            bm_frame,
            (0.0, sy * (frame_d * 0.5 - 0.009), DOOR_H + 0.014),
            (DOOR_W + 0.088, 0.018, 0.052),
            bevel=0.003,
            mat_index=2,
        )

    # Brushed steel threshold saddle strip at floor
    add_beveled_box(bm_frame, (0.0, 0.0, 0.008), (DOOR_W - 0.04, frame_d + 0.012, 0.016), bevel=0.004, mat_index=1)

    # Recessed brass/steel strike plate on latch jamb (west side X = -DOOR_W/2)
    add_beveled_box(
        bm_frame,
        (-DOOR_W * 0.5 + jamb_w + 0.002, -0.014, 1.02),
        (0.008, 0.036, 0.135),
        bevel=0.001,
        mat_index=1,
    )

    box_project_uvs(bm_frame, scale=0.85)
    ob_frame = finalize_mesh("FireDoorFrame", bm_frame, materials, location=(0.0, 0.0, 0.0))

    # ------------------------------------------------------------------
    # 2. FireDoorLeaf (origin at east hinge axis X=+DOOR_W/2 -> local X in [-LEAF_W, 0])
    # ------------------------------------------------------------------
    bm_leaf = bmesh.new()
    # Vision slit aperture centered at local x = -0.82 (toward latch side), z in [1.34, 1.94]
    slit_x0, slit_x1 = -0.92, -0.74
    slit_z0, slit_z1 = 1.34, 1.94
    lx0, lx1 = -LEAF_W - 0.02, -0.02
    lz0, lz1 = 0.014, LEAF_H + 0.014

    # Build door slab around the real vision-slit opening with flush hairline internal joints (zero false seams)
    add_beveled_box(
        bm_leaf,
        ((lx0 + lx1) * 0.5, 0.0, (lz0 + slit_z0) * 0.5),
        (lx1 - lx0, LEAF_T, slit_z0 - lz0),
        bevel=0.0,
        mat_index=0,
    )
    add_beveled_box(
        bm_leaf,
        ((lx0 + lx1) * 0.5, 0.0, (slit_z1 + lz1) * 0.5),
        (lx1 - lx0, LEAF_T, lz1 - slit_z1),
        bevel=0.0,
        mat_index=0,
    )
    add_beveled_box(
        bm_leaf,
        ((lx0 + slit_x0) * 0.5, 0.0, (slit_z0 + slit_z1) * 0.5),
        (slit_x0 - lx0, LEAF_T, slit_z1 - slit_z0),
        bevel=0.0,
        mat_index=0,
    )
    add_beveled_box(
        bm_leaf,
        ((slit_x1 + lx1) * 0.5, 0.0, (slit_z0 + slit_z1) * 0.5),
        (lx1 - slit_x1, LEAF_T, slit_z1 - slit_z0),
        bevel=0.0,
        mat_index=0,
    )
    bmesh.ops.remove_doubles(bm_leaf, verts=bm_leaf.verts, dist=0.0005)
    # Bevel only the outer perimeter edges of the door slab
    outer_edges = [
        e for e in bm_leaf.edges
        if len(e.link_faces) == 2 and e.link_faces[0].normal.dot(e.link_faces[1].normal) < 0.5
    ]
    if outer_edges:
        bmesh.ops.bevel(bm_leaf, geom=outer_edges, offset=0.004, segments=2, profile=0.5, affect="EDGES", clamp_overlap=True)

    # Normalize door slab UVs cleanly to [0..1] across door width & height so contact wear aligns!
    box_project_uvs(bm_leaf, bounds_box=(Vector((lx0, -LEAF_T * 0.5, lz0)), Vector((lx1, LEAF_T * 0.5, lz1))))

    # Separate bmesh for hardware so box UVs stay crisp without overwriting panel wear UVs
    bm_hw = bmesh.new()
    front_y = -LEAF_T * 0.5
    back_y = LEAF_T * 0.5

    # Bolted steel glazing bead frame around vision slit (both faces)
    slit_cx = (slit_x0 + slit_x1) * 0.5
    slit_cz = (slit_z0 + slit_z1) * 0.5
    slit_w = slit_x1 - slit_x0
    slit_h = slit_z1 - slit_z0
    for sy in (-1.0, 1.0):
        fy = sy * (LEAF_T * 0.5 + 0.006)
        add_beveled_box(bm_hw, (slit_cx, fy, slit_z0 - 0.012), (slit_w + 0.048, 0.016, 0.024), bevel=0.002, mat_index=2)
        add_beveled_box(bm_hw, (slit_cx, fy, slit_z1 + 0.012), (slit_w + 0.048, 0.016, 0.024), bevel=0.002, mat_index=2)
        add_beveled_box(bm_hw, (slit_x0 - 0.012, fy, slit_cz), (0.024, 0.016, slit_h), bevel=0.002, mat_index=2)
        add_beveled_box(bm_hw, (slit_x1 + 0.012, fy, slit_cz), (0.024, 0.016, slit_h), bevel=0.002, mat_index=2)

    # Wired glass pane seated inside slit
    add_beveled_box(bm_hw, (slit_cx, 0.0, slit_cz), (slit_w - 0.006, 0.010, slit_h - 0.006), bevel=0.0, mat_index=3)

    # Bottom brushed steel kickplates (both faces, 0.34m tall) + countersunk bolts
    for sy in (-1.0, 1.0):
        ky = sy * (LEAF_T * 0.5 + 0.003)
        add_beveled_box(bm_hw, ((lx0 + lx1) * 0.5, ky, 0.195), (LEAF_W - 0.06, 0.006, 0.33), bevel=0.0015, mat_index=1)
        for bx in np.linspace(lx0 + 0.08, lx1 - 0.08, 5):
            for bz in (0.055, 0.335):
                add_cylinder(bm_hw, (bx, ky, bz), (bx, ky + sy * 0.004, bz), 0.0045, segments=8, mat_index=2)

    # Heavy Industrial Panic Crash-Bar on front (-Y / corridor face) at z = 1.01m
    bar_z = 1.01
    # Main chassis rail
    add_beveled_box(bm_hw, (-0.60, front_y - 0.026, bar_z), (0.94, 0.052, 0.072), bevel=0.006, mat_index=1)
    # Depressible stainless touchbar pad (protruding forward)
    add_beveled_box(bm_hw, (-0.56, front_y - 0.064, bar_z), (0.72, 0.036, 0.056), bevel=0.008, mat_index=1)
    # Cast dark steel latch headbox (latch end, x = -1.03) & endcap (hinge end, x = -0.14)
    add_beveled_box(bm_hw, (-1.04, front_y - 0.036, bar_z), (0.11, 0.074, 0.125), bevel=0.007, mat_index=2)
    add_beveled_box(bm_hw, (-0.13, front_y - 0.030, bar_z), (0.075, 0.062, 0.084), bevel=0.006, mat_index=2)

    # Back-side heavy lever handle + escutcheon plate (+Y face)
    add_beveled_box(bm_hw, (-1.04, back_y + 0.010, bar_z), (0.068, 0.018, 0.21), bevel=0.004, mat_index=1)
    add_cylinder(bm_hw, (-1.04, back_y + 0.014, bar_z + 0.02), (-1.04, back_y + 0.065, bar_z + 0.02), 0.013, segments=12, mat_index=1)
    add_beveled_box(bm_hw, (-0.97, back_y + 0.068, bar_z + 0.02), (0.145, 0.018, 0.026), bevel=0.005, mat_index=1)

    # Overhead hydraulic door closer + articulated scissor arm (front face, top-east)
    add_beveled_box(bm_hw, (-0.28, front_y - 0.032, LEAF_H - 0.10), (0.27, 0.062, 0.068), bevel=0.006, mat_index=2)
    add_cylinder(bm_hw, (-0.24, front_y - 0.036, LEAF_H - 0.06), (-0.46, front_y - 0.082, LEAF_H - 0.01), 0.0085, segments=10, mat_index=1)
    add_cylinder(bm_hw, (-0.46, front_y - 0.082, LEAF_H - 0.01), (-0.58, front_y - 0.018, LEAF_H + 0.025), 0.0085, segments=10, mat_index=1)

    # 3 heavy barrel butt hinges along east hinge axis (x = -0.012)
    for hz in (0.31, 1.09, 1.88):
        add_beveled_box(bm_hw, (-0.038, front_y - 0.004, hz), (0.054, 0.008, 0.118), bevel=0.001, mat_index=2)
        add_cylinder(bm_hw, (-0.006, front_y - 0.008, hz - 0.066), (-0.006, front_y - 0.008, hz + 0.066), 0.0135, segments=12, mat_index=1)

    box_project_uvs(bm_hw, scale=1.4)

    # Merge bm_hw into bm_leaf while preserving both UV layouts
    tmp_mesh = bpy.data.meshes.new("_tmp_hw")
    bm_hw.to_mesh(tmp_mesh)
    bm_hw.free()
    bm_leaf.from_mesh(tmp_mesh)
    bpy.data.meshes.remove(tmp_mesh)

    ob_leaf = finalize_mesh("FireDoorLeaf", bm_leaf, materials, location=(DOOR_W * 0.5, 0.0, 0.0))

    stats = export_glb(out_glb, objects=[ob_frame, ob_leaf])
    if preview_png:
        # Angle leaf slightly ajar in preview to showcase hinge, jamb & wear under raking light
        ob_leaf.rotation_euler.z = math.radians(16.0)
        render_raking_preview(preview_png, [ob_frame, ob_leaf], angles_deg=((28.0, 11.0),))
    return stats


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    res = build_fire_door_assembly(
        root / "assets/models/reconstructed/fire-door-assembly.glb",
        "/tmp/latchlight-work/map-blender/blender-previews/01-fire-door-assembly.png",
    )
    print("FIRE_DOOR:", res)
