"""Build modular Corridor & Stairwell Architectural Trim Kit (corridor-trim-kit.glb).

Exports five cleanly named modular pieces (all along local X, back flush at Y=0 where wall-mounted):
  - WallGuardRail:       2.0m institutional cart-bumper crash rail (for y=0.85m height) with
                         profiled rubber cushion, curved end-returns, mounting standoffs & heavy black scuffs.
  - ScuffedBaseboard:    2.0m x 0.13m beveled vinyl/steel institutional cove skirting with mop-water
                         grime line & boot kick streaks.
  - OverheadPipeRack:    2.0m ceiling utility run (twin insulated steam pipes + rigid electrical conduit +
                         Unistrut trapeze hangers + flanged couplings + cast-iron red handwheel valve).
  - StairHandrailSection: 2.0m brushed stainless tubular handrail (r=21mm) with 3 cast wall brackets &
                         worn palm-polish sheen.
  - StairTreadNosing:    2.06m grooved anti-slip metal stair tread nosing strip with countersunk screws
                         and foot-traffic center polish.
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
    add_bent_tube,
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


def _make_scrape_rail_material() -> bpy.types.Material:
    """Institutional wall-guard rail with heavy horizontal black cart-bumper scrape band."""
    H, W = 512, 1024
    yy = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    n_h = fbm(H, W, 18, 4, 4, seed=1009)
    n_f = fbm(H, W, 32, 32, 3, seed=1019)

    # Aged grey-olive PVC/painted aluminum bumper rail
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.28 + 0.06 * n_f
    base[..., 1] = 0.31 + 0.06 * n_f
    base[..., 2] = 0.29 + 0.05 * n_f

    # Heavy horizontal black rubber scuff streaks right across center face
    band = np.exp(-((yy - 0.50) / 0.24) ** 2)
    scrape = np.clip((n_h * 0.9 + n_f * 0.4 - 0.48) * 3.0, 0.0, 1.0) * band
    scuff_col = np.array([0.04, 0.04, 0.038], dtype=np.float32)
    base = base * (1.0 - 0.85 * scrape[..., None]) + scuff_col * (0.85 * scrape[..., None])

    rough = np.clip(0.46 + 0.40 * scrape + 0.14 * n_f, 0.28, 0.94)
    metal = np.clip(0.28 - 0.24 * scrape, 0.02, 0.40)
    normal = height_to_normal(0.5 - 0.16 * scrape + 0.06 * n_h, strength=2.4)

    return build_pbr_material(
        "Trim_WallGuardRail",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_baseboard_material() -> bpy.types.Material:
    """Dark rubberized cove baseboard with dried mop-water lime tide line & boot scuffs."""
    H, W = 512, 1024
    yy = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    n_m = fbm(H, W, 8, 12, 4, seed=1031)
    n_h = fbm(H, W, 24, 6, 3, seed=1039)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.095 + 0.03 * n_m
    base[..., 1] = 0.110 + 0.03 * n_m
    base[..., 2] = 0.105 + 0.03 * n_m

    # Pale dusty mop-water tide mark near bottom 30%
    tide = np.exp(-((yy - 0.24) / 0.12) ** 2) * (0.4 + 0.6 * n_m)
    lime = np.array([0.36, 0.34, 0.28], dtype=np.float32)
    base = base * (1.0 - 0.45 * tide[..., None]) + lime * (0.45 * tide[..., None])

    # Dark rubber boot scuffs
    scuff = np.clip((n_h - 0.60) * 3.0, 0.0, 1.0)
    base *= (1.0 - 0.55 * scuff[..., None])

    rough = np.clip(0.58 + 0.25 * tide + 0.15 * scuff, 0.40, 0.94)
    normal = height_to_normal(0.5 + 0.08 * n_m - 0.10 * scuff, strength=2.0)

    return build_pbr_material(
        "Trim_ScuffedBaseboard",
        albedo=base,
        roughness=rough,
        metallic=0.10,
        normal_rgb=normal,
    )


def _make_aged_pipe_material() -> bpy.types.Material:
    """Painted rusted utility steam/water pipework with flaking oxide patches."""
    H, W = 512, 512
    n_m = fbm(H, W, 8, 8, 5, seed=1051)
    n_f = fbm(H, W, 32, 32, 3, seed=1061)
    rust = np.clip((n_m - 0.52) * 2.8, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.27 + 0.06 * n_f + 0.05 * rust
    base[..., 1] = 0.29 + 0.06 * n_f - 0.16 * rust
    base[..., 2] = 0.26 + 0.05 * n_f - 0.19 * rust
    rough = np.clip(0.54 + 0.32 * rust + 0.10 * n_f, 0.35, 0.95)
    metal = np.clip(0.45 - 0.28 * rust, 0.12, 0.65)
    normal = height_to_normal(0.5 + 0.16 * rust + 0.06 * n_f, strength=2.5)

    return build_pbr_material(
        "Trim_AgedPipework",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_valve_red_material() -> bpy.types.Material:
    H, W = 256, 256
    n_m = fbm(H, W, 8, 8, 4, seed=1087)
    chip = np.clip((n_m - 0.66) * 4.0, 0.0, 1.0)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.48 - 0.22 * chip
    base[..., 1] = 0.11 + 0.12 * chip
    base[..., 2] = 0.08 + 0.14 * chip
    rough = np.clip(0.52 + 0.24 * n_m - 0.18 * chip, 0.28, 0.90)
    metal = np.clip(0.22 + 0.55 * chip, 0.15, 0.82)
    normal = height_to_normal(0.5 - 0.12 * chip + 0.08 * n_m, strength=2.0)
    return build_pbr_material("Trim_ValveRedIron", base, rough, metal, normal)


def _make_worn_stair_metal_material() -> bpy.types.Material:
    """Brushed stainless stair handrail & grooved tread nosing with center traffic polish."""
    H, W = 512, 1024
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    n_brush = fbm(H, W, 6, 48, 4, seed=1093)
    n_grime = fbm(H, W, 10, 10, 4, seed=1103)
    grooves = 0.5 + 0.5 * np.sin(yy * math.pi * 16.0)
    # Center of stair tread / handrail is polished smoother by hands & boots
    traffic = np.exp(-((xx - 0.5) / 0.34) ** 2)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.42 + 0.14 * traffic + 0.08 * n_brush - 0.14 * (1.0 - traffic) * n_grime
    base[..., 1] = 0.43 + 0.14 * traffic + 0.08 * n_brush - 0.14 * (1.0 - traffic) * n_grime
    base[..., 2] = 0.44 + 0.13 * traffic + 0.07 * n_brush - 0.13 * (1.0 - traffic) * n_grime
    rough = np.clip(0.56 - 0.30 * traffic + 0.18 * n_grime, 0.18, 0.86)
    metal = np.clip(0.72 + 0.20 * traffic - 0.22 * n_grime, 0.35, 0.95)
    normal = height_to_normal(0.5 + 0.18 * grooves + 0.06 * n_brush, strength=2.4)

    return build_pbr_material(
        "Trim_WornStairMetal",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def build_corridor_trim_kit(
    out_glb: str | Path,
    preview_png: str | Path | None = None,
) -> dict:
    clear_scene()
    mat_rail = _make_scrape_rail_material()
    mat_base = _make_baseboard_material()
    mat_pipe = _make_aged_pipe_material()
    mat_valve = _make_valve_red_material()
    mat_stair = _make_worn_stair_metal_material()
    materials = [mat_rail, mat_base, mat_pipe, mat_valve, mat_stair]

    # ------------------------------------------------------------------
    # 1. WallGuardRail (2.0m long along X, back flush at Y=0, protrudes toward -Y)
    # ------------------------------------------------------------------
    bm_rail = bmesh.new()
    # Main contoured rubber/aluminum bumper strip (h=0.115m, d=0.042m)
    add_beveled_box(bm_rail, (0.0, -0.032, 0.0), (1.96, 0.034, 0.115), bevel=0.009, segments=2, mat_index=0)
    # Upper & lower raised edge ribs
    for sz in (-0.042, 0.042):
        add_beveled_box(bm_rail, (0.0, -0.050, sz), (1.94, 0.008, 0.014), bevel=0.002, mat_index=1)
    # Curved end-return caps flush to wall
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_rail, (sx * 0.985, -0.025, 0.0), (0.032, 0.048, 0.112), bevel=0.008, mat_index=1)
    # 4 aluminum wall standoff brackets behind rail
    for bx in (-0.75, -0.25, 0.25, 0.75):
        add_beveled_box(bm_rail, (bx, -0.010, 0.0), (0.055, 0.020, 0.088), bevel=0.002, mat_index=4)
    box_project_uvs(bm_rail, bounds_box=(Vector((-1.0, -0.06, -0.06)), Vector((1.0, 0.0, 0.06))))
    ob_rail = finalize_mesh("WallGuardRail", bm_rail, materials)

    # ------------------------------------------------------------------
    # 2. ScuffedBaseboard (2.0m long along X, bottom at Z=0, back at Y=0)
    # ------------------------------------------------------------------
    bm_base = bmesh.new()
    add_beveled_box(bm_base, (0.0, -0.011, 0.064), (2.00, 0.022, 0.128), bevel=0.004, mat_index=1)
    # Toe cove lip at floor contact
    add_beveled_box(bm_base, (0.0, -0.022, 0.011), (2.00, 0.018, 0.022), bevel=0.005, mat_index=1)
    # Top caulk/trim bead
    add_beveled_box(bm_base, (0.0, -0.012, 0.129), (2.00, 0.024, 0.010), bevel=0.002, mat_index=0)
    box_project_uvs(bm_base, bounds_box=(Vector((-1.0, -0.035, 0.0)), Vector((1.0, 0.0, 0.14))))
    ob_base = finalize_mesh("ScuffedBaseboard", bm_base, materials)

    # ------------------------------------------------------------------
    # 3. OverheadPipeRack (2.0m along X, ceiling attachment at Z=0, hangs to Z=-0.26m)
    # ------------------------------------------------------------------
    bm_pipe = bmesh.new()
    # Unistrut trapeze hangers at x = -0.68 and +0.68
    for hx in (-0.68, 0.68):
        add_beveled_box(bm_pipe, (hx, 0.0, -0.185), (0.036, 0.42, 0.026), bevel=0.003, mat_index=4)
        for sy in (-0.18, 0.18):
            add_cylinder(bm_pipe, (hx, sy, 0.0), (hx, sy, -0.195), 0.0065, segments=8, mat_index=4)
            add_beveled_box(bm_pipe, (hx, sy, -0.008), (0.056, 0.056, 0.014), bevel=0.002, mat_index=4)

    # Twin main utility pipes + smaller electrical EMT conduit
    pipe_specs = [
        (-0.11, -0.132, 0.036, 2),   # Large steam/water main
        (0.02, -0.142, 0.024, 2),    # Return pipe
        (0.125, -0.155, 0.013, 4),   # Rigid electrical conduit
    ]
    for py, pz, pr, mi in pipe_specs:
        add_cylinder(bm_pipe, (-1.0, py, pz), (1.0, py, pz), pr, segments=14, mat_index=mi)
        # Pipe saddle clamps at hangers
        for hx in (-0.68, 0.68):
            add_cylinder(bm_pipe, (hx - 0.016, py, pz), (hx + 0.016, py, pz), pr + 0.006, segments=14, mat_index=4)

    # Bolted flange coupling on large main at x = -0.22
    add_cylinder(bm_pipe, (-0.242, -0.11, -0.132), (-0.222, -0.11, -0.132), 0.056, segments=14, mat_index=2)
    add_cylinder(bm_pipe, (-0.218, -0.11, -0.132), (-0.198, -0.11, -0.132), 0.056, segments=14, mat_index=2)

    # Cast-iron red shutoff handwheel valve on return pipe at x = 0.28
    vx, vy, vz = 0.28, 0.02, -0.142
    add_cylinder(bm_pipe, (vx - 0.045, vy, vz), (vx + 0.045, vy, vz), 0.034, segments=12, mat_index=2)
    add_cylinder(bm_pipe, (vx, vy, vz), (vx, vy, vz - 0.095), 0.012, segments=10, mat_index=4)
    # Red valve wheel rim (torus-like closed bent tube) + 4 spokes
    wheel_z = vz - 0.095
    wheel_pts = [(vx + math.cos(a) * 0.068, vy + math.sin(a) * 0.068, wheel_z) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)]
    add_bent_tube(bm_pipe, wheel_pts, radius=0.009, segments=8, bend_steps=1, bend_radius=0.0, closed=True, mat_index=3)
    for k in range(4):
        ang = k * math.pi * 0.5
        add_cylinder(bm_pipe, (vx, vy, wheel_z), (vx + math.cos(ang) * 0.066, vy + math.sin(ang) * 0.066, wheel_z), 0.0055, segments=6, mat_index=3)

    box_project_uvs(bm_pipe, scale=1.2)
    ob_pipe = finalize_mesh("OverheadPipeRack", bm_pipe, materials)

    # ------------------------------------------------------------------
    # 4. StairHandrailSection (2.0m tubular brushed stainless handrail, back at Y=0)
    # ------------------------------------------------------------------
    bm_hand = bmesh.new()
    # Curved return ends into wall so ends never look like floating chopped sticks
    add_bent_tube(
        bm_hand,
        [(-0.98, 0.0, 0.0), (-0.98, -0.085, 0.0), (0.98, -0.085, 0.0), (0.98, 0.0, 0.0)],
        radius=0.021,
        segments=14,
        bend_steps=4,
        bend_radius=0.042,
        mat_index=4,
    )
    # 3 cast wall-mount brackets with rose flanges
    for bx in (-0.65, 0.0, 0.65):
        add_cylinder(bm_hand, (bx, 0.0, -0.055), (bx, -0.014, -0.055), 0.036, segments=14, mat_index=2)
        add_bent_tube(
            bm_hand,
            [(bx, -0.010, -0.055), (bx, -0.085, -0.055), (bx, -0.085, -0.015)],
            radius=0.009,
            segments=10,
            bend_steps=3,
            bend_radius=0.018,
            mat_index=2,
        )
    box_project_uvs(bm_hand, bounds_box=(Vector((-1.0, -0.12, -0.09)), Vector((1.0, 0.0, 0.04))))
    ob_hand = finalize_mesh("StairHandrailSection", bm_hand, materials)

    # ------------------------------------------------------------------
    # 5. StairTreadNosing (2.06m grooved anti-slip metal tread nosing)
    # ------------------------------------------------------------------
    bm_nose = bmesh.new()
    nw = 2.06
    # Top grooved plate + front bullnose drop lip
    add_beveled_box(bm_nose, (0.0, 0.0, 0.004), (nw, 0.064, 0.009), bevel=0.002, mat_index=4)
    add_beveled_box(bm_nose, (0.0, -0.031, -0.013), (nw, 0.012, 0.034), bevel=0.003, mat_index=4)
    # 3 raised anti-slip grip ridges along width
    for ry in (-0.014, 0.002, 0.018):
        add_beveled_box(bm_nose, (0.0, ry, 0.010), (nw - 0.02, 0.006, 0.004), bevel=0.001, mat_index=1)
    # Countersunk fixing screw heads
    for sx in np.linspace(-nw * 0.45, nw * 0.45, 7):
        add_cylinder(bm_nose, (sx, 0.010, 0.007), (sx, 0.010, 0.011), 0.0045, segments=8, mat_index=2)
    box_project_uvs(bm_nose, bounds_box=(Vector((-nw * 0.5, -0.04, -0.03)), Vector((nw * 0.5, 0.04, 0.02))))
    ob_nose = finalize_mesh("StairTreadNosing", bm_nose, materials)

    stats = export_glb(out_glb, objects=[ob_rail, ob_base, ob_pipe, ob_hand, ob_nose])
    if preview_png:
        # Arrange vertically like a trim kit presentation sheet
        ob_pipe.location = (0.0, 0.0, 1.35)
        ob_hand.location = (0.0, 0.0, 0.92)
        ob_rail.location = (0.0, 0.0, 0.56)
        ob_nose.location = (0.0, 0.0, 0.28)
        ob_base.location = (0.0, 0.0, 0.02)
        render_raking_preview(preview_png, [ob_pipe, ob_hand, ob_rail, ob_nose, ob_base], angles_deg=((24.0, 14.0),))
    return stats


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    res = build_corridor_trim_kit(
        root / "assets/models/reconstructed/corridor-trim-kit.glb",
        "/tmp/latchlight-work/map-blender/blender-previews/05-corridor-trim-kit.png",
    )
    print("CORRIDOR_TRIM_KIT:", res)
