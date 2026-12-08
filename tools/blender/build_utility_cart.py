"""Build real-scale battered Stainless Utility Cart (utility-cart.glb).

Real-world dimensions: 0.86m L x 0.48m W x 0.88m H.
Features bent tubular stainless frame with curved push handles, two stamped rolled-lip trays,
4 scuffed black rubber corner bumpers, 4 swivel casters (front-right caster crooked ~22 deg),
and brushed scratched stainless steel + dried rust/stain tray wear.
"""

from __future__ import annotations

import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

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


def _make_scratched_stainless_material() -> bpy.types.Material:
    H, W = 1024, 1024
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    n_brush = fbm(H, W, 6, 64, 4, seed=701)
    n_grime = fbm(H, W, 10, 10, 5, seed=719)
    n_scratch = fbm(H, W, 32, 8, 4, seed=733)
    n_micro = fbm(H, W, 48, 48, 3, seed=751)

    # Brushed institutional stainless steel
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.56 + 0.11 * n_brush - 0.12 * n_grime
    base[..., 1] = 0.58 + 0.11 * n_brush - 0.13 * n_grime
    base[..., 2] = 0.59 + 0.10 * n_brush - 0.14 * n_grime

    # Organic asymmetric rust & chemical water-ring blotches (no repeating seam cross)
    stain_field = fbm(H, W, 5, 5, 5, seed=727)
    stain = np.clip((n_grime * 0.65 + stain_field * 0.65 - 0.72) * 3.4, 0.0, 1.0)
    stain_col = np.array([0.25, 0.14, 0.085], dtype=np.float32)
    base = base * (1.0 - 0.70 * stain[..., None]) + stain_col * (0.70 * stain[..., None])

    # Fine dark tray scratches
    scratches = np.clip((n_scratch * 0.6 + n_micro * 0.6 - 0.74) * 5.0, 0.0, 1.0)
    base *= (1.0 - 0.25 * scratches[..., None])

    rough = np.clip(0.26 + 0.34 * stain + 0.18 * n_grime + 0.20 * scratches - 0.07 * n_brush, 0.16, 0.88)
    metal = np.clip(0.88 - 0.52 * stain, 0.22, 0.95)
    height = 0.5 + 0.08 * n_brush - 0.16 * scratches + 0.08 * stain
    normal = height_to_normal(height, strength=2.4)
    ao = np.clip(1.0 - 0.22 * stain, 0.65, 1.0)

    return build_pbr_material(
        "UtilityCart_Stainless",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
        ao=ao,
    )


def _make_bumper_rubber_material() -> bpy.types.Material:
    H, W = 512, 512
    n_d = fbm(H, W, 12, 12, 4, seed=769)
    n_f = fbm(H, W, 36, 36, 3, seed=787)
    dust = np.clip((n_d - 0.52) * 2.2, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.055 + 0.055 * dust + 0.02 * n_f
    base[..., 1] = 0.058 + 0.052 * dust + 0.02 * n_f
    base[..., 2] = 0.058 + 0.048 * dust + 0.02 * n_f
    rough = np.clip(0.76 + 0.18 * dust + 0.06 * n_f, 0.60, 0.96)
    normal = height_to_normal(0.5 + 0.10 * n_f + 0.06 * n_d, strength=1.8)

    return build_pbr_material(
        "UtilityCart_ScuffedRubber",
        albedo=base,
        roughness=rough,
        metallic=0.04,
        normal_rgb=normal,
    )


def _add_caster(
    bm: bmesh.types.BMesh,
    x: float,
    y: float,
    z_top: float,
    swivel_deg: float,
    tilt_deg: float = 0.0,
) -> None:
    """Build a swivel caster assembly (plate, fork, axle, tire) reaching down to z=0."""
    wheel_r = 0.048
    wheel_w = 0.024
    axle_z = wheel_r
    rot_m = (
        Matrix.Translation((x, y, z_top))
        @ Euler((math.radians(tilt_deg), 0.0, math.radians(swivel_deg)), "XYZ").to_matrix().to_4x4()
        @ Matrix.Translation((-x, -y, -z_top))
    )

    local_bm = bmesh.new()
    # Mounting stem & collar
    add_cylinder(local_bm, (x, y, z_top - 0.018), (x, y, z_top + 0.008), 0.022, segments=12, mat_index=0)
    # Swivel fork crown & offset legs
    off_x = 0.022
    add_beveled_box(local_bm, (x + off_x * 0.4, y, z_top - 0.026), (0.048, 0.042, 0.010), bevel=0.002, mat_index=0)
    for sy in (-1.0, 1.0):
        add_beveled_box(
            local_bm,
            (x + off_x * 0.82, y + sy * (wheel_w * 0.5 + 0.005), (z_top - 0.026 + axle_z) * 0.5),
            (0.024, 0.006, z_top - 0.026 - axle_z + 0.018),
            bevel=0.0015,
            rot_euler=(0.0, math.radians(-16.0), 0.0),
            mat_index=0,
        )
    # Rubber tire + metal hub + axle bolt
    add_cylinder(
        local_bm,
        (x + off_x, y - wheel_w * 0.5, axle_z),
        (x + off_x, y + wheel_w * 0.5, axle_z),
        wheel_r,
        segments=18,
        mat_index=1,
    )
    add_cylinder(
        local_bm,
        (x + off_x, y - wheel_w * 0.5 - 0.003, axle_z),
        (x + off_x, y + wheel_w * 0.5 + 0.003, axle_z),
        wheel_r * 0.52,
        segments=14,
        mat_index=0,
    )
    add_cylinder(
        local_bm,
        (x + off_x, y - wheel_w * 0.5 - 0.010, axle_z),
        (x + off_x, y + wheel_w * 0.5 + 0.010, axle_z),
        0.007,
        segments=8,
        mat_index=0,
    )

    bmesh.ops.transform(local_bm, matrix=rot_m, verts=local_bm.verts)
    tmp = bpy.data.meshes.new("_tmp_caster")
    local_bm.to_mesh(tmp)
    local_bm.free()
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)


def build_utility_cart(
    out_glb: str | Path,
    preview_png: str | Path | None = None,
) -> dict:
    clear_scene()
    mat_steel = _make_scratched_stainless_material()
    mat_rubber = _make_bumper_rubber_material()
    materials = [mat_steel, mat_rubber]

    bm = bmesh.new()
    # Cart extents: L = 0.84m along X, W = 0.46m along Y, H = 0.88m along Z
    hx, hy = 0.39, 0.215
    z_bot = 0.135
    z_low_tray = 0.23
    z_top_tray = 0.74
    z_handle = 0.875
    tube_r = 0.0135

    # Two side-frame U-hoops (left and right ends) with curved push handles
    for sx in (-1.0, 1.0):
        x = sx * hx
        add_bent_tube(
            bm,
            [
                (x, -hy, z_bot),
                (x, -hy, z_handle),
                (x, hy, z_handle),
                (x, hy, z_bot),
            ],
            radius=tube_r,
            segments=12,
            bend_steps=5,
            bend_radius=0.055,
            mat_index=0,
        )

    # Longitudinal support rails beneath both trays
    for tz in (z_low_tray - 0.016, z_top_tray - 0.016):
        for sy in (-1.0, 1.0):
            add_cylinder(bm, (-hx, sy * hy, tz), (hx, sy * hy, tz), 0.010, segments=10, mat_index=0)

    # Stamped stainless trays (base sheet + 4 raised rolled safety rims)
    tray_w = hx * 2.0 - 0.01
    tray_d = hy * 2.0 - 0.01
    rim_h = 0.032
    rim_t = 0.010
    for tz in (z_low_tray, z_top_tray):
        add_beveled_box(bm, (0.0, 0.0, tz), (tray_w, tray_d, 0.010), bevel=0.002, mat_index=0)
        # Front/back rims
        for sy in (-1.0, 1.0):
            add_beveled_box(
                bm,
                (0.0, sy * (tray_d * 0.5 - rim_t * 0.5), tz + rim_h * 0.5),
                (tray_w, rim_t, rim_h),
                bevel=0.003,
                mat_index=0,
            )
        # Left/right rims
        for sx in (-1.0, 1.0):
            add_beveled_box(
                bm,
                (sx * (tray_w * 0.5 - rim_t * 0.5), 0.0, tz + rim_h * 0.5),
                (rim_t, tray_d - rim_t * 2.0, rim_h),
                bevel=0.003,
                mat_index=0,
            )

    # Molded black rubber corner wraparound bumpers at both tray levels & lower leg rings
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            cx, cy = sx * hx, sy * hy
            # Upper corner collar bumper
            add_cylinder(bm, (cx, cy, z_top_tray - 0.014), (cx, cy, z_top_tray + 0.024), 0.026, segments=14, mat_index=1)
            # Lower circular donut wall-bumper right above casters
            add_cylinder(bm, (cx, cy, z_bot + 0.018), (cx, cy, z_bot + 0.044), 0.034, segments=16, mat_index=1)

    # Small stainless kidney dish & rusted instrument tin sitting slightly askew on upper tray
    add_beveled_box(
        bm,
        (-0.14, 0.03, z_top_tray + 0.024),
        (0.20, 0.13, 0.036),
        bevel=0.008,
        rot_euler=(0.0, 0.0, 0.24),
        mat_index=0,
    )
    add_cylinder(
        bm,
        (0.18, -0.05, z_top_tray + 0.006),
        (0.18, -0.05, z_top_tray + 0.068),
        0.042,
        radius2=0.046,
        segments=16,
        mat_index=0,
    )

    # 4 swivel casters — front-right caster crooked & slightly bent for worn clinic feel
    caster_specs = [
        (-hx, -hy, 14.0, 0.0),
        (-hx, hy, -8.0, 0.0),
        (hx, -hy, 118.0, 4.5),   # crooked/stuck wheel!
        (hx, hy, 28.0, 0.0),
    ]
    for cx, cy, swiv, tilt in caster_specs:
        _add_caster(bm, cx, cy, z_bot, swiv, tilt)

    box_project_uvs(bm, scale=1.35)
    ob = finalize_mesh("UtilityCart", bm, materials, location=(0.0, 0.0, 0.0))

    stats = export_glb(out_glb, objects=[ob])
    if preview_png:
        render_raking_preview(preview_png, [ob], angles_deg=((34.0, 22.0),))
    return stats


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    res = build_utility_cart(
        root / "assets/models/reconstructed/utility-cart.glb",
        "/tmp/latchlight-work/map-blender/blender-previews/02-utility-cart.png",
    )
    print("UTILITY_CART:", res)
