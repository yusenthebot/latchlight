"""Build real-scale rusted Electrical Breaker Panel (breaker-panel.glb).

Real-world dimensions: 0.52m W x 0.70m H x 0.22m D (plus top/bottom EMT conduit stubs).
Back flush at Y=0, front door facing -Y (Three.js +Z).
Features heavy NEMA steel enclosure, hinged door with recessed seam, side rotary disconnect
lever, central latch handle, high-voltage yellow warning decal, hooded crimson status LED,
galvanized EMT conduit pipes with locknut glands, and blistered rust + grime wear.
"""

from __future__ import annotations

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


def _make_breaker_enamel_material() -> bpy.types.Material:
    H, W = 1024, 1024
    yy = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    n_m = fbm(H, W, 6, 6, 5, seed=809)
    n_f = fbm(H, W, 32, 32, 4, seed=821)
    n_drip = fbm(H, W, 4, 28, 4, seed=829)

    # Slate industrial grey-blue enamel (lifted slightly so rust & warning decal pop under raking beam)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.32 + 0.07 * n_m + 0.03 * n_f
    base[..., 1] = 0.36 + 0.07 * n_m + 0.03 * n_f
    base[..., 2] = 0.37 + 0.06 * n_m + 0.02 * n_f

    rough = 0.58 + 0.20 * n_m + 0.08 * n_f
    metal = np.full((H, W), 0.32, dtype=np.float32)
    height = 0.52 + 0.06 * n_f

    # Heavy edge rust & bottom lip corrosion
    edge_d = np.minimum(np.minimum(xx, 1.0 - xx), np.minimum(yy, 1.0 - yy))
    edge = np.clip((0.08 - edge_d) / 0.08, 0.0, 1.0)
    bot = np.clip((0.20 - yy) / 0.20, 0.0, 1.0)
    rust = np.clip((edge * 1.1 + bot * 0.7 + n_m * 0.85 - 0.85) * 3.6, 0.0, 1.0)
    rust_col = np.array([0.24, 0.095, 0.048], dtype=np.float32)
    base = base * (1.0 - 0.90 * rust[..., None]) + rust_col * (0.90 * rust[..., None])
    rough = rough * (1.0 - 0.85 * rust) + 0.92 * (0.85 * rust)
    metal = metal * (1.0 - 0.65 * rust) + 0.16 * (0.65 * rust)
    height += 0.14 * rust

    # Vertical grime drips from top conduit entries
    drip = np.clip((n_drip - 0.56) * 2.8, 0.0, 1.0) * np.clip((yy - 0.25) / 0.75, 0.0, 1.0)
    base *= (1.0 - 0.36 * drip[..., None])

    # Greasy thumb smudge near right-side latch (u ~ 0.76, v ~ 0.44)
    smudge = np.exp(-(((xx - 0.76) / 0.11) ** 2 + ((yy - 0.44) / 0.13) ** 2))
    base *= (1.0 - 0.48 * smudge[..., None])
    rough = rough * (1.0 - 0.55 * smudge) + 0.24 * (0.55 * smudge)

    # Embossed weathered yellow/black high-voltage warning decal (u in [0.22..0.58], v in [0.44..0.74])
    in_plate = (xx >= 0.22) & (xx <= 0.58) & (yy >= 0.44) & (yy <= 0.74)
    border = in_plate & ((xx < 0.245) | (xx > 0.555) | (yy < 0.465) | (yy > 0.715))
    header_bar = in_plate & (yy >= 0.63) & (yy <= 0.715) & (xx >= 0.245) & (xx <= 0.555)
    # Stylized warning lines / hazard stripes
    text_lines = (
        in_plate
        & (xx >= 0.27)
        & (xx <= 0.53)
        & (
            ((yy >= 0.585) & (yy <= 0.602))
            | ((yy >= 0.550) & (yy <= 0.565))
            | ((yy >= 0.515) & (yy <= 0.530) & (xx <= 0.48))
            | ((yy >= 0.482) & (yy <= 0.495) & (xx <= 0.43))
        )
    )
    peel = np.clip((n_m - 0.68) * 4.0, 0.0, 1.0)
    plate_m = in_plate.astype(np.float32) * (1.0 - 0.45 * peel)

    yellow = np.array([0.66, 0.52, 0.16], dtype=np.float32)
    ink = np.array([0.05, 0.05, 0.045], dtype=np.float32)
    plate_rgb = np.where(
        (border | header_bar | text_lines)[..., None],
        ink,
        yellow * (0.82 + 0.18 * n_f[..., None]),
    )
    base = base * (1.0 - plate_m[..., None]) + plate_rgb * plate_m[..., None]
    rough = rough * (1.0 - plate_m) + (0.64 + 0.16 * n_f) * plate_m
    metal = metal * (1.0 - plate_m) + 0.05 * plate_m
    height += 0.03 * plate_m

    normal = height_to_normal(height, strength=2.4)
    return build_pbr_material(
        "BreakerPanel_RustedEnamel",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_conduit_metal_material() -> bpy.types.Material:
    H, W = 512, 512
    n_m = fbm(H, W, 10, 10, 4, seed=853)
    n_s = fbm(H, W, 24, 6, 3, seed=863)
    rust = np.clip((n_m - 0.62) * 3.0, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.34 + 0.08 * n_s - 0.06 * rust
    base[..., 1] = 0.36 + 0.08 * n_s - 0.18 * rust
    base[..., 2] = 0.37 + 0.07 * n_s - 0.24 * rust
    rough = np.clip(0.38 + 0.30 * n_m + 0.24 * rust, 0.22, 0.92)
    metal = np.clip(0.80 - 0.45 * rust, 0.22, 0.92)
    normal = height_to_normal(0.5 + 0.10 * n_s + 0.10 * rust, strength=2.0)

    return build_pbr_material(
        "BreakerPanel_GalvanizedConduit",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_status_led_material() -> bpy.types.Material:
    H, W = 64, 64
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((xx / W - 0.5) * 2.0) ** 2 + ((yy / H - 0.5) * 2.0) ** 2)
    glow = np.clip(1.0 - r * 0.9, 0.15, 1.0)
    base = np.stack([0.85 * glow, 0.12 * glow, 0.05 * glow], axis=-1)
    emi = np.stack([1.0 * glow, 0.16 * glow, 0.05 * glow], axis=-1)
    rough = np.full((H, W), 0.18, dtype=np.float32)
    return build_pbr_material(
        "BreakerPanel_StatusLED",
        albedo=base,
        roughness=rough,
        metallic=0.05,
        emissive=emi,
        emissive_strength=3.6,
    )


def build_breaker_panel(
    out_glb: str | Path,
    preview_png: str | Path | None = None,
) -> dict:
    clear_scene()
    mat_enamel = _make_breaker_enamel_material()
    mat_conduit = _make_conduit_metal_material()
    mat_led = _make_status_led_material()
    materials = [mat_enamel, mat_conduit, mat_led]

    bw, bd, bh = 0.50, 0.19, 0.68

    # Main box + hinged door with normalized [0..1] front UVs
    bm_body = bmesh.new()
    # Main cabinet body (back at y=0, extends toward -y)
    add_beveled_box(bm_body, (0.0, -bd * 0.5, 0.0), (bw, bd, bh), bevel=0.006, mat_index=0)
    # Hinged front door with raised perimeter flange (offset slightly forward to create crisp shadow seam)
    add_beveled_box(bm_body, (0.0, -bd - 0.011, 0.0), (bw - 0.018, 0.022, bh - 0.018), bevel=0.005, mat_index=0)
    # Recessed inner door panel border frame
    add_beveled_box(bm_body, (0.0, -bd - 0.022, 0.0), (bw - 0.068, 0.008, bh - 0.068), bevel=0.002, mat_index=0)
    box_project_uvs(
        bm_body,
        bounds_box=(Vector((-bw * 0.5, -bd - 0.028, -bh * 0.5)), Vector((bw * 0.5, 0.0, bh * 0.5))),
    )
    # Keep warning decal strictly on the -Y front door faces by compressing side-face UVs into rust-enamel margin
    uv_layer = bm_body.loops.layers.uv.verify()
    for f in bm_body.faces:
        if f.normal.y > -0.7:
            for loop in f.loops:
                u, v = loop[uv_layer].uv
                loop[uv_layer].uv = (u * 0.18, v * 0.36)

    # Hardware, conduit, lever, hinges, and status LED
    bm_hw = bmesh.new()
    fy = -bd - 0.026

    # 4 corner wall-mounting ears with hex bolt heads
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            mx = sx * (bw * 0.5 + 0.016)
            mz = sz * (bh * 0.5 - 0.045)
            add_beveled_box(bm_hw, (mx, -0.008, mz), (0.036, 0.014, 0.046), bevel=0.002, mat_index=1)
            add_cylinder(bm_hw, (mx + sx * 0.004, -0.015, mz), (mx + sx * 0.004, -0.024, mz), 0.007, segments=6, mat_index=1)

    # Left-side heavy steel hinges
    for hz in (-0.20, 0.20):
        add_cylinder(bm_hw, (-bw * 0.5 + 0.004, -bd - 0.008, hz - 0.038), (-bw * 0.5 + 0.004, -bd - 0.008, hz + 0.038), 0.009, segments=10, mat_index=1)

    # Right-side central recessed turn-latch handle
    add_beveled_box(bm_hw, (0.145, fy - 0.005, -0.035), (0.048, 0.014, 0.095), bevel=0.003, mat_index=1)
    add_beveled_box(bm_hw, (0.145, fy - 0.026, -0.035), (0.018, 0.032, 0.052), bevel=0.004, mat_index=1)

    # Heavy side rotary disconnect lever on east face (X = +bw/2)
    add_beveled_box(bm_hw, (bw * 0.5 + 0.014, -bd * 0.55, 0.04), (0.028, 0.072, 0.135), bevel=0.004, mat_index=1)
    add_cylinder(bm_hw, (bw * 0.5 + 0.028, -bd * 0.55, 0.04), (bw * 0.5 + 0.056, -bd * 0.55, 0.04), 0.011, segments=10, mat_index=1)
    add_cylinder(bm_hw, (bw * 0.5 + 0.052, -bd * 0.55, 0.04), (bw * 0.5 + 0.052, -bd * 0.55 - 0.04, -0.115), 0.009, segments=10, mat_index=1)
    # Grip bar
    add_cylinder(bm_hw, (bw * 0.5 + 0.038, -bd * 0.55 - 0.04, -0.115), (bw * 0.5 + 0.076, -bd * 0.55 - 0.04, -0.115), 0.012, segments=10, mat_index=1)

    # Hooded crimson status LED indicator recess (top right of door)
    led_x, led_z = 0.135, 0.195
    add_cylinder(bm_hw, (led_x, fy + 0.002, led_z), (led_x, fy - 0.016, led_z), 0.019, radius2=0.016, segments=16, mat_index=1)
    add_cylinder(bm_hw, (led_x, fy - 0.012, led_z), (led_x, fy - 0.022, led_z), 0.011, radius2=0.008, segments=14, mat_index=2)

    # Lower secondary dead pilot socket
    add_cylinder(bm_hw, (led_x, fy + 0.002, -0.175), (led_x, fy - 0.014, -0.175), 0.015, segments=12, mat_index=1)

    # Top galvanized rigid EMT conduit pipes + threaded locknut glands + wall saddle clamps
    for cx, cr in ((-0.13, 0.018), (0.01, 0.024), (0.12, 0.015)):
        cy = -0.065
        # Locknut gland bushing
        add_cylinder(bm_hw, (cx, cy, bh * 0.5), (cx, cy, bh * 0.5 + 0.034), cr + 0.009, segments=8, mat_index=1)
        # Vertical rigid conduit rising 0.65m toward ceiling
        add_cylinder(bm_hw, (cx, cy, bh * 0.5 + 0.030), (cx, cy, bh * 0.5 + 0.68), cr, segments=14, mat_index=1)
        # Wall mounting strap clamp
        add_beveled_box(bm_hw, (cx, -0.028, bh * 0.5 + 0.34), (cr * 2.8 + 0.032, 0.056, 0.024), bevel=0.002, mat_index=1)

    # Bottom feeder conduit stub descending 0.42m
    add_cylinder(bm_hw, (0.04, -0.065, -bh * 0.5), (0.04, -0.065, -bh * 0.5 - 0.034), 0.028, segments=8, mat_index=1)
    add_cylinder(bm_hw, (0.04, -0.065, -bh * 0.5 - 0.030), (0.04, -0.065, -bh * 0.5 - 0.42), 0.020, segments=14, mat_index=1)

    box_project_uvs(bm_hw, scale=1.8)
    tmp = bpy.data.meshes.new("_tmp_breaker_hw")
    bm_hw.to_mesh(tmp)
    bm_hw.free()
    bm_body.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)

    ob = finalize_mesh("BreakerPanel", bm_body, materials, location=(0.0, 0.0, 0.0))

    stats = export_glb(out_glb, objects=[ob])
    if preview_png:
        render_raking_preview(preview_png, [ob], angles_deg=((26.0, 12.0),))
    return stats


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    res = build_breaker_panel(
        root / "assets/models/reconstructed/breaker-panel.glb",
        "/tmp/latchlight-work/map-blender/blender-previews/03-breaker-panel.png",
    )
    print("BREAKER_PANEL:", res)
