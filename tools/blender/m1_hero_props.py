"""M1 Track 1 Hero Storytelling Props & Grounded Static Furnishings.

Replaces ALL programmer-art boxes and flat 2D webpage canvases with detailed 3D Blender assets:
  - Hero_DutyRadio (2F vintage institutional VHF transceiver + handset + coiled cord + whip antenna
    + desk logbook, clipboard, chipped mug & articulated desk lamp)
  - Hero_CRTMonitor + child mesh CRT_Screen (1990s institutional CCTV CRT with curved UV [0..1] screen
    for Track 3 live monochrome security feed)
  - Hero_Noticeboard (beveled wood frame, recessed corkboard, 6 physically curved/curled 3D pinned
    paper sheets with real 3D pushpins casting real shadows)
  - Hero_BreakerCabinet + separate child node BreakerLever (pivoted at rotary shaft for Track 3 pull anim)
  - Prop_Radiators (cast-iron sectional steam radiators + spoked red handwheels + vertical risers)
  - Static furniture matching src/solo-layout.js FURNITURE collision bounds (desks, counter, racks,
    lockers, archive boxes, floor cables). Dynamic moving props (FireDoorLeaf, UtilityCart, kickable
    chairs/crates) are intentionally excluded.
"""

from __future__ import annotations

import math
from typing import Dict, List, Sequence, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from m1_arch_shell import BREAKER_PANEL, CEIL_1F_GRID, RISE, t2b, tbox, tcyl, ttube, uv_world_box
from pbr_wear import add_beveled_box, add_bent_tube, add_cylinder, finalize_mesh


# ---------------------------------------------------------------------------
# Local-Space Hero Prop Helpers (Built cleanly in Blender Z-up, then placed)
# ---------------------------------------------------------------------------

def _add_knurled_knob(
    bm: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    axis_dir: Tuple[float, float, float],
    radius: float,
    depth: float,
    mat_skirt: int,
    mat_knob: int,
    mat_pointer: int,
) -> None:
    """Add a realistic knurled bakelite rotary knob with brushed aluminum skirt & white pointer notch."""
    c = Vector(center)
    d = Vector(axis_dir).normalized()
    # Aluminum base skirt
    add_cylinder(bm, c, c + d * (depth * 0.25), radius * 1.18, radius2=radius * 1.12, segments=16, mat_index=mat_skirt)
    # Main ribbed bakelite cap
    add_cylinder(bm, c + d * (depth * 0.22), c + d * depth, radius, radius2=radius * 0.90, segments=16, mat_index=mat_knob)
    # Subtle pointer indicator bar on top face
    up = Vector((0.0, 0.0, 1.0)) if abs(d.z) < 0.9 else Vector((1.0, 0.0, 0.0))
    side = d.cross(up).normalized()
    up2 = side.cross(d).normalized()
    p_tip = c + d * (depth + 0.0015) + up2 * (radius * 0.42)
    add_cylinder(bm, c + d * (depth + 0.001), p_tip, 0.0022, segments=6, mat_index=mat_pointer)


def _add_mug(bm: bmesh.types.BMesh, tx: float, ty: float, tz: float, mat_ceramic: int, mat_coffee: int, yaw: float = 0.0) -> None:
    """Detailed hollow ceramic coffee mug with curved handle and dark coffee stain inside."""
    f1 = tcyl(bm, (tx, ty, tz), (tx, ty + 0.095, tz), 0.042, radius2=0.044, segments=24, mat_index=mat_ceramic)
    f2 = tcyl(bm, (tx, ty + 0.088, tz), (tx, ty + 0.096, tz), 0.036, segments=24, mat_index=mat_coffee)
    for f in f1 + f2:
        if abs(f.normal.z) < 0.7:
            f.smooth = True
    # Curved C-handle
    hx_dir = math.cos(yaw)
    hz_dir = math.sin(yaw)
    h_pts = [
        (tx + hx_dir * 0.040, ty + 0.076, tz + hz_dir * 0.040),
        (tx + hx_dir * 0.068, ty + 0.066, tz + hz_dir * 0.068),
        (tx + hx_dir * 0.068, ty + 0.030, tz + hz_dir * 0.068),
        (tx + hx_dir * 0.040, ty + 0.022, tz + hz_dir * 0.040),
    ]
    f3 = ttube(bm, h_pts, radius=0.0065, segments=10, bend_steps=4, bend_radius=0.014, mat_index=mat_ceramic)
    for f in f3:
        f.smooth = True


# ---------------------------------------------------------------------------
# 1. Hero_DutyRadio (2F Vintage Institutional VHF Desktop Transceiver)
# ---------------------------------------------------------------------------

def build_hero_duty_radio(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Build museum-grade vintage VHF Duty Radio + desk ensemble on 2F up-desk.

    Placed at Three.js (-4.78, RISE + 0.83, 4.62), facing +X into the 2F Gallery.
    In Blender space, front faces +X, width spans Y (Three.js -Z), height is Z (Three.js +Y).
    """
    mat_list = [
        mats["radio_chassis"],   # 0
        mats["radio_faceplate"], # 1
        mats["radio_dial"],      # 2
        mats["radio_bakelite"],  # 3
        mats["radio_chrome"],    # 4
        mats["radio_led"],       # 5
        mats["cable_rubber"],    # 6
        mats["notice_papers"],   # 7
        mats["ceramic_mug"],     # 8
        mats["desk_wood"],       # 9
    ]

    # Build radio in clean local Blender coords (origin at bottom-center of chassis, front facing +X)
    bm = bmesh.new()
    # Dimensions: Depth along X = 0.34m, Width along Y = 0.52m, Height along Z = 0.25m
    dx, wy, hz = 0.34, 0.52, 0.25

    # 4 rubber isolator feet (z = 0..0.016)
    for sx in (-0.13, 0.13):
        for sy in (-0.21, 0.21):
            add_cylinder(bm, (sx, sy, 0.0), (sx, sy, 0.016), 0.018, radius2=0.015, segments=12, mat_index=6)

    # Main stamped-steel outer enclosure shell (z = 0.016..0.266)
    z0 = 0.016
    add_beveled_box(bm, (-0.01, 0.0, z0 + hz * 0.5), (dx - 0.02, wy, hz), bevel=0.010, segments=2, mat_index=0)
    # Iconic institutional top/side overhang glare hood around front face (+X = +0.16..+0.195)
    add_beveled_box(bm, (dx * 0.5 + 0.006, 0.0, z0 + hz - 0.008), (0.048, wy + 0.006, 0.016), bevel=0.003, mat_index=0)
    add_beveled_box(bm, (dx * 0.5 + 0.002, 0.0, z0 + 0.008), (0.040, wy + 0.006, 0.016), bevel=0.003, mat_index=0)
    for sy in (-wy * 0.5 + 0.008, wy * 0.5 - 0.008):
        add_beveled_box(bm, (dx * 0.5 + 0.002, sy, z0 + hz * 0.5), (0.042, 0.016, hz), bevel=0.003, mat_index=0)

    # Side cooling louver vents on both +Y and -Y cabinet flanks
    for sy_side in (-1.0, 1.0):
        for k in range(6):
            add_beveled_box(
                bm,
                (-0.04, sy_side * (wy * 0.5 + 0.003), z0 + 0.055 + k * 0.024),
                (0.16, 0.006, 0.009),
                bevel=0.001,
                mat_index=3,
            )

    # Recessed brushed-aluminum front faceplate (x = +0.162, y in [-0.24, +0.24], z in [0.032, 0.250])
    # NOTE: When viewing a +X face from +X looking toward -X, viewer LEFT is -Y and viewer RIGHT is +Y!
    fx = dx * 0.5 - 0.006
    fp_faces = add_beveled_box(bm, (fx, 0.0, z0 + hz * 0.5), (0.012, wy - 0.032, hz - 0.032), bevel=0.002, mat_index=1)
    uv_layer = bm.loops.layers.uv.verify()
    for f in fp_faces:
        for l in f.loops:
            # u=0 at viewer-left (-Y), u=1 at viewer-right (+Y) -> reads crisp left-to-right!
            u = (l.vert.co.y + (wy - 0.032) * 0.5) / (wy - 0.032)
            v = (l.vert.co.z - (z0 + 0.016)) / (hz - 0.032)
            l[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))

    # Corner hex faceplate screws
    for sy in (-0.225, 0.225):
        for sz in (z0 + 0.028, z0 + hz - 0.028):
            add_cylinder(bm, (fx + 0.005, sy, sz), (fx + 0.011, sy, sz), 0.0055, segments=6, mat_index=4)

    # VIEWER-LEFT HALF (-Y side when looking at front +X): Louvered Acoustic Speaker Grille
    add_beveled_box(bm, (fx + 0.005, -0.125, z0 + 0.114), (0.006, 0.195, 0.156), bevel=0.001, mat_index=3)
    for i in range(8):
        lz = z0 + 0.048 + i * 0.0180
        add_beveled_box(bm, (fx + 0.011, -0.125, lz), (0.014, 0.184, 0.006), bevel=0.001, mat_index=0)
    add_beveled_box(bm, (fx + 0.009, -0.125, z0 + 0.193), (0.012, 0.202, 0.008), mat_index=4)
    add_beveled_box(bm, (fx + 0.009, -0.125, z0 + 0.035), (0.012, 0.202, 0.008), mat_index=4)

    # VIEWER-RIGHT UPPER (+Y side when looking at front +X): Recessed Backlit Amber Frequency Dial & S-Meter
    dy_c, dz_c = 0.102, z0 + 0.168
    dw_y, dh_z = 0.235, 0.088
    add_beveled_box(bm, (fx + 0.009, dy_c, dz_c + dh_z * 0.5), (0.016, dw_y + 0.014, 0.008), bevel=0.001, mat_index=3)
    add_beveled_box(bm, (fx + 0.009, dy_c, dz_c - dh_z * 0.5), (0.016, dw_y + 0.014, 0.008), bevel=0.001, mat_index=3)
    for sy in (dy_c - dw_y * 0.5, dy_c + dw_y * 0.5):
        add_beveled_box(bm, (fx + 0.009, sy, dz_c), (0.016, 0.008, dh_z + 0.012), bevel=0.001, mat_index=3)
    dial_faces = add_beveled_box(bm, (fx + 0.007, dy_c, dz_c), (0.004, dw_y - 0.004, dh_z - 0.004), mat_index=2)
    for f in dial_faces:
        for l in f.loops:
            u = (l.vert.co.y - (dy_c - dw_y * 0.5)) / dw_y
            v = (l.vert.co.z - (dz_c - dh_z * 0.5)) / dh_z
            l[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))

    # VIEWER-RIGHT LOWER CONTROLS (+Y side): 3 Knurled Bakelite Rotary Knobs aligned directly above SQL / VOL / TUNE!
    _add_knurled_knob(bm, (fx + 0.006, 0.018, z0 + 0.084), (1, 0, 0), 0.019, 0.024, 4, 3, 8)   # SQL
    _add_knurled_knob(bm, (fx + 0.006, 0.095, z0 + 0.084), (1, 0, 0), 0.022, 0.026, 4, 3, 8)   # VOL
    _add_knurled_knob(bm, (fx + 0.006, 0.180, z0 + 0.084), (1, 0, 0), 0.028, 0.030, 4, 3, 8)   # TUNE

    # 3 Chrome toggle switches with hex locknuts
    for k, sy in enumerate((0.018, 0.055, 0.092)):
        tz_s = z0 + 0.036
        add_cylinder(bm, (fx + 0.005, sy, tz_s), (fx + 0.013, sy, tz_s), 0.007, segments=6, mat_index=4)
        tilt_z = 0.010 if k != 1 else -0.009
        add_cylinder(bm, (fx + 0.011, sy, tz_s), (fx + 0.029, sy, tz_s + tilt_z), 0.0032, radius2=0.0042, segments=8, mat_index=4)

    # Hooded Red Transmit Pilot Jewel Lamp (top-right corner of faceplate)
    add_cylinder(bm, (fx + 0.005, 0.215, z0 + 0.222), (fx + 0.016, 0.215, z0 + 0.222), 0.011, segments=12, mat_index=4)
    add_cylinder(bm, (fx + 0.014, 0.215, z0 + 0.222), (fx + 0.022, 0.215, z0 + 0.222), 0.007, radius2=0.005, segments=10, mat_index=5)

    # Front recessed 1/4-inch microphone jack socket (on viewer-left lower corner near handset!)
    add_cylinder(bm, (fx + 0.005, -0.205, z0 + 0.036), (fx + 0.016, -0.205, z0 + 0.036), 0.009, segments=10, mat_index=4)

    # SIDE-MOUNTED CRADLE & HEAVY BLACK BAKELITE HANDSET (on -Y / viewer-left flank of radio — hero visible!)
    hy_cradle = -wy * 0.5 - 0.018
    add_beveled_box(bm, (0.01, -wy * 0.5 - 0.006, z0 + 0.14), (0.14, 0.012, 0.055), bevel=0.002, mat_index=4)
    for cx_f in (-0.042, 0.058):
        add_bent_tube(
            bm,
            [(cx_f, -wy * 0.5 - 0.008, z0 + 0.14), (cx_f, hy_cradle - 0.026, z0 + 0.14), (cx_f, hy_cradle - 0.026, z0 + 0.172)],
            radius=0.0045,
            segments=8,
            bend_steps=2,
            bend_radius=0.008,
            mat_index=4,
        )
    h_y = hy_cradle - 0.016
    h_z = z0 + 0.165
    add_bent_tube(
        bm,
        [(-0.095, h_y + 0.010, h_z - 0.012), (-0.045, h_y - 0.006, h_z + 0.012), (0.065, h_y - 0.006, h_z + 0.012), (0.115, h_y + 0.010, h_z - 0.012)],
        radius=0.015,
        segments=12,
        bend_steps=3,
        bend_radius=0.022,
        mat_index=3,
    )
    for cx_c in (-0.095, 0.115):
        add_cylinder(bm, (cx_c, h_y + 0.008, h_z - 0.010), (cx_c, h_y + 0.032, h_z - 0.010), 0.028, radius2=0.024, segments=16, mat_index=3)
    add_beveled_box(bm, (0.012, h_y - 0.018, h_z + 0.012), (0.052, 0.008, 0.014), bevel=0.002, mat_index=5)

    # REAL 3D HELICAL COILED RUBBER CORD from Handset base -> Desk -> Front Mic Jack!
    cord_pts: List[Tuple[float, float, float]] = []
    n_helix = 72
    p_start = Vector((0.115, h_y - 0.002, h_z - 0.035))
    p_mid = Vector((0.205, -0.255, 0.022))
    p_end = Vector((fx + 0.020, -0.205, z0 + 0.036))
    for i in range(n_helix + 1):
        t = i / n_helix
        # Quadratic Bezier spine
        spine = ((1 - t) ** 2) * p_start + (2 * (1 - t) * t) * p_mid + (t ** 2) * p_end
        # Tangent approx
        tang = (2 * (1 - t) * (p_mid - p_start) + 2 * t * (p_end - p_mid)).normalized()
        ref = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
        b1 = tang.cross(ref).normalized()
        b2 = tang.cross(b1).normalized()
        # Coil fades smoothly to 0 at endpoints
        env = math.sin(t * math.pi) ** 0.55
        coil_r = 0.012 * env
        ang = t * math.tau * 11.0
        pt = spine + (b1 * math.cos(ang) + b2 * math.sin(ang)) * coil_r
        pt.z = max(pt.z, 0.007)
        cord_pts.append((pt.x, pt.y, pt.z))
    add_bent_tube(bm, cord_pts, radius=0.0038, segments=6, bend_steps=1, bend_radius=0.0, mat_index=6)

    # TELESCOPIC CHROME WHIP ANTENNA (rear-north top corner, tilted slightly back)
    ax, ay, az = -0.11, 0.21, z0 + hz
    add_cylinder(bm, (ax, ay, az), (ax, ay, az + 0.026), 0.016, radius2=0.013, segments=12, mat_index=4)
    # 4 stepped telescopic sections rising 0.68m
    a_dir = Vector((-0.14, 0.04, 1.0)).normalized()
    seg_lens = [(0.024, 0.20, 0.0065), (0.20, 0.39, 0.0052), (0.39, 0.56, 0.0040), (0.56, 0.72, 0.0030)]
    for s0, s1, rad in seg_lens:
        p0 = Vector((ax, ay, az)) + a_dir * s0
        p1 = Vector((ax, ay, az)) + a_dir * s1
        add_cylinder(bm, p0, p1, rad, radius2=rad * 0.92, segments=8, mat_index=4)
    tip = Vector((ax, ay, az)) + a_dir * 0.725
    add_cylinder(bm, tip - a_dir * 0.006, tip + a_dir * 0.006, 0.006, segments=10, mat_index=4)

    # Project box UVs on all non-faceplate, non-dial faces
    other_faces = [f for f in bm.faces if f.material_index not in (1, 2)]
    uv_world_box(bm, other_faces, scale=0.6)

    # Place Hero_DutyRadio cleanly on 2F up-desk at Three.js (-4.78, RISE + 0.83, 4.62)
    radio_loc_b = t2b(-4.78, RISE + 0.83, 4.62)
    ob_radio = finalize_mesh("Hero_DutyRadio", bm, mat_list, collection=coll, location=radio_loc_b)
    ob_radio.rotation_euler = Euler((0.0, 0.0, math.radians(-14.0)), "XYZ")

    # -----------------------------------------------------------------------
    # 2F Desk Storytelling Ensemble (Open Logbook, Clipboard, Mug, Desk Lamp)
    # -----------------------------------------------------------------------
    bm_clut = bmesh.new()
    desk_y = RISE + 0.83

    # Open shift logbook resting beside radio at (-4.72, desk_y, 4.05)
    tbox(bm_clut, -4.74, desk_y + 0.008, 4.04, 0.28, 0.014, 0.36, bevel=0.003, mat_index=3, rot_three_xyz=(0.0, 0.14, 0.0))
    # Two gently arched open paper pages
    tbox(bm_clut, -4.73, desk_y + 0.018, 3.96, 0.24, 0.008, 0.16, bevel=0.002, mat_index=7, rot_three_xyz=(0.0, 0.14, 0.0))
    tbox(bm_clut, -4.75, desk_y + 0.018, 4.13, 0.24, 0.008, 0.16, bevel=0.002, mat_index=7, rot_three_xyz=(0.0, 0.14, 0.0))

    # Metal clipboard angled near front edge of desk
    tbox(bm_clut, -4.60, desk_y + 0.005, 4.98, 0.22, 0.008, 0.29, bevel=0.002, mat_index=9, rot_three_xyz=(0.0, -0.32, 0.0))
    tbox(bm_clut, -4.60, desk_y + 0.011, 4.98, 0.19, 0.003, 0.25, mat_index=7, rot_three_xyz=(0.0, -0.32, 0.0))
    tbox(bm_clut, -4.63, desk_y + 0.018, 4.86, 0.08, 0.012, 0.024, bevel=0.002, mat_index=4, rot_three_xyz=(0.0, -0.32, 0.0))

    # Chipped ceramic coffee mug on desk
    _add_mug(bm_clut, -4.60, desk_y, 4.28, mat_ceramic=8, mat_coffee=3, yaw=0.7)

    # Articulated institutional gooseneck desk task lamp at north corner of desk (-4.96, desk_y, 3.92)
    tcyl(bm_clut, (-4.96, desk_y, 3.92), (-4.96, desk_y + 0.024, 3.92), 0.085, radius2=0.072, segments=16, mat_index=0)
    ttube(
        bm_clut,
        [(-4.96, desk_y + 0.020, 3.92), (-4.98, desk_y + 0.34, 3.94), (-4.82, desk_y + 0.46, 4.10), (-4.75, desk_y + 0.40, 4.18)],
        radius=0.0085,
        segments=8,
        bend_steps=4,
        bend_radius=0.06,
        mat_index=4,
    )
    # Conical enamel lamp shade aimed down toward radio & logbook
    tcyl(bm_clut, (-4.76, desk_y + 0.41, 4.16), (-4.71, desk_y + 0.31, 4.25), 0.036, radius2=0.095, segments=16, mat_index=0)

    uv_world_box(bm_clut, scale=0.6)
    ob_clut = finalize_mesh("Prop_UpperDeskClutter", bm_clut, mat_list, collection=coll)
    return [ob_radio, ob_clut]


# ---------------------------------------------------------------------------
# 2. Hero_CRTMonitor + CRT_Screen (1F Side-Room 1990s Institutional CCTV CRT)
# ---------------------------------------------------------------------------

def build_hero_crt_monitor(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Build chunky 1990s institutional CCTV CRT Monitor + separate curved UV [0..1] CRT_Screen.

    Placed on Side Room desk (duty-records-desk at (-2.35, 0.78, 0.78)) angled toward doorway!
    In local Blender coords, screen faces +Y (or +X), let's make screen face +X so rotation is intuitive.
    """
    mat_body_list = [
        mats["crt_plastic"],   # 0
        mats["crt_bezel"],     # 1
        mats["crt_led"],       # 2
        mats["radio_chrome"],  # 3
        mats["cable_rubber"],  # 4
        mats["ceramic_mug"],   # 5
        mats["notice_papers"], # 6
    ]

    bm = bmesh.new()
    # Monitor local dimensions: Depth X = 0.38m, Width Y = 0.38m, Height Z = 0.34m (screen faces +X)
    # Swivel pedestal base (z = 0..0.042)
    add_beveled_box(bm, (0.0, 0.0, 0.012), (0.28, 0.28, 0.024), bevel=0.005, mat_index=0)
    add_cylinder(bm, (0.0, 0.0, 0.020), (0.0, 0.0, 0.048), 0.095, radius2=0.082, segments=18, mat_index=1)

    z0 = 0.046
    # Front boxy CRT main cabinet (x in [-0.04, +0.18], y in [-0.19, +0.19], z in [z0, z0+0.33])
    add_beveled_box(bm, (0.07, 0.0, z0 + 0.165), (0.22, 0.38, 0.33), bevel=0.012, segments=2, mat_index=0)
    # Tapered deep rear cathode-ray housing (x in [-0.21, -0.02])
    add_beveled_box(bm, (-0.115, 0.0, z0 + 0.168), (0.18, 0.30, 0.255), bevel=0.014, segments=2, mat_index=0)
    add_beveled_box(bm, (-0.215, 0.0, z0 + 0.165), (0.06, 0.19, 0.165), bevel=0.008, mat_index=0)

    # Top & side cooling ventilation louver slots
    for k in range(8):
        lx = -0.14 + k * 0.026
        add_beveled_box(bm, (lx, 0.0, z0 + 0.300 if lx < -0.03 else z0 + 0.331), (0.010, 0.22, 0.008), mat_index=1)
    for sy_s in (-1.0, 1.0):
        for k in range(6):
            add_beveled_box(bm, (-0.09, sy_s * 0.152, z0 + 0.11 + k * 0.026), (0.12, 0.008, 0.010), mat_index=1)

    # Stepped dark front bezel framing the 14" curved glass screen (screen opening y in [-0.145, 0.145], z in [z0+0.075, z0+0.295])
    fx = 0.182
    add_beveled_box(bm, (fx, 0.0, z0 + 0.312), (0.026, 0.365, 0.036), bevel=0.005, mat_index=1)  # Top bezel
    add_beveled_box(bm, (fx, 0.0, z0 + 0.038), (0.026, 0.365, 0.074), bevel=0.005, mat_index=1)  # Bottom control chin
    for sy in (-0.165, 0.165):
        add_beveled_box(bm, (fx, sy, z0 + 0.185), (0.026, 0.038, 0.265), bevel=0.005, mat_index=1)

    # Front lower control strip: recessed power button, green power LED, 3 rotary tuning dials
    add_beveled_box(bm, (fx + 0.014, -0.135, z0 + 0.038), (0.012, 0.024, 0.018), bevel=0.002, mat_index=0)  # Power switch
    add_cylinder(bm, (fx + 0.012, -0.105, z0 + 0.038), (fx + 0.018, -0.105, z0 + 0.038), 0.0055, segments=10, mat_index=2)  # Green LED
    for sy in (-0.045, 0.005, 0.055):
        add_cylinder(bm, (fx + 0.010, sy, z0 + 0.038), (fx + 0.024, sy, z0 + 0.038), 0.010, radius2=0.009, segments=12, mat_index=0)

    # Rear BNC coax video connectors + power inlet + coiled black coax cables trailing off rear
    for sy in (-0.04, 0.0, 0.04):
        add_cylinder(bm, (-0.245, sy, z0 + 0.13), (-0.270, sy, z0 + 0.13), 0.008, segments=10, mat_index=3)
    add_bent_tube(
        bm,
        [(-0.270, -0.04, z0 + 0.13), (-0.36, -0.08, z0 + 0.08), (-0.42, -0.15, 0.01), (-0.48, -0.22, -0.35)],
        radius=0.006,
        segments=8,
        bend_steps=3,
        bend_radius=0.035,
        mat_index=4,
    )
    add_bent_tube(
        bm,
        [(-0.270, 0.04, z0 + 0.13), (-0.34, 0.06, z0 + 0.04), (-0.44, 0.08, 0.01), (-0.50, 0.10, -0.35)],
        radius=0.007,
        segments=8,
        bend_steps=3,
        bend_radius=0.035,
        mat_index=4,
    )

    uv_world_box(bm, scale=0.6)

    # Place Hero_CRTMonitor on Side Room desk at Three.js (-2.42, 0.78, 0.78), facing +X & slightly -Z (toward doorway!)
    crt_loc_b = t2b(-2.42, 0.78, 0.78)
    crt_rot = Euler((0.0, 0.0, math.radians(24.0)), "XYZ")  # Rotated slightly toward NE doorway & observation window
    ob_crt = finalize_mesh("Hero_CRTMonitor", bm, mat_body_list, collection=coll, location=crt_loc_b)
    ob_crt.rotation_euler = crt_rot

    # -----------------------------------------------------------------------
    # Dedicated Separate Child Mesh: CRT_Screen (Convex Curved Glass, UV [0..1])
    # -----------------------------------------------------------------------
    bm_scr = bmesh.new()
    nu, nv = 8, 6
    scr_w, scr_h = 0.296, 0.224
    scr_z_mid = z0 + 0.186
    verts_grid: List[List[bmesh.types.BMVert]] = []
    for iv in range(nv + 1):
        row = []
        v = iv / nv  # 0 bottom .. 1 top
        vz = scr_z_mid + (v - 0.5) * scr_h
        for iu in range(nu + 1):
            u = iu / nu  # 0 viewer-left (-Y) .. 1 viewer-right (+Y) when looking at +X screen!
            vy = (u - 0.5) * scr_w
            # Gentle convex CRT glass pillow bulge (+16mm at center, tucked into bezel at edges)
            du = (u - 0.5) * 2.0
            dv = (v - 0.5) * 2.0
            bulge = 0.016 * max(0.0, 1.0 - 0.65 * (du * du + dv * dv))
            vx = fx - 0.002 + bulge
            row.append(bm_scr.verts.new(Vector((vx, vy, vz))))
        verts_grid.append(row)

    uv_l = bm_scr.loops.layers.uv.verify()
    for iv in range(nv):
        for iu in range(nu):
            v00 = verts_grid[iv][iu]
            v10 = verts_grid[iv][iu + 1]
            v11 = verts_grid[iv + 1][iu + 1]
            v01 = verts_grid[iv + 1][iu]
            # Outward normal points +X: (v10 - v00) is +Y, (v01 - v00) is +Z, (+Y) x (+Z) = +X!
            f = bm_scr.faces.new((v00, v10, v11, v01))
            f.smooth = True
            uvs = [(iu / nu, iv / nv), ((iu + 1) / nu, iv / nv), ((iu + 1) / nu, (iv + 1) / nv), (iu / nu, (iv + 1) / nv)]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_l].uv = uv

    ob_scr = finalize_mesh("CRT_Screen", bm_scr, [mats["crt_screen"]], collection=coll, location=(0.0, 0.0, 0.0))
    ob_scr.parent = ob_crt

    # Add companion CCTV switcher box & coffee mug on the Side Room desk
    bm_acc = bmesh.new()
    tbox(bm_acc, -2.02, 0.78 + 0.032, 0.88, 0.24, 0.064, 0.18, bevel=0.004, mat_index=1, rot_three_xyz=(0.0, -0.18, 0.0))
    for k in range(4):
        tbox(bm_acc, -1.91, 0.78 + 0.034, 0.82 + k * 0.035, 0.022, 0.016, 0.020, bevel=0.002, mat_index=0, rot_three_xyz=(0.0, -0.18, 0.0))
    _add_mug(bm_acc, -2.08, 0.78, 0.56, mat_ceramic=5, mat_coffee=1, yaw=-0.4)
    # Scattered report sheets on Side Room desk
    tbox(bm_acc, -2.55, 0.78 + 0.003, 0.54, 0.21, 0.003, 0.28, mat_index=6, rot_three_xyz=(0.0, 0.22, 0.0))
    uv_world_box(bm_acc, scale=0.6)
    ob_acc = finalize_mesh("Prop_SideRoomDeskClutter", bm_acc, mat_body_list, collection=coll)

    return [ob_crt, ob_scr, ob_acc]


# ---------------------------------------------------------------------------
# 3. Hero_Noticeboard (3D Physical Corkboard + Curved Pinned Papers + Pushpins)
# ---------------------------------------------------------------------------

def build_hero_noticeboard(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Build 3D physical wooden corkboard with 6 curved/curled pinned paper sheets & 3D pushpins.

    Mounted on Corridor Entry west wall face (x = -0.03, y = 1.56, z = 3.85), facing +X.
    """
    mat_list = [
        mats["notice_frame"],   # 0
        mats["notice_cork"],    # 1
        mats["notice_papers"],  # 2
        mats["pushpin_red"],    # 3
        mats["brass"],          # 4
    ]

    bm = bmesh.new()
    # Local Blender coords: back flush at X=0, faces +X, width along Y (1.18m), height along Z (0.76m)
    bw, bh, bd = 1.18, 0.76, 0.036
    ft = 0.044  # frame rail width

    # Recessed granular corkboard backing
    add_beveled_box(bm, (0.010, 0.0, 0.0), (0.018, bw - ft, bh - ft), bevel=0.001, mat_index=1)

    # 4 Beveled mitered walnut wood frame rails
    add_beveled_box(bm, (bd * 0.5, 0.0, bh * 0.5 - ft * 0.5), (bd, bw, ft), bevel=0.004, mat_index=0)
    add_beveled_box(bm, (bd * 0.5, 0.0, -bh * 0.5 + ft * 0.5), (bd, bw, ft), bevel=0.004, mat_index=0)
    add_beveled_box(bm, (bd * 0.5, -bw * 0.5 + ft * 0.5, 0.0), (bd, ft, bh - ft * 2 + 0.004), bevel=0.004, mat_index=0)
    add_beveled_box(bm, (bd * 0.5, bw * 0.5 - ft * 0.5, 0.0), (bd, ft, bh - ft * 2 + 0.004), bevel=0.004, mat_index=0)
    # 4 Brass corner reinforcement brackets
    for sy in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            add_beveled_box(bm, (bd + 0.001, sy * (bw * 0.5 - 0.026), sz * (bh * 0.5 - 0.026)), (0.004, 0.052, 0.052), bevel=0.001, mat_index=4)

    uv_world_box(bm, scale=0.8)
    uv_layer = bm.loops.layers.uv.verify()

    # 6 Physically Curved, Slightly Curled, Overlapping 3D Pinned Paper Sheets + Real 3D Pushpins!
    # Each paper spec: (center_y, center_z, width_y, height_z, tilt_deg, curl_mm, quad_u0, quad_v0, layer_x_offset, pin_mat)
    # Note: In our 2x2 notice_papers atlas, v=0.5..1.0 is top row (quads 0,1), v=0.0..0.5 is bottom row (quads 2,3).
    paper_specs = [
        # Left big sheet: Night Shift Rounds (top-left atlas quadrant)
        (0.32, 0.04, 0.29, 0.38, -2.5, 0.015, 0.0, 0.5, 0.020, 3),
        # Center-left overlapping memo: Maintenance Memo 4B (top-right atlas quadrant)
        (0.02, 0.06, 0.27, 0.35, 3.8, 0.018, 0.5, 0.5, 0.024, 4),
        # Center-right diagram: Annex 1F Floor Plan (bottom-left atlas quadrant)
        (-0.29, 0.05, 0.28, 0.34, -1.8, 0.013, 0.0, 0.0, 0.021, 3),
        # Bottom-right smaller dispatch channel slip (bottom-right atlas quadrant)
        (-0.33, -0.17, 0.21, 0.24, 5.2, 0.020, 0.5, 0.0, 0.026, 4),
        # Bottom-left crooked note slip
        (0.18, -0.18, 0.19, 0.21, -6.4, 0.016, 0.5, 0.5, 0.027, 3),
        # Far-left small reminder slip
        (0.46, -0.14, 0.15, 0.20, 4.1, 0.014, 0.5, 0.0, 0.023, 4),
    ]

    for py, pz, pw, ph, tilt_deg, curl, qu0, qv0, x_base, pin_mat in paper_specs:
        tilt = math.radians(tilt_deg)
        ct, st = math.cos(tilt), math.sin(tilt)
        nu, nv = 5, 6
        grid: List[List[bmesh.types.BMVert]] = []
        for iv in range(nv + 1):
            row = []
            v = iv / nv  # 0 bottom .. 1 top (pinned near top!)
            lz = (v - 0.5) * ph
            for iu in range(nu + 1):
                u = iu / nu  # 0 viewer-left (-Y) .. 1 viewer-right (+Y) when looking at +X board!
                ly = (u - 0.5) * pw
                # Physical gravity bow + lifted lower-right / lower-left corner curl!
                dist_from_top = 1.0 - v
                corner_lift = (abs(u - 0.5) * 2.0) ** 1.6 * (dist_from_top ** 1.8) * curl
                mid_bow = math.sin(dist_from_top * math.pi) * (curl * 0.35)
                lx = x_base + corner_lift + mid_bow
                # Apply in-plane paper tilt around X
                ry = py + ly * ct - lz * st
                rz = pz + ly * st + lz * ct
                row.append(bm.verts.new(Vector((lx, ry, rz))))
            grid.append(row)

        for iv in range(nv):
            for iu in range(nu):
                v00, v10, v11, v01 = grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]
                f = bm.faces.new((v00, v10, v11, v01))
                f.material_index = 2
                f.smooth = True
                # Map strictly inside quadrant [qu0+0.01 .. qu0+0.49] x [qv0+0.01 .. qv0+0.49]
                for loop, (lu, lv) in zip(
                    f.loops,
                    [(iu / nu, iv / nv), ((iu + 1) / nu, iv / nv), ((iu + 1) / nu, (iv + 1) / nv), (iu / nu, (iv + 1) / nv)],
                ):
                    loop[uv_layer].uv = (qu0 + 0.01 + lu * 0.48, qv0 + 0.01 + lv * 0.48)

        # 3D Pushpins at top center (or top corners for wider sheets)
        pin_offsets = [(-pw * 0.32, ph * 0.43), (pw * 0.32, ph * 0.43)] if pw > 0.24 else [(0.0, ph * 0.42)]
        for oy, oz in pin_offsets:
            ry = py + oy * ct - oz * st
            rz = pz + oy * st + oz * ct
            # Steel pin needle piercing corkboard + collared plastic/brass head casting shadow!
            add_cylinder(bm, (0.016, ry, rz), (x_base + 0.008, ry, rz), 0.0014, segments=6, mat_index=4)
            add_cylinder(bm, (x_base + 0.003, ry, rz), (x_base + 0.013, ry, rz), 0.0062, radius2=0.0046, segments=10, mat_index=pin_mat)
            add_cylinder(bm, (x_base + 0.013, ry, rz), (x_base + 0.019, ry, rz), 0.0072, radius2=0.0065, segments=10, mat_index=pin_mat)

    loc_b = t2b(-0.028, 1.56, 3.85)
    ob_board = finalize_mesh("Hero_Noticeboard", bm, mat_list, collection=coll, location=loc_b)
    return [ob_board]


# ---------------------------------------------------------------------------
# 4. Hero_BreakerCabinet + Separate Child Node BreakerLever (Side Room)
# ---------------------------------------------------------------------------

def build_hero_breaker_cabinet(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Heavy NEMA-12 Breaker Cabinet at BREAKER_PANEL (-1.65, 1.46, -1.52) + separate BreakerLever node.

    Mounted on north fire-wall (z = -1.52), front facing +Z (Blender -Y).
    BreakerLever is a separate child object whose origin is at the exact rotary pivot shaft so
    Track 3 animates pulling it downward cleanly!
    """
    mat_list = [
        mats["breaker_enamel"],    # 0
        mats["brushed_steel"],     # 1
        mats["breaker_led"],       # 2
        mats["breaker_lever_red"], # 3
        mats["door_frame"],        # 4
    ]

    bw, bd, bh = 0.52, 0.20, 0.70
    bm = bmesh.new()
    # Back flush at Y=0, protrudes toward -Y (Three.js +Z)
    add_beveled_box(bm, (0.0, -bd * 0.5, 0.0), (bw, bd, bh), bevel=0.006, mat_index=0)
    # Hinged front door with shadow seam + recessed inner frame
    front_faces = add_beveled_box(bm, (0.0, -bd - 0.011, 0.0), (bw - 0.018, 0.022, bh - 0.018), bevel=0.005, mat_index=0)
    add_beveled_box(bm, (0.0, -bd - 0.022, 0.0), (bw - 0.072, 0.007, bh - 0.072), bevel=0.002, mat_index=0)

    # Map front door UVs cleanly to [0..1] so DANGER 440V warning plate is crisp & upright
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        if f.normal.y < -0.7:
            for l in f.loops:
                u = (l.vert.co.x + bw * 0.5) / bw
                v = (l.vert.co.z + bh * 0.5) / bh
                l[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
        else:
            for l in f.loops:
                u = (l.vert.co.x + bw * 0.5) / bw
                v = (l.vert.co.z + bh * 0.5) / bh
                l[uv_layer].uv = (u * 0.16, v * 0.34)

    fy = -bd - 0.025
    # 4 Corner mounting ears + hex bolts
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            mx, mz = sx * (bw * 0.5 + 0.016), sz * (bh * 0.5 - 0.05)
            add_beveled_box(bm, (mx, -0.008, mz), (0.036, 0.014, 0.046), bevel=0.002, mat_index=1)
            add_cylinder(bm, (mx, -0.015, mz), (mx, -0.024, mz), 0.007, segments=6, mat_index=1)
    # Left heavy steel hinges
    for hz in (-0.21, 0.21):
        add_cylinder(bm, (-bw * 0.5 + 0.004, -bd - 0.008, hz - 0.038), (-bw * 0.5 + 0.004, -bd - 0.008, hz + 0.038), 0.009, segments=10, mat_index=1)
    # Right turn-latch handle
    add_beveled_box(bm, (0.155, fy - 0.006, -0.035), (0.048, 0.014, 0.095), bevel=0.003, mat_index=4)
    add_beveled_box(bm, (0.155, fy - 0.026, -0.035), (0.018, 0.032, 0.052), bevel=0.004, mat_index=1)
    # Side rotary disconnect housing box (on +X east flank)
    add_beveled_box(bm, (bw * 0.5 + 0.016, -bd * 0.55, 0.04), (0.032, 0.082, 0.145), bevel=0.004, mat_index=4)

    # Hooded crimson status LED indicator (top right of door)
    add_cylinder(bm, (0.145, fy + 0.002, 0.205), (0.145, fy - 0.018, 0.205), 0.020, radius2=0.016, segments=14, mat_index=4)
    add_cylinder(bm, (0.145, fy - 0.014, 0.205), (0.145, fy - 0.024, 0.205), 0.011, radius2=0.008, segments=12, mat_index=2)

    # 3 Top galvanized EMT conduits rising all the way into the 1F ceiling grid (z_top = CEIL_1F_GRID - 1.46 = +1.16m)
    z_ceil_rel = CEIL_1F_GRID - BREAKER_PANEL["y"] + 0.06
    for cx, cr in ((-0.14, 0.018), (0.0, 0.024), (0.13, 0.015)):
        add_cylinder(bm, (cx, -0.065, bh * 0.5), (cx, -0.065, bh * 0.5 + 0.034), cr + 0.009, segments=8, mat_index=1)
        add_cylinder(bm, (cx, -0.065, bh * 0.5 + 0.030), (cx, -0.065, z_ceil_rel), cr, segments=12, mat_index=1)
        add_beveled_box(bm, (cx, -0.032, bh * 0.5 + 0.42), (cr * 2.8 + 0.030, 0.056, 0.024), bevel=0.002, mat_index=1)
    # Bottom heavy feeder conduit descending cleanly to floor (-1.46m)
    z_floor_rel = -BREAKER_PANEL["y"]
    add_cylinder(bm, (0.04, -0.065, -bh * 0.5), (0.04, -0.065, -bh * 0.5 - 0.034), 0.028, segments=8, mat_index=1)
    add_cylinder(bm, (0.04, -0.065, -bh * 0.5 - 0.030), (0.04, -0.065, z_floor_rel), 0.020, segments=12, mat_index=1)
    add_beveled_box(bm, (0.04, -0.055, z_floor_rel + 0.06), (0.11, 0.11, 0.12), bevel=0.004, mat_index=4)

    bp_loc_b = t2b(BREAKER_PANEL["x"], BREAKER_PANEL["y"], BREAKER_PANEL["z"])
    ob_cab = finalize_mesh("Hero_BreakerCabinet", bm, mat_list, collection=coll, location=bp_loc_b)

    # -----------------------------------------------------------------------
    # Separate Child Node: BreakerLever (Pivoted at Rotary Shaft Axis!)
    # Local origin (0,0,0) = shaft pivot; rotating around local X pulls lever DOWN!
    # -----------------------------------------------------------------------
    bm_lev = bmesh.new()
    # Shaft hub collar
    add_cylinder(bm_lev, (0.0, 0.0, 0.0), (0.032, 0.0, 0.0), 0.015, segments=12, mat_index=1)
    # Angled steel disconnect arm pointing UP-FORWARD in OFF/Tripped state (+Z, -Y)
    add_beveled_box(bm_lev, (0.030, -0.045, 0.075), (0.014, 0.026, 0.175), bevel=0.003, mat_index=1)
    # Safety-red insulated cylindrical grab handle bar extending outward (+X)
    add_cylinder(bm_lev, (0.022, -0.062, 0.155), (0.088, -0.062, 0.155), 0.014, radius2=0.015, segments=14, mat_index=3)
    uv_world_box(bm_lev, scale=0.5)

    ob_lev = finalize_mesh(
        "BreakerLever",
        bm_lev,
        mat_list,
        collection=coll,
        location=(bw * 0.5 + 0.030, -bd * 0.55, 0.04),
    )
    ob_lev.parent = ob_cab
    return [ob_cab, ob_lev]


# ---------------------------------------------------------------------------
# 5. Grounded Cast-Iron Radiators, Static Furniture & Storytelling Clutter
# ---------------------------------------------------------------------------

def build_static_furniture_and_clutter(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Build grounded radiators, desks, counters, steel racks, archive boxes, lockers & cables.

    Every piece strictly matches src/solo-layout.js FURNITURE collision footprints.
    """
    mat_list = [
        mats["rusted_pipe"],   # 0
        mats["brass"],         # 1
        mats["valve_red"],     # 2
        mats["cabinet_steel"], # 3
        mats["rack_steel"],    # 4
        mats["desk_wood"],     # 5
        mats["brushed_steel"], # 6
        mats["cardboard"],     # 7
        mats["cable_rubber"],  # 8
        mats["door_frame"],    # 9
    ]

    # --- A. Cast-Iron Steam Radiators + Vertical Supply/Return Risers ---
    bm_rad = bmesh.new()

    def add_radiator(cx: float, fy: float, cz: float, n_fins: int) -> None:
        span = n_fins * 0.078
        for lvl in (0.24, 0.74):
            tcyl(bm_rad, (cx - span * 0.5 - 0.06, fy + lvl, cz), (cx + span * 0.5 + 0.07, fy + lvl, cz), 0.034, segments=10, mat_index=0)
        for i in range(n_fins):
            px = cx + (i - (n_fins - 1) * 0.5) * 0.078
            tbox(bm_rad, px, fy + 0.49, cz, 0.044, 0.54, 0.095, bevel=0.008, mat_index=0)
            tbox(bm_rad, px, fy + 0.49, cz + 0.042, 0.024, 0.46, 0.046, bevel=0.005, mat_index=0)
        # Feet legs
        for sx in (-span * 0.44, span * 0.44):
            tbox(bm_rad, cx + sx, fy + 0.11, cz, 0.042, 0.22, 0.082, bevel=0.004, mat_index=0)
        # Brass valve + spoked red handwheel on east end
        ex = cx + span * 0.5 + 0.07
        tcyl(bm_rad, (ex, fy + 0.24, cz), (ex, fy + 0.10, cz), 0.022, segments=10, mat_index=1)
        tcyl(bm_rad, (ex, fy + 0.10, cz), (ex + 0.48, fy + 0.10, cz), 0.021, segments=10, mat_index=0)
        tcyl(bm_rad, (ex + 0.48, fy + 0.10, cz), (ex + 0.48, fy + 0.10, cz - 0.14), 0.022, segments=10, mat_index=9)
        wy = fy + 0.82
        tcyl(bm_rad, (ex, fy + 0.74, cz), (ex, wy + 0.01, cz), 0.013, segments=8, mat_index=1)
        w_pts = [(ex + math.cos(a) * 0.052, wy, cz + math.sin(a) * 0.052) for a in np.linspace(0, math.tau, 12, endpoint=False)]
        ttube(bm_rad, w_pts, radius=0.008, segments=8, bend_steps=1, bend_radius=0.0, closed=True, mat_index=2)

    add_radiator(-2.92, 0.0, -1.42, 15)      # 1F Side Room north wall radiator
    add_radiator(-3.55, RISE, -5.84, 11)     # 2F North Upper Landing radiator
    # Vertical floor-to-ceiling steam risers feeding Side Room radiator
    for rx, r in ((-3.68, 0.026), (-3.56, 0.019)):
        tcyl(bm_rad, (rx, 0.0, -1.42), (rx, CEIL_1F_GRID + 0.08, -1.42), r, segments=10, mat_index=0)
        for ch in (0.55, 1.55, 2.32):
            tbox(bm_rad, rx, ch, -1.47, r * 2.8, 0.022, 0.09, mat_index=9)

    uv_world_box(bm_rad, scale=1.0)
    ob_rad = finalize_mesh("Prop_RadiatorsAndRisers", bm_rad, mat_list, collection=coll)

    # --- B. Grounded Institutional Desks, Counter, Steel Lockers & Shelving Racks ---
    bm_furn = bmesh.new()

    def add_desk(cx: float, fy: float, cz: float, w: float, h: float, d: float, drawer_side: float = 1.0) -> None:
        # Laminated timber desktop with beveled metal edge banding
        tbox(bm_furn, cx, fy + h - 0.025, cz, w, 0.050, d, bevel=0.004, mat_index=5)
        # Steel square tubular legs + modesty panel
        for sx in (-1.0, 1.0):
            for sz in (-1.0, 1.0):
                tbox(bm_furn, cx + sx * (w * 0.5 - 0.045), fy + (h - 0.05) * 0.5, cz + sz * (d * 0.5 - 0.045), 0.045, h - 0.05, 0.045, bevel=0.003, mat_index=9)
        # Side steel drawer pedestal with 3 recessed drawer fronts & brushed pulls
        if w >= d:
            px = cx + drawer_side * (w * 0.5 - 0.24)
            tbox(bm_furn, px, fy + (h - 0.08) * 0.52, cz, 0.40, h - 0.14, d - 0.08, bevel=0.004, mat_index=3)
            for k in range(3):
                dy = fy + 0.18 + k * 0.19
                tbox(bm_furn, px, dy, cz - d * 0.5 + 0.032, 0.36, 0.16, 0.018, bevel=0.002, mat_index=3)
                tbox(bm_furn, px, dy + 0.02, cz - d * 0.5 + 0.015, 0.10, 0.014, 0.016, bevel=0.002, mat_index=6)
        else:
            pz = cz + drawer_side * (d * 0.5 - 0.24)
            tbox(bm_furn, cx, fy + (h - 0.08) * 0.52, pz, w - 0.08, h - 0.14, 0.40, bevel=0.004, mat_index=3)
            for k in range(3):
                dy = fy + 0.18 + k * 0.19
                tbox(bm_furn, cx + w * 0.5 - 0.032, dy, pz, 0.018, 0.16, 0.36, bevel=0.002, mat_index=3)
                tbox(bm_furn, cx + w * 0.5 - 0.015, dy + 0.02, pz, 0.016, 0.014, 0.10, bevel=0.002, mat_index=6)

    def add_locker(cx: float, fy: float, cz: float, w: float, h: float, d: float, face_axis: str = "+x") -> None:
        tbox(bm_furn, cx, fy + h * 0.5, cz, w, h, d, bevel=0.006, mat_index=3)
        # Toe plinth base
        tbox(bm_furn, cx, fy + 0.04, cz, w + 0.01, 0.08, d + 0.01, bevel=0.002, mat_index=9)
        # Multi-door recessed seams, handles & louvered vents
        wide_x = face_axis in ("+z", "-z")
        sign = 1.0 if face_axis.startswith("+") else -1.0
        span = w if wide_x else d
        n_doors = max(1, int(round(span / 0.48)))
        for i in range(n_doors):
            off = ((i + 0.5) / n_doors - 0.5) * span
            dw_i = span / n_doors - 0.026
            if wide_x:
                fz = cz + sign * (d * 0.5 + 0.008)
                tbox(bm_furn, cx + off, fy + h * 0.52, fz, dw_i, h - 0.14, 0.018, bevel=0.003, mat_index=3)
                tbox(bm_furn, cx + off + dw_i * 0.32, fy + h * 0.52, fz + sign * 0.016, 0.018, 0.11, 0.020, bevel=0.002, mat_index=6)
                for lv in range(4):
                    tbox(bm_furn, cx + off, fy + h - 0.18 - lv * 0.028, fz + sign * 0.011, dw_i * 0.55, 0.008, 0.008, mat_index=9)
            else:
                fx = cx + sign * (w * 0.5 + 0.008)
                tbox(bm_furn, fx, fy + h * 0.52, cz + off, 0.018, h - 0.14, dw_i, bevel=0.003, mat_index=3)
                tbox(bm_furn, fx + sign * 0.016, fy + h * 0.52, cz + off + dw_i * 0.32, 0.020, 0.11, 0.018, bevel=0.002, mat_index=6)
                for lv in range(4):
                    tbox(bm_furn, fx + sign * 0.011, fy + h - 0.18 - lv * 0.028, cz + off, 0.008, 0.008, dw_i * 0.55, mat_index=9)

    def add_shelving_rack(cx: float, fy: float, cz: float, w: float, h: float, d: float, seed: int) -> None:
        rng = np.random.default_rng(seed)
        # 4 Slotted-angle vertical steel posts
        for sx in (-1.0, 1.0):
            for sz in (-1.0, 1.0):
                tbox(bm_furn, cx + sx * (w * 0.5 - 0.02), fy + h * 0.5, cz + sz * (d * 0.5 - 0.02), 0.036, h, 0.036, bevel=0.002, mat_index=4)
        # 5 Steel shelf decks + grounded damp cardboard archive boxes & binder rows
        shelf_ys = (0.14, 0.56, 1.00, 1.44, 1.86)
        for sy in shelf_ys:
            tbox(bm_furn, cx, fy + sy, cz, w - 0.02, 0.028, d - 0.02, bevel=0.002, mat_index=4)
        # Stock middle shelves with realistic cardboard archive boxes & metal tins
        for sy in (0.56, 1.00, 1.44):
            bx = cx - w * 0.34
            while bx < cx + w * 0.32:
                bw_b = float(rng.uniform(0.24, 0.36))
                bh_b = float(rng.uniform(0.20, 0.30))
                bd_b = float(rng.uniform(0.30, 0.40))
                if bx + bw_b * 0.5 > cx + w * 0.46:
                    break
                yaw_b = float(rng.uniform(-0.14, 0.14))
                tbox(bm_furn, bx, fy + sy + 0.014 + bh_b * 0.5, cz + float(rng.uniform(-0.03, 0.03)), bw_b, bh_b, bd_b, bevel=0.004, mat_index=7, rot_three_xyz=(0.0, yaw_b, 0.0))
                # Box lid seam strip
                tbox(bm_furn, bx, fy + sy + 0.014 + bh_b - 0.022, cz, bw_b + 0.006, 0.044, bd_b + 0.006, bevel=0.002, mat_index=7, rot_three_xyz=(0.0, yaw_b, 0.0))
                bx += bw_b + float(rng.uniform(0.08, 0.22))

    # 1F Side Room exact FURNITURE bounds
    add_desk(-2.35, 0.0, 0.78, 1.32, 0.78, 0.72, drawer_side=1.0)             # duty-records-desk
    # duty-west-counter (-4.78, -0.45, 0.72 x 0.92 x 1.56)
    tbox(bm_furn, -4.78, 0.90, -0.45, 0.72, 0.045, 1.56, bevel=0.004, mat_index=6)
    tbox(bm_furn, -5.12, 0.98, -0.45, 0.030, 0.12, 1.56, bevel=0.003, mat_index=6)  # Backsplash
    tbox(bm_furn, -4.78, 0.28, -0.45, 0.66, 0.032, 1.48, bevel=0.002, mat_index=4)  # Lower shelf
    for sx in (-0.32, 0.32):
        for sz in (-0.72, 0.72):
            tbox(bm_furn, -4.78 + sx, 0.44, -0.45 + sz, 0.045, 0.88, 0.045, bevel=0.002, mat_index=9)
    add_locker(-4.65, 0.0, -1.20, 0.92, 1.72, 0.56, face_axis="+z")           # duty-north-cabinet
    add_shelving_rack(-3.85, 0.0, 2.50, 1.50, 1.92, 0.48, seed=1103)          # duty-south-rack-west
    add_shelving_rack(-1.65, 0.0, 2.50, 1.45, 1.92, 0.48, seed=1117)          # duty-south-rack-east

    # 1F North Vestibule & Stair Base Lockers
    add_locker(-0.88, 0.0, -5.60, 0.62, 1.82, 0.62, face_axis="+z")           # vestibule-locker
    add_locker(4.98, 0.0, 4.82, 0.68, 1.78, 0.64, face_axis="-z")             # stair-base-locker

    # 2F Upper Landing & Gallery exact FURNITURE bounds
    add_locker(-4.52, RISE, -5.60, 1.15, 1.74, 0.62, face_axis="+z")          # up-linen
    add_locker(-4.74, RISE, -2.00, 0.88, 1.82, 2.08, face_axis="+x")          # up-archive-rack
    add_locker(-4.76, RISE, 1.10, 0.78, 1.72, 1.75, face_axis="+x")           # up-equipment-rack
    add_desk(-4.82, RISE, 4.45, 0.62, 0.83, 1.32, drawer_side=-1.0)           # up-desk (supports Hero_DutyRadio!)

    # Grounded Damp Cardboard Boxes & Coiled Cable near Side Room racks & Breaker Cabinet
    tbox(bm_furn, -4.42, 0.16, 1.88, 0.38, 0.32, 0.34, bevel=0.005, mat_index=7, rot_three_xyz=(0.0, 0.32, 0.0))
    tbox(bm_furn, -4.38, 0.44, 1.90, 0.30, 0.24, 0.28, bevel=0.005, mat_index=7, rot_three_xyz=(0.0, -0.18, 0.0))
    # Coiled rubber extension cable resting near breaker cabinet base (-1.22, 0.02, -1.30)
    for k in range(3):
        r_c = 0.145 + k * 0.016
        c_pts = [(-1.22 + math.cos(a) * r_c, 0.014 + k * 0.012, -1.28 + math.sin(a) * r_c) for a in np.linspace(0, math.tau, 18, endpoint=False)]
        ttube(bm_furn, c_pts, radius=0.009, segments=6, bend_steps=1, bend_radius=0.0, closed=True, mat_index=8)

    # Snaking floor power cables from Breaker Cabinet feeder box to Side Room desk
    for run in (
        [(-1.61, 0.015, -1.45), (-1.52, 0.012, -0.78), (-1.82, 0.012, -0.15), (-2.18, 0.012, 0.56)],
        [(-1.69, 0.014, -1.45), (-2.15, 0.012, -0.95), (-2.75, 0.012, -0.35), (-2.58, 0.012, 0.55)],
    ):
        ttube(bm_furn, run, radius=0.011, segments=8, bend_steps=4, bend_radius=0.12, mat_index=8)

    uv_world_box(bm_furn, scale=1.0)
    ob_furn = finalize_mesh("Prop_StaticFurniture", bm_furn, mat_list, collection=coll)
    return [ob_rad, ob_furn]


# ---------------------------------------------------------------------------
# Entry Point for All Hero Props & Grounded Static Furnishings
# ---------------------------------------------------------------------------

def build_all_hero_props(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []
    objs.extend(build_hero_duty_radio(mats, coll))
    objs.extend(build_hero_crt_monitor(mats, coll))
    objs.extend(build_hero_noticeboard(mats, coll))
    objs.extend(build_hero_breaker_cabinet(mats, coll))
    objs.extend(build_static_furniture_and_clutter(mats, coll))
    return objs
