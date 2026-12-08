"""Build institutional lighting fixtures (bulkhead-fixture.glb).

Exports two cleanly named hero meshes in one lean GLB:
  - BulkheadLamp: oval marine/institutional caged emergency bulkhead lamp (0.18m x 0.30m x 0.13m)
    with cast oxidized housing, fluted grimy diffuser glass with trapped dead-moth / dust silhouettes,
    and welded wire guard cage. Back flush at Y=0, protrudes toward -Y (Three.js +Z).
  - FluorescentTroffer: recessed institutional ceiling dual-tube fluorescent troffer (1.22m x 0.34m x 0.11m)
    with rusted corner screws, sloped reflector pan, twin T8 tubes in tombstones, and yellowed stained lip.
    Top flush at Z=0, protrudes down toward -Z (Three.js -Y).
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


def _make_cast_housing_material() -> bpy.types.Material:
    H, W = 512, 512
    n_m = fbm(H, W, 8, 8, 4, seed=907)
    n_f = fbm(H, W, 32, 32, 3, seed=919)
    rust = np.clip((n_m - 0.58) * 3.2, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.20 + 0.06 * n_f + 0.14 * rust
    base[..., 1] = 0.21 + 0.06 * n_f + 0.04 * rust
    base[..., 2] = 0.19 + 0.05 * n_f - 0.02 * rust
    rough = np.clip(0.56 + 0.24 * n_m + 0.18 * rust, 0.32, 0.95)
    metal = np.clip(0.58 - 0.38 * rust, 0.14, 0.82)
    normal = height_to_normal(0.5 + 0.14 * n_f + 0.12 * rust, strength=2.3)

    return build_pbr_material(
        "Fixture_RustedCastHousing",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _make_grimy_bulkhead_glass_material() -> bpy.types.Material:
    """Fluted warm-amber frosted diffuser with trapped dust clumps & dead-moth shadow specks."""
    H, W = 512, 512
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    # Vertical fluting ribs
    flute = 0.5 + 0.5 * np.sin(xx * math.pi * 24.0)
    grime = fbm(H, W, 8, 8, 5, seed=937)

    # Trapped dead-moth / condensation dark silhouettes inside bottom half of globe
    moth1 = np.exp(-(((xx - 0.38) / 0.045) ** 2 + ((yy - 0.68) / 0.035) ** 2))
    moth2 = np.exp(-(((xx - 0.64) / 0.032) ** 2 + ((yy - 0.78) / 0.028) ** 2))
    moth3 = np.exp(-(((xx - 0.50) / 0.055) ** 2 + ((yy - 0.84) / 0.045) ** 2))
    sediment = np.clip((yy - 0.72) / 0.28, 0.0, 1.0) * (0.4 + 0.6 * grime)
    debris = np.clip(moth1 * 0.92 + moth2 * 0.85 + moth3 * 0.65 + sediment * 0.72, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.86 - 0.52 * debris - 0.14 * grime
    base[..., 1] = 0.68 - 0.44 * debris - 0.14 * grime
    base[..., 2] = 0.44 - 0.30 * debris - 0.12 * grime

    emi = np.zeros((H, W, 3), dtype=np.float32)
    emi[..., 0] = np.clip(1.00 - 0.82 * debris - 0.22 * grime, 0.08, 1.0)
    emi[..., 1] = np.clip(0.68 - 0.60 * debris - 0.20 * grime, 0.04, 1.0)
    emi[..., 2] = np.clip(0.32 - 0.30 * debris - 0.15 * grime, 0.02, 1.0)

    rough = np.clip(0.34 + 0.46 * grime + 0.22 * debris, 0.22, 0.92)
    normal = height_to_normal(0.5 + 0.20 * flute + 0.08 * grime, strength=2.6)

    return build_pbr_material(
        "Fixture_BulkheadDiffuser",
        albedo=base,
        roughness=rough,
        metallic=0.04,
        normal_rgb=normal,
        emissive=emi,
        emissive_strength=2.4,
    )


def _make_fluorescent_tube_material() -> bpy.types.Material:
    """Pale cyan-green institutional T8 tube with darkened burnt cathode ends."""
    H, W = 256, 512
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_d = fbm(H, W, 6, 14, 4, seed=953)
    # Darkened burnt ends near x=0 and x=1
    end_burn = np.clip((0.14 - np.minimum(xx, 1.0 - xx)) / 0.14, 0.0, 1.0) ** 1.7
    speck = np.clip((n_d - 0.66) * 3.0, 0.0, 1.0) * 0.35

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.78 - 0.55 * end_burn - 0.18 * speck
    base[..., 1] = 0.89 - 0.58 * end_burn - 0.16 * speck
    base[..., 2] = 0.84 - 0.55 * end_burn - 0.16 * speck

    emi = np.zeros((H, W, 3), dtype=np.float32)
    emi[..., 0] = np.clip(0.76 - 0.68 * end_burn - 0.28 * speck, 0.05, 1.0)
    emi[..., 1] = np.clip(0.96 - 0.78 * end_burn - 0.25 * speck, 0.06, 1.0)
    emi[..., 2] = np.clip(0.88 - 0.74 * end_burn - 0.25 * speck, 0.05, 1.0)

    rough = np.clip(0.20 + 0.38 * end_burn + 0.25 * speck, 0.14, 0.85)
    return build_pbr_material(
        "Fixture_FluorescentTube",
        albedo=base,
        roughness=rough,
        metallic=0.02,
        emissive=emi,
        emissive_strength=2.8,
    )


def _make_troffer_enamel_material() -> bpy.types.Material:
    """Yellowed dirty institutional white troffer reflector with rust spots around screws."""
    H, W = 512, 512
    yy = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    n_m = fbm(H, W, 8, 8, 4, seed=971)
    n_f = fbm(H, W, 28, 28, 3, seed=983)
    edge = np.clip((0.12 - np.minimum(np.minimum(xx, 1.0 - xx), np.minimum(yy, 1.0 - yy))) / 0.12, 0.0, 1.0)
    rust = np.clip((edge * 1.0 + n_m * 0.8 - 0.86) * 4.0, 0.0, 1.0)

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0] = 0.58 - 0.12 * n_m - 0.30 * rust
    base[..., 1] = 0.56 - 0.14 * n_m - 0.42 * rust
    base[..., 2] = 0.46 - 0.14 * n_m - 0.38 * rust
    rough = np.clip(0.55 + 0.25 * n_m + 0.20 * rust, 0.35, 0.94)
    metal = np.clip(0.24 - 0.12 * rust, 0.08, 0.40)
    normal = height_to_normal(0.5 + 0.08 * n_f + 0.10 * rust, strength=1.8)

    return build_pbr_material(
        "Fixture_TrofferReflector",
        albedo=base,
        roughness=rough,
        metallic=metal,
        normal_rgb=normal,
    )


def _add_oval_prism(bm: bmesh.types.BMesh, rx: float, rz: float, y0: float, y1: float, segs: int, mat_index: int) -> None:
    """Add a rounded oval cylinder along Y from y0 to y1."""
    r0, r1 = [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        x, z = math.cos(a) * rx, math.sin(a) * rz
        r0.append(bm.verts.new((x, y0, z)))
        r1.append(bm.verts.new((x, y1, z)))
    for i in range(segs):
        jn = (i + 1) % segs
        f = bm.faces.new((r0[i], r0[jn], r1[jn], r1[i]))
        f.material_index = mat_index
        f.smooth = True
    f_b = bm.faces.new(list(reversed(r0)))
    f_b.material_index = mat_index
    f_f = bm.faces.new(r1)
    f_f.material_index = mat_index


def _add_oval_dome(bm: bmesh.types.BMesh, rx: float, rz: float, y_base: float, depth: float, segs: int, rings: int, mat_index: int) -> None:
    """Add an elliptical glass dome protruding toward -Y from y_base."""
    ring_verts = []
    for r_i in range(rings):
        phi = (r_i / rings) * (math.pi * 0.5)
        scale = math.cos(phi)
        y = y_base - math.sin(phi) * depth
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new((math.cos(a) * rx * scale, y, math.sin(a) * rz * scale)))
        ring_verts.append(ring)
    apex = bm.verts.new((0.0, y_base - depth, 0.0))

    for r_i in range(rings - 1):
        a_ring = ring_verts[r_i]
        b_ring = ring_verts[r_i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((a_ring[s], a_ring[sn], b_ring[sn], b_ring[s]))
            f.material_index = mat_index
            f.smooth = True
    last = ring_verts[-1]
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((last[s], last[sn], apex))
        f.material_index = mat_index
        f.smooth = True


def build_bulkhead_fixture(
    out_glb: str | Path,
    preview_png: str | Path | None = None,
) -> dict:
    clear_scene()
    mat_housing = _make_cast_housing_material()
    mat_diffuser = _make_grimy_bulkhead_glass_material()
    mat_tube = _make_fluorescent_tube_material()
    mat_troffer = _make_troffer_enamel_material()
    materials = [mat_housing, mat_diffuser, mat_tube, mat_troffer]

    # ------------------------------------------------------------------
    # 1. BulkheadLamp (back flush at Y=0, protrudes toward -Y)
    # ------------------------------------------------------------------
    bm_bulk = bmesh.new()
    # Cast oval mounting base flange & collar
    _add_oval_prism(bm_bulk, 0.092, 0.148, 0.0, -0.022, 24, mat_index=0)
    _add_oval_prism(bm_bulk, 0.082, 0.136, -0.022, -0.044, 24, mat_index=0)
    # 4 cast side mounting ears + bolts
    for sx in (-1.0, 1.0):
        for sz in (-0.065, 0.065):
            add_beveled_box(bm_bulk, (sx * 0.094, -0.011, sz), (0.024, 0.018, 0.028), bevel=0.003, mat_index=0)
            add_cylinder(bm_bulk, (sx * 0.098, -0.020, sz), (sx * 0.098, -0.028, sz), 0.0055, segments=6, mat_index=0)
    # Top conduit entry boss
    add_cylinder(bm_bulk, (0.0, -0.020, 0.142), (0.0, -0.020, 0.172), 0.016, segments=10, mat_index=0)

    # Frosted fluted glass dome (mat_index=1)
    _add_oval_dome(bm_bulk, 0.072, 0.124, -0.042, 0.076, segs=24, rings=7, mat_index=1)

    # Welded steel protective wire guard cage
    # Outer oval guard ring
    ring_pts = []
    for i in range(24):
        a = 2.0 * math.pi * i / 24
        ring_pts.append((math.cos(a) * 0.081, -0.056, math.sin(a) * 0.134))
    add_bent_tube(bm_bulk, ring_pts, radius=0.0042, segments=8, bend_steps=1, bend_radius=0.0, closed=True, mat_index=0)

    # Vertical center spine wire arch over dome
    spine_pts = []
    for i in range(13):
        t = (i / 12.0) * math.pi - math.pi * 0.5
        spine_pts.append((0.0, -0.044 - math.cos(t) * 0.084, math.sin(t) * 0.134))
    add_bent_tube(bm_bulk, spine_pts, radius=0.0040, segments=8, bend_steps=1, bend_radius=0.0, mat_index=0)

    # 3 horizontal cross-guard wire arches
    for z_off in (-0.068, 0.0, 0.068):
        scale_z = math.sqrt(max(0.15, 1.0 - (z_off / 0.134) ** 2))
        arch = []
        for i in range(11):
            t = (i / 10.0) * math.pi - math.pi * 0.5
            arch.append((math.sin(t) * 0.081 * scale_z, -0.044 - math.cos(t) * 0.084 * scale_z, z_off))
        add_bent_tube(bm_bulk, arch, radius=0.0038, segments=8, bend_steps=1, bend_radius=0.0, mat_index=0)

    box_project_uvs(bm_bulk, bounds_box=(Vector((-0.10, -0.14, -0.16)), Vector((0.10, 0.0, 0.16))))
    ob_bulk = finalize_mesh("BulkheadLamp", bm_bulk, materials, location=(0.0, 0.0, 0.0))

    # ------------------------------------------------------------------
    # 2. FluorescentTroffer (top flush at Z=0, protrudes down toward -Z)
    # ------------------------------------------------------------------
    bm_trof = bmesh.new()
    tl, tw, th = 1.22, 0.34, 0.095
    # Recessed sheet-metal outer bezel flange & side skirts
    add_beveled_box(bm_trof, (0.0, 0.0, -0.012), (tl, tw, 0.024), bevel=0.003, mat_index=3)
    # Four sloped perimeter housing walls forming open reflector cavity
    wall_t = 0.018
    for sy in (-1.0, 1.0):
        add_beveled_box(bm_trof, (0.0, sy * (tw * 0.5 - wall_t * 0.5), -th * 0.5), (tl, wall_t, th), bevel=0.003, mat_index=3)
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_trof, (sx * (tl * 0.5 - wall_t * 0.5), 0.0, -th * 0.5), (wall_t, tw - wall_t * 2.0, th), bevel=0.003, mat_index=3)
    # Center ballast channel spine
    add_beveled_box(bm_trof, (0.0, 0.0, -0.036), (tl - 0.05, 0.068, 0.032), bevel=0.003, mat_index=3)
    # Rusted corner bezel mounting screws
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_cylinder(
                bm_trof,
                (sx * (tl * 0.5 - 0.026), sy * (tw * 0.5 - 0.026), -th + 0.004),
                (sx * (tl * 0.5 - 0.026), sy * (tw * 0.5 - 0.026), -th - 0.005),
                0.006,
                segments=8,
                mat_index=0,
            )

    # Dual T8 fluorescent tubes + end tombstone sockets
    for ty in (-0.072, 0.072):
        for sx in (-1.0, 1.0):
            add_beveled_box(bm_trof, (sx * (tl * 0.5 - 0.036), ty, -0.056), (0.026, 0.024, 0.044), bevel=0.002, mat_index=0)
        add_cylinder(
            bm_trof,
            (-(tl * 0.5 - 0.048), ty, -0.066),
            (tl * 0.5 - 0.048, ty, -0.066),
            0.015,
            segments=14,
            mat_index=2,
        )

    # Two thin cross-baffle wire louver clips
    for bx in (-0.28, 0.28):
        add_beveled_box(bm_trof, (bx, 0.0, -th + 0.008), (0.008, tw - 0.024, 0.014), bevel=0.001, mat_index=0)

    box_project_uvs(bm_trof, bounds_box=(Vector((-tl * 0.5, -tw * 0.5, -th)), Vector((tl * 0.5, tw * 0.5, 0.0))))
    ob_trof = finalize_mesh("FluorescentTroffer", bm_trof, materials, location=(0.0, 0.0, 0.0))

    stats = export_glb(out_glb, objects=[ob_bulk, ob_trof])
    if preview_png:
        # Spread side-by-side for inspection contact sheet
        ob_bulk.location = (-0.52, 0.0, 0.24)
        ob_trof.location = (0.36, 0.0, 0.28)
        ob_trof.rotation_euler = (math.radians(-62.0), 0.0, math.radians(-16.0))
        render_raking_preview(preview_png, [ob_bulk, ob_trof], angles_deg=((18.0, 12.0),))
    return stats


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    res = build_bulkhead_fixture(
        root / "assets/models/reconstructed/bulkhead-fixture.glb",
        "/tmp/latchlight-work/map-blender/blender-previews/04-bulkhead-fixture.png",
    )
    print("BULKHEAD_FIXTURE:", res)
