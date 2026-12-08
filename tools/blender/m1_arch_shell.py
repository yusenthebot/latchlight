"""M1 Track 1 Static Architectural Shell Builder (Millimeter-Exact to src/solo-layout.js).

Coordinate Convention (Three.js Y-up -> Blender Z-up for glTF export_yup=True):
  t2b(tx, ty, tz) = (tx, -tz, ty)
  tbox(bm, tx, ty, tz, w, h, d) -> Blender box at (tx, -tz, ty) of size (w, d, h).

Builds:
  1. Non-repeating institutional walls partitioned around every doorway & window aperture.
  2. Multi-layered suspended acoustic T-bar ceilings with missing/tilted tiles exposing
     poured-concrete plenum slabs, galvanized HVAC ducting, twin utility pipes, EMT conduits,
     octagonal junction boxes, sagging cloth-wrapped cables, plus coffered stairwell concrete beams.
  3. Floors (linoleum corridor, ceramic side room, concrete vestibule/stairwell, 2F planks)
     + flat-topped low-roughness WetPuddle_* meshes ready for Track 2 SSRNode reflections.
  4. 18-step monolithic concrete staircase (STAIRS) with grooved anti-slip metal tread nosings
     and dual continuous brushed-steel tubular handrails cleanly clear of the recessed east sill.
  5. Deep-recessed window reveals, mullions, Venetian slats, and named WindowGlass_* panes.
  6. Heavy beveled steel door frames (FireDoorFrame_Main, DoorFrame_SideRoom, LockedUpperDoor)
     + scuffed baseboards, 85cm cart-scrape bumper rails, dado chair rails, conduit drops & switches.
  7. Integrated fluorescent troffer housings and cast-iron caged bulkhead lamps.

Dynamic moving objects (FireDoorLeaf at DOOR, UtilityCart, kickable floor clutter) are
intentionally EXCLUDED so world-physics.js mounts them cleanly at runtime.
"""

from __future__ import annotations

import math
from typing import Dict, List, Sequence, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from pbr_wear import add_beveled_box, add_bent_tube, add_cylinder, finalize_mesh

# ---------------------------------------------------------------------------
# Exact Layout Constants from src/solo-layout.js
# ---------------------------------------------------------------------------
RISE = 2.94
CLEAR_HEIGHT = 2.75
WALL_T = 0.14
CEIL_1F_GRID = 2.62
CEIL_1F_SLAB = 2.77
CEIL_2F_GRID = RISE + 2.62
CEIL_2F_SLAB = RISE + 2.78

STAIRS = {"minX": 3.15, "maxX": 5.40, "near": 3.0, "far": -3.0, "rise": RISE, "steps": 18}
DOOR = {"x": 1.37, "y": 0.0, "z": -1.60, "w": 1.24, "h": 2.18, "d": 0.12}
SIDE_ROOM_DOOR = {"x": -0.10, "y": 0.0, "z": 0.48, "w": 1.24, "h": 2.18, "d": 0.12}
SIDE_ROOM_WINDOW = {"x": -0.10, "y": 1.65, "z": -0.70, "w": 0.14, "h": 1.00, "d": 0.70, "sill": 1.15, "head": 2.15}
LOCKED_UPPER_DOOR = {"x": -2.05, "y": RISE, "z": -2.15, "w": 1.24, "h": 2.18, "d": 0.12}
BREAKER_PANEL = {"x": -1.65, "y": 1.46, "z": -1.52}
RADIO = {"x": -4.65, "y": RISE, "z": 4.90}

EXT_WINDOWS = [
    {"name": "WindowGlass_SideRoomExt", "x": -5.20, "z": 0.25, "width": 2.35, "bottom": 0.92, "top": 2.28, "recessed": False},
    {"name": "WindowGlass_UpperGalleryExt", "x": -5.20, "z": -0.35, "width": 2.20, "bottom": RISE + 0.92, "top": RISE + 2.28, "recessed": False},
    {"name": "WindowGlass_StairwellExt", "x": 5.50, "z": -0.85, "width": 2.45, "bottom": 3.54, "top": 4.75, "recessed": True},
]

SLICE_FIXTURES = [
    {"id": "CorridorSouth", "kind": "troffer", "x": 0.94, "y": CEIL_1F_GRID, "z": 2.85, "ground": 0.0, "ry": math.pi / 2},
    {"id": "CorridorNorth", "kind": "troffer", "x": 0.94, "y": CEIL_1F_GRID, "z": -0.25, "ground": 0.0, "ry": math.pi / 2},
    {"id": "SideRoom", "kind": "troffer", "x": -2.45, "y": CEIL_1F_GRID, "z": 0.45, "ground": 0.0, "ry": 0.0},
    {"id": "Vestibule", "kind": "troffer", "x": 0.95, "y": CEIL_1F_GRID, "z": -3.65, "ground": 0.0, "ry": math.pi / 2},
    {"id": "UpperGallery", "kind": "troffer", "x": -3.55, "y": CEIL_2F_GRID, "z": 3.95, "ground": RISE, "ry": 0.0},
    {"id": "FireDoor", "kind": "bulkhead", "x": 0.56, "y": 2.02, "z": -1.52, "ground": 0.0, "ry": 0.0},
    {"id": "StairMid", "kind": "bulkhead", "x": 5.42, "y": 2.25, "z": 1.15, "ground": 0.0, "ry": -math.pi / 2},
    {"id": "StairTop", "kind": "bulkhead", "x": 5.42, "y": RISE + 1.95, "z": -3.95, "ground": RISE, "ry": -math.pi / 2},
]


# ---------------------------------------------------------------------------
# Three.js -> Blender Coordinate Helpers
# ---------------------------------------------------------------------------

def t2b(tx: float, ty: float, tz: float) -> Tuple[float, float, float]:
    """Convert Three.js (x, y_up, z_south) to Blender (x, y_north, z_up)."""
    return (float(tx), float(-tz), float(ty))


def tbox(
    bm: bmesh.types.BMesh,
    tx: float,
    ty: float,
    tz: float,
    w: float,
    h: float,
    d: float,
    bevel: float = 0.0,
    segments: int = 1,
    mat_index: int = 0,
    rot_three_xyz: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> List[bmesh.types.BMFace]:
    """Create a box defined in Three.js center & (w=X, h=Y_up, d=Z_south) dims inside Blender BMesh."""
    center = t2b(tx, ty, tz)
    size = (float(w), float(d), float(h))
    if rot_three_xyz == (0.0, 0.0, 0.0):
        return add_beveled_box(bm, center, size, bevel=bevel, segments=segments, mat_index=mat_index)
    # Build centered, rotate in Three.js space then convert to Blender
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        f.material_index = mat_index
    for v in verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    if bevel > 0.0:
        edges = list({e for f in faces if f.is_valid for e in f.edges})
        b_res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segments, affect="EDGES", clamp_overlap=True)
        faces = [f for f in (set(faces) | set(b_res.get("faces", []))) if f.is_valid]
        verts = list({v for f in faces for v in f.verts if v.is_valid})
        for f in faces:
            f.material_index = mat_index
    # Three.js Euler (rx, ry, rz) -> Blender rotation: rx_b=rx, ry_b=-rz, rz_b=ry
    rx_t, ry_t, rz_t = rot_three_xyz
    rot_m = Euler((rx_t, -rz_t, ry_t), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ rot_m, verts=verts)
    return faces


def tcyl(
    bm: bmesh.types.BMesh,
    p0_t: Sequence[float],
    p1_t: Sequence[float],
    radius: float,
    radius2: float | None = None,
    segments: int = 12,
    mat_index: int = 0,
) -> List[bmesh.types.BMFace]:
    return add_cylinder(
        bm,
        t2b(p0_t[0], p0_t[1], p0_t[2]),
        t2b(p1_t[0], p1_t[1], p1_t[2]),
        radius=radius,
        radius2=radius2,
        segments=segments,
        mat_index=mat_index,
    )


def ttube(
    bm: bmesh.types.BMesh,
    pts_t: Sequence[Sequence[float]],
    radius: float,
    segments: int = 12,
    bend_steps: int = 4,
    bend_radius: float = 0.04,
    closed: bool = False,
    mat_index: int = 0,
) -> List[bmesh.types.BMFace]:
    pts_b = [t2b(p[0], p[1], p[2]) for p in pts_t]
    return add_bent_tube(
        bm,
        pts_b,
        radius=radius,
        segments=segments,
        bend_steps=bend_steps,
        bend_radius=bend_radius,
        closed=closed,
        mat_index=mat_index,
    )


def uv_world_wall(
    bm: bmesh.types.BMesh,
    faces: Sequence[bmesh.types.BMFace],
    span_u: float = 16.0,
    floor_base_z: float = 0.0,
    wall_height: float = RISE,
    u_offset: float = 0.0,
) -> None:
    """Project the full wall run into one atlas while preserving each room's offset."""
    uv_layer = bm.loops.layers.uv.verify()
    for f in faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u = (co.x / span_u) + u_offset
                v = (co.y / span_u) + 0.1
            elif ay >= ax:
                # Wall running along X (normal +-Y in Blender)
                u = ((co.x + 5.20) / span_u) + u_offset
                v = (co.z - floor_base_z) / wall_height
            else:
                # Wall running along Y (normal +-X in Blender)
                u = ((co.y + 5.30) / span_u) + u_offset
                v = (co.z - floor_base_z) / wall_height
            loop[uv_layer].uv = (u, max(0.0, min(1.0, v)) if az < max(ax, ay) else v)


def uv_world_box(bm: bmesh.types.BMesh, faces: Sequence[bmesh.types.BMFace] | None = None, scale: float = 1.0) -> None:
    """Tri-planar world-space UV projection in meters."""
    uv_layer = bm.loops.layers.uv.verify()
    target = faces if faces is not None else bm.faces
    for f in target:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x / scale, co.y / scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y / scale, co.z / scale)
            else:
                loop[uv_layer].uv = (co.x / scale, co.z / scale)


# ---------------------------------------------------------------------------
# 1. Architectural Walls & Window / Door Apertures
# ---------------------------------------------------------------------------

def _build_walls(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Construct every exterior and interior wall segment with non-repeating world-space UVs."""
    mat_list = [
        mats["wall_corridor"],   # 0
        mats["wall_sideroom"],   # 1
        mats["wall_stair"],      # 2
        mats["wall_upper"],      # 3
        mats["window_frame"],    # 4
        mats["window_sill"],     # 5
        mats["door_frame"],      # 6
        mats["door_steel"],      # 7
        mats["brushed_steel"],   # 8
        mats["trim_dado"],       # 9
    ]

    bm_walls = bmesh.new()
    bm_frames = bmesh.new()
    glass_objects: List[bpy.types.Object] = []

    def add_hwall(x0: float, x1: float, z: float, y0: float, y1: float, mi: int, u_off: float = 0.0, floor_base: float = 0.0) -> None:
        if x1 - x0 < 0.01 or y1 - y0 < 0.01:
            return
        faces = tbox(bm_walls, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z, x1 - x0, y1 - y0, WALL_T, mat_index=mi)
        uv_world_wall(bm_walls, faces, floor_base_z=floor_base, wall_height=RISE, u_offset=u_off * 0.34)

    def add_vwall(x: float, z0: float, z1: float, y0: float, y1: float, mi: int, u_off: float = 0.0, floor_base: float = 0.0) -> None:
        if z1 - z0 < 0.01 or y1 - y0 < 0.01:
            return
        faces = tbox(bm_walls, x, (y0 + y1) * 0.5, (z0 + z1) * 0.5, WALL_T, y1 - y0, z1 - z0, mat_index=mi)
        uv_world_wall(bm_walls, faces, floor_base_z=floor_base, wall_height=RISE, u_offset=u_off * 0.34)

    # --- Outer South Facade (z = 5.30) ---
    add_hwall(-5.27, 2.06, 5.30, 0.0, RISE, mi=0, u_off=0.17, floor_base=0.0)
    add_hwall(2.06, 5.57, 5.30, 0.0, RISE, mi=2, u_off=0.31, floor_base=0.0)
    add_hwall(-5.27, 3.15, 5.30, RISE, RISE * 2, mi=3, u_off=0.05, floor_base=RISE)
    add_hwall(3.15, 5.57, 5.30, RISE, RISE * 2, mi=2, u_off=0.47, floor_base=RISE)

    # --- Outer North Facade (z = -6.05) ---
    add_hwall(-5.27, 3.15, -6.05, 0.0, RISE, mi=0, u_off=0.41, floor_base=0.0)
    add_hwall(3.15, 5.57, -6.05, 0.0, RISE, mi=2, u_off=0.19, floor_base=0.0)
    add_hwall(-5.27, -2.05, -6.05, RISE, RISE * 2, mi=3, u_off=0.28, floor_base=RISE)
    add_hwall(-2.05, 5.57, -6.05, RISE, RISE * 2, mi=2, u_off=0.58, floor_base=RISE)

    # --- Outer West Facade (x = -5.20) with 1F Side Room & 2F Gallery Window Apertures ---
    w1 = EXT_WINDOWS[0]  # z=0.25, w=2.35 -> [-0.925, 1.425], y in [0.92, 2.28]
    w1_z0, w1_z1 = w1["z"] - w1["width"] * 0.5, w1["z"] + w1["width"] * 0.5
    add_vwall(-5.20, -6.05, w1_z0, 0.0, RISE, mi=1, u_off=0.08, floor_base=0.0)
    add_vwall(-5.20, w1_z1, 5.30, 0.0, RISE, mi=1, u_off=0.08, floor_base=0.0)
    add_vwall(-5.20, w1_z0, w1_z1, 0.0, w1["bottom"], mi=1, u_off=0.08, floor_base=0.0)
    add_vwall(-5.20, w1_z0, w1_z1, w1["top"], RISE, mi=1, u_off=0.08, floor_base=0.0)

    w2 = EXT_WINDOWS[1]  # z=-0.35, w=2.20 -> [-1.45, 0.75], y in [3.86, 5.22]
    w2_z0, w2_z1 = w2["z"] - w2["width"] * 0.5, w2["z"] + w2["width"] * 0.5
    add_vwall(-5.20, -6.05, w2_z0, RISE, RISE * 2, mi=3, u_off=0.23, floor_base=RISE)
    add_vwall(-5.20, w2_z1, 5.30, RISE, RISE * 2, mi=3, u_off=0.23, floor_base=RISE)
    add_vwall(-5.20, w2_z0, w2_z1, RISE, w2["bottom"], mi=3, u_off=0.23, floor_base=RISE)
    add_vwall(-5.20, w2_z0, w2_z1, w2["top"], RISE * 2, mi=3, u_off=0.23, floor_base=RISE)

    # --- Outer East Facade (x = 5.50) with Double-Height Stairwell Window Aperture ---
    w3 = EXT_WINDOWS[2]  # z=-0.85, w=2.45 -> [-2.075, 0.375], y in [3.54, 4.75]
    w3_z0, w3_z1 = w3["z"] - w3["width"] * 0.5, w3["z"] + w3["width"] * 0.5
    add_vwall(5.50, -6.05, w3_z0, 0.0, RISE * 2, mi=2, u_off=0.12, floor_base=0.0)
    add_vwall(5.50, w3_z1, 5.30, 0.0, RISE * 2, mi=2, u_off=0.12, floor_base=0.0)
    add_vwall(5.50, w3_z0, w3_z1, 0.0, w3["bottom"], mi=2, u_off=0.12, floor_base=0.0)
    add_vwall(5.50, w3_z0, w3_z1, w3["top"], RISE * 2, mi=2, u_off=0.12, floor_base=0.0)

    # --- 1F Corridor West Partition (x = -0.10) ---
    # corridor-west-south, side-room-lintel, corridor-west-mid, side-window-sill/head, corridor-west-north
    add_vwall(-0.10, 1.10, 5.30, 0.0, RISE, mi=0, u_off=0.02, floor_base=0.0)
    add_vwall(-0.10, -0.14, 1.10, SIDE_ROOM_DOOR["h"], RISE, mi=0, u_off=0.02, floor_base=0.0)
    add_vwall(-0.10, -0.35, -0.14, 0.0, RISE, mi=0, u_off=0.02, floor_base=0.0)
    add_vwall(-0.10, -1.05, -0.35, 0.0, SIDE_ROOM_WINDOW["sill"], mi=0, u_off=0.02, floor_base=0.0)
    add_vwall(-0.10, -1.05, -0.35, SIDE_ROOM_WINDOW["head"], RISE, mi=0, u_off=0.02, floor_base=0.0)
    add_vwall(-0.10, -1.60, -1.05, 0.0, RISE, mi=0, u_off=0.02, floor_base=0.0)

    # --- 1F Side Room South Partition (z = 2.85) ---
    add_hwall(-5.20, -0.10, 2.85, 0.0, RISE, mi=1, u_off=0.33, floor_base=0.0)

    # --- 1F Fire Partition (z = -1.60) ---
    add_hwall(-5.20, -0.10, -1.60, 0.0, RISE, mi=1, u_off=0.19, floor_base=0.0)
    add_hwall(-0.10, 0.75, -1.60, 0.0, RISE, mi=0, u_off=0.51, floor_base=0.0)
    add_hwall(0.75, 1.99, -1.60, DOOR["h"], RISE, mi=0, u_off=0.51, floor_base=0.0)

    # --- 1F East Corridor Return Wall (x = 1.99) ---
    # Unique offset (0.61) so East & West corridor walls NEVER mirror/repeat cracks!
    add_vwall(1.99, -1.60, 5.30, 0.0, RISE, mi=0, u_off=0.61, floor_base=0.0)

    # --- 1F North Vestibule West Seal (x = -1.25) ---
    add_vwall(-1.25, -6.05, -1.60, 0.0, RISE, mi=0, u_off=0.29, floor_base=0.0)

    # --- Stairwell Spine & Seals (x = 3.15) ---
    add_vwall(3.15, -3.00, 3.00, 0.0, RISE, mi=2, u_off=0.39, floor_base=0.0)
    add_vwall(3.15, -6.05, -3.00, 0.0, RISE, mi=2, u_off=0.39, floor_base=0.0)
    # 2F Concrete Parapet / Landing Guard Walls with beveled coping caps
    add_vwall(3.15, -3.00, 3.00, RISE, RISE + 1.05, mi=2, u_off=0.15, floor_base=RISE)
    add_hwall(3.15, 5.50, 3.00, RISE, RISE + 1.05, mi=2, u_off=0.25, floor_base=RISE)
    tbox(bm_frames, 3.15, RISE + 1.065, 0.0, 0.20, 0.045, 6.08, bevel=0.006, mat_index=5)
    tbox(bm_frames, 4.325, RISE + 1.065, 3.00, 2.38, 0.045, 0.20, bevel=0.006, mat_index=5)

    # --- 2F Upper Landing & Overhead Maintenance Gallery ---
    add_hwall(-2.05, 0.70, -3.30, RISE, RISE * 2, mi=3, u_off=0.14, floor_base=RISE)
    add_hwall(2.12, 3.15, -3.30, RISE, RISE * 2, mi=3, u_off=0.44, floor_base=RISE)
    add_vwall(-2.05, -3.30, 5.30, RISE, RISE * 2, mi=3, u_off=0.53, floor_base=RISE)
    add_hwall(-5.20, -3.55, 2.95, RISE, RISE * 2, mi=3, u_off=0.72, floor_base=RISE)

    # -----------------------------------------------------------------------
    # Exterior Window Reveals, Deep Chamfered Frames, Mullions, Sills & Glass
    # -----------------------------------------------------------------------
    for win in EXT_WINDOWS:
        wx, wz, ww = win["x"], win["z"], win["width"]
        yb, yt = win["bottom"], win["top"]
        wh = yt - yb
        ym = (yb + yt) * 0.5
        inward = 1.0 if wx < 0 else -1.0

        # Deep outer masonry reveal box (adds real architectural depth & catches moonlight!)
        reveal_d = 0.26
        outer_x = wx - inward * (reveal_d * 0.5)
        tbox(bm_frames, outer_x, yb - 0.03, wz, reveal_d, 0.06, ww + 0.14, bevel=0.006, mat_index=5)
        tbox(bm_frames, outer_x, yt + 0.03, wz, reveal_d, 0.06, ww + 0.14, bevel=0.006, mat_index=5)
        for sign in (-1.0, 1.0):
            tbox(bm_frames, outer_x, ym, wz + sign * (ww * 0.5 + 0.035), reveal_d, wh + 0.12, 0.07, bevel=0.005, mat_index=4)

        # Interior stone/ceramic window sill: recessed on east stairwell window to prevent handrail clipping!
        if win["recessed"]:
            sill_x = wx + inward * 0.01  # Strictly inside wall thickness, never protrudes past x=5.43!
            sill_w = 0.12
        else:
            sill_x = wx + inward * 0.06
            sill_w = 0.24
        tbox(bm_frames, sill_x, yb - 0.022, wz, sill_w, 0.055, ww + 0.14, bevel=0.006, mat_index=5)

        # Heavy welded steel perimeter frame + vertical & horizontal mullions (2x2 industrial sash)
        fx = wx + inward * 0.015
        for sign in (-1.0, 1.0):
            tbox(bm_frames, fx, ym, wz + sign * (ww * 0.5 - 0.025), 0.11, wh, 0.05, bevel=0.004, mat_index=4)
        for fy in (yb + 0.025, ym, yt - 0.025):
            tbox(bm_frames, fx, fy, wz, 0.10, 0.048, ww, bevel=0.004, mat_index=4)
        tbox(bm_frames, fx, ym, wz, 0.10, wh, 0.045, bevel=0.004, mat_index=4)
        # Secondary thin glazing bars
        for sign in (-0.25, 0.25):
            tbox(bm_frames, fx, ym, wz + sign * ww, 0.045, wh - 0.05, 0.022, bevel=0.002, mat_index=4)

        # Bent institutional Venetian blind slats on west windows (creates iconic moonlight blinds shadow!)
        if wx < 0:
            slat_x = wx + inward * 0.115
            tbox(bm_frames, slat_x, yt - 0.045, wz, 0.05, 0.045, ww - 0.06, bevel=0.003, mat_index=6)
            for i in range(6):
                sy = yt - 0.13 - i * (wh * 0.095)
                tilt = 0.52 if i == 3 else 0.34
                tbox(
                    bm_frames,
                    slat_x,
                    sy,
                    wz - ww * 0.18 if i >= 4 else wz,
                    0.042,
                    0.006,
                    ww * (0.58 if i >= 4 else 0.92),
                    bevel=0.001,
                    mat_index=7,
                    rot_three_xyz=(0.02 if i == 3 else 0.0, 0.0, tilt),
                )

        # Separate Named WindowGlass_* Mesh (for Track 2 animated rain-streaked glass!)
        bm_g = bmesh.new()
        tbox(bm_g, wx, ym, wz, 0.008, wh - 0.06, ww - 0.06, mat_index=0)
        uv_layer = bm_g.loops.layers.uv.verify()
        for f in bm_g.faces:
            for l in f.loops:
                u = (l.vert.co.y - (-wz - ww * 0.5)) / max(ww, 0.1)
                v = (l.vert.co.z - yb) / max(wh, 0.1)
                l[uv_layer].uv = (u, v)
        ob_g = finalize_mesh(win["name"], bm_g, [mats["window_glass"]], collection=coll)
        glass_objects.append(ob_g)

    # -----------------------------------------------------------------------
    # Interior Corridor-to-Side-Room Observation Window (SIDE_ROOM_WINDOW)
    # -----------------------------------------------------------------------
    sw = SIDE_ROOM_WINDOW
    tbox(bm_frames, sw["x"], sw["sill"] + 0.022, sw["z"], 0.21, 0.048, sw["d"] + 0.08, bevel=0.005, mat_index=4)
    tbox(bm_frames, sw["x"], sw["head"] - 0.022, sw["z"], 0.21, 0.048, sw["d"] + 0.08, bevel=0.005, mat_index=4)
    for dz in (-sw["d"] * 0.5, 0.0, sw["d"] * 0.5):
        tbox(bm_frames, sw["x"], sw["y"], sw["z"] + dz, 0.19, sw["h"], 0.042, bevel=0.004, mat_index=4)
    bm_obs = bmesh.new()
    tbox(bm_obs, sw["x"], sw["y"], sw["z"], 0.008, sw["h"] - 0.07, sw["d"] - 0.06, mat_index=0)
    uv_world_box(bm_obs, scale=1.0)
    glass_objects.append(finalize_mesh("WindowGlass_SideRoomObs", bm_obs, [mats["window_glass"]], collection=coll))

    # -----------------------------------------------------------------------
    # Heavy Welded Steel Door Frames + Thresholds (FireDoorLeaf excluded!)
    # -----------------------------------------------------------------------
    # 1. Main Fire Door Frame at DOOR (x=1.37, z=-1.60, w=1.24, h=2.18, hinge at x=1.99)
    dx, dz, dw, dh = DOOR["x"], DOOR["z"], DOOR["w"], DOOR["h"]
    # Jambs flush to opening [0.75, 1.99]
    tbox(bm_frames, dx - dw * 0.5 + 0.024, dh * 0.5, dz, 0.052, dh, 0.20, bevel=0.005, mat_index=6)
    tbox(bm_frames, dx + dw * 0.5 - 0.024, dh * 0.5, dz, 0.052, dh, 0.20, bevel=0.005, mat_index=6)
    # Header + rabbet stop
    tbox(bm_frames, dx, dh - 0.026, dz, dw, 0.056, 0.20, bevel=0.005, mat_index=6)
    # Brushed stainless threshold sill plate
    tbox(bm_frames, dx, 0.006, dz, dw - 0.04, 0.012, 0.21, bevel=0.003, mat_index=8)
    # 3 Heavy steel hinge barrels on east jamb (x = 1.99, z = -1.60)
    for hy in (0.34, 1.09, 1.84):
        tcyl(bm_frames, (dx + dw * 0.5 - 0.025, hy - 0.055, dz + 0.06), (dx + dw * 0.5 - 0.025, hy + 0.055, dz + 0.06), 0.014, segments=10, mat_index=8)

    # 2. Side Room Door Frame at SIDE_ROOM_DOOR (x=-0.10, z=0.48, w=1.24, h=2.18)
    sx, sz, sw_d, sh = SIDE_ROOM_DOOR["x"], SIDE_ROOM_DOOR["z"], SIDE_ROOM_DOOR["w"], SIDE_ROOM_DOOR["h"]
    tbox(bm_frames, sx, sh * 0.5, sz - sw_d * 0.5 + 0.024, 0.20, sh, 0.052, bevel=0.005, mat_index=6)
    tbox(bm_frames, sx, sh * 0.5, sz + sw_d * 0.5 - 0.024, 0.20, sh, 0.052, bevel=0.005, mat_index=6)
    tbox(bm_frames, sx, sh - 0.026, sz, 0.20, 0.056, sw_d, bevel=0.005, mat_index=6)
    tbox(bm_frames, sx, 0.006, sz, 0.21, 0.012, sw_d - 0.04, bevel=0.003, mat_index=8)

    # 3. Locked Upper Steel Fire Door at LOCKED_UPPER_DOOR (x=-2.05, y=RISE, z=-2.15)
    lx, ly, lz, lw, lh = LOCKED_UPPER_DOOR["x"], LOCKED_UPPER_DOOR["y"], LOCKED_UPPER_DOOR["z"], LOCKED_UPPER_DOOR["w"], LOCKED_UPPER_DOOR["h"]
    # Proud on west face of upper-gallery-east (-2.05) facing into upper gallery (-X)
    fx_l = lx - 0.08
    tbox(bm_frames, fx_l, ly + lh * 0.5, lz - lw * 0.5, 0.08, lh, 0.06, bevel=0.004, mat_index=6)
    tbox(bm_frames, fx_l, ly + lh * 0.5, lz + lw * 0.5, 0.08, lh, 0.06, bevel=0.004, mat_index=6)
    tbox(bm_frames, fx_l, ly + lh, lz, 0.08, 0.06, lw + 0.06, bevel=0.004, mat_index=6)
    # Closed heavy riveted steel leaf + crash bar
    tbox(bm_frames, fx_l - 0.01, ly + lh * 0.5, lz, 0.045, lh - 0.04, lw - 0.06, bevel=0.004, mat_index=7)
    tbox(bm_frames, fx_l - 0.055, ly + 0.96, lz, 0.05, 0.06, lw - 0.22, bevel=0.006, mat_index=8)

    uv_world_box(bm_frames, scale=1.4)

    ob_walls = finalize_mesh("Arch_Walls", bm_walls, mat_list, collection=coll)
    ob_frames = finalize_mesh("Arch_DoorWindowFrames", bm_frames, mat_list, collection=coll)
    return [ob_walls, ob_frames, *glass_objects]


# ---------------------------------------------------------------------------
# 2. Floors, Wet Puddles (SSRNode-Ready) & 18-Step Concrete Staircase
# ---------------------------------------------------------------------------

def _build_floors_puddles_stairs(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    mat_floor_list = [
        mats["floor_corridor"],     # 0
        mats["floor_sideroom"],     # 1
        mats["floor_concrete"],     # 2
        mats["floor_upper_plank"],  # 3
        mats["brushed_steel"],      # 4
        mats["rusted_pipe"],        # 5
        mats["trim_baseboard"],     # 6
        mats["stair_nosing"],       # 7
    ]

    bm_floors = bmesh.new()
    # 1F Main Corridor (x in [-0.10, 1.99], z in [-1.60, 5.30])
    f1 = tbox(bm_floors, 0.945, -0.05, 1.85, 2.15, 0.10, 6.96, mat_index=0)
    uv_world_box(bm_floors, f1, scale=1.55)
    # 1F Side Room (x in [-5.20, -0.10], z in [-1.60, 2.85])
    f2 = tbox(bm_floors, -2.65, -0.05, 0.625, 5.16, 0.10, 4.50, mat_index=1)
    uv_world_box(bm_floors, f2, scale=1.40)
    # 1F North Fire Vestibule (x in [-1.25, 3.15], z in [-6.05, -1.60])
    f3 = tbox(bm_floors, 0.95, -0.05, -3.825, 4.46, 0.10, 4.50, mat_index=2)
    uv_world_box(bm_floors, f3, scale=2.20)
    # 1F Stairwell Return & Stair Base (x in [1.99, 5.50], z in [-1.60, 5.30])
    f4 = tbox(bm_floors, 3.745, -0.05, 1.85, 3.55, 0.10, 6.96, mat_index=2)
    uv_world_box(bm_floors, f4, scale=2.20)

    # 2F Upper Gallery Floor (x in [-5.20, -2.05], z in [-6.05, 5.30], top at y = RISE)
    f5 = tbox(bm_floors, -3.625, RISE - 0.085, -0.375, 3.20, 0.17, 11.40, mat_index=3)
    uv_world_box(bm_floors, f5, scale=1.80)
    # 2F Upper Landing North (x in [-2.05, 5.50], z in [-6.05, -3.00], top at y = RISE)
    f6 = tbox(bm_floors, 1.725, RISE - 0.085, -4.525, 7.60, 0.17, 3.10, mat_index=2)
    uv_world_box(bm_floors, f6, scale=2.20)
    # 2F South Slab over Corridor/Side Room (structural upper floor y = RISE - 0.085, sealed off on 2F)
    f7 = tbox(bm_floors, 0.55, RISE - 0.085, 1.15, 5.20, 0.17, 8.35, mat_index=2)
    uv_world_box(bm_floors, f7, scale=2.20)
    # 2F South Stair Overhang Slab (x in [3.15, 5.50], z in [3.00, 5.30])
    f8 = tbox(bm_floors, 4.325, RISE - 0.085, 4.15, 2.40, 0.17, 2.35, mat_index=2)
    uv_world_box(bm_floors, f8, scale=2.20)

    ob_floors = finalize_mesh("Arch_Floors", bm_floors, mat_floor_list, collection=coll)

    # -----------------------------------------------------------------------
    # Clean Flat-Topped Organic Wet Puddle Meshes (WetPuddle_* for SSRNode!)
    # -----------------------------------------------------------------------
    def make_puddle(name: str, cx: float, cz: float, rx: float, rz: float, seed: int, y_h: float = 0.004) -> bpy.types.Object:
        bm_p = bmesh.new()
        rng = np.random.default_rng(seed)
        n_ring = 36
        # Harmonic organic puddle contour
        a1, a2, a3 = rng.uniform(0.08, 0.22, 3)
        p1, p2, p3 = rng.uniform(0.0, math.tau, 3)
        center_v = bm_p.verts.new(Vector(t2b(cx, y_h, cz)))
        ring_v = []
        for i in range(n_ring):
            th = (i / n_ring) * math.tau
            rad = 1.0 + a1 * math.sin(2 * th + p1) + a2 * math.cos(3 * th + p2) + a3 * math.sin(5 * th + p3)
            px = cx + math.cos(th) * rx * rad
            pz = cz + math.sin(th) * rz * rad
            ring_v.append(bm_p.verts.new(Vector(t2b(px, y_h, pz))))
        for i in range(n_ring):
            f_p = bm_p.faces.new((center_v, ring_v[i], ring_v[(i + 1) % n_ring]))
            f_p.smooth = True
        # Map radial puddle UVs cleanly to [0..1]x[0..1] so alpha feathers smoothly to 0 at perimeter!
        uv_p = bm_p.loops.layers.uv.verify()
        for f in bm_p.faces:
            for l in f.loops:
                u = 0.5 + (l.vert.co.x - cx) / max(rx * 2.35, 0.1)
                v = 0.5 + (l.vert.co.y - (-cz)) / max(rz * 2.35, 0.1)
                l[uv_p].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
        return finalize_mesh(name, bm_p, [mats["wet_puddle"]], collection=coll)

    puddle_sr = make_puddle("WetPuddle_SideRoom", -2.35, -0.78, 1.35, 0.72, seed=901)
    puddle_cor = make_puddle("WetPuddle_Corridor", 0.68, 0.88, 0.76, 1.28, seed=907)
    puddle_ves = make_puddle("WetPuddle_Vestibule", 1.15, -3.15, 0.88, 0.62, seed=919)

    # -----------------------------------------------------------------------
    # 18-Step Monolithic Concrete Staircase + Grooved Metal Nosings + Handrails
    # -----------------------------------------------------------------------
    bm_stairs = bmesh.new()
    st = STAIRS
    step_d = (st["near"] - st["far"]) / st["steps"]
    step_h = st["rise"] / st["steps"]
    scx = (st["minX"] + st["maxX"]) * 0.5
    sw = st["maxX"] - st["minX"]

    for i in range(st["steps"]):
        top_y = (i + 1) * step_h
        z_c = st["near"] - (i + 0.5) * step_d
        # Solid stepped concrete flight (underside rises cleanly to form structural carriage)
        bot_y = max(0.0, top_y - 0.55)
        f_step = tbox(bm_stairs, scx, (top_y + bot_y) * 0.5, z_c, sw + 0.04, top_y - bot_y, step_d + 0.006, bevel=0.004, mat_index=2)
        uv_world_box(bm_stairs, f_step, scale=1.8)

        # Rounded metal heel and one broad grip insert resolve consistently at range.
        nz = z_c + step_d * 0.5 - 0.030
        tbox(bm_stairs, scx, top_y + 0.003, nz, sw - 0.02, 0.018, 0.072, bevel=0.006, mat_index=7)
        tbox(bm_stairs, scx, top_y + 0.014, nz - 0.005, sw - 0.08, 0.004, 0.029, bevel=0.001, mat_index=6)

    # Concrete cheek stringers along both stair walls
    # Continuous Dual Brushed-Steel Tubular Handrails (ZERO window-sill clipping!)
    # East wall interior face: x = 5.43 -> rail centerline at x = 5.345 (8.5cm clear of wall, sill recessed behind 5.43)
    # West stair-spine interior face: x = 3.22 -> rail centerline at x = 3.305
    for wall_x, inward in ((5.43, -1.0), (3.22, 1.0)):
        rx = wall_x + inward * 0.085
        z_start, z_end = st["near"] - 0.12, st["far"] + 0.12
        y_start = 0.92 + ((st["near"] - z_start) / (st["near"] - st["far"])) * st["rise"]
        y_end = 0.92 + ((st["near"] - z_end) / (st["near"] - st["far"])) * st["rise"]

        # Continuous bent handrail with smooth curved return into concrete wall at both ends
        pts = [
            (wall_x, y_start, z_start),
            (rx, y_start, z_start),
            (rx, y_end, z_end),
            (wall_x, y_end, z_end),
        ]
        ttube(bm_stairs, pts, radius=0.021, segments=12, bend_steps=4, bend_radius=0.04, mat_index=4)

        # 5 Cast wall-mount standoff brackets with wall rose flanges
        for k in range(5):
            frac = 0.10 + k * 0.20
            bz = z_start + (z_end - z_start) * frac
            by = y_start + (y_end - y_start) * frac
            # Wall flange rose
            tcyl(bm_stairs, (wall_x, by - 0.055, bz), (wall_x + inward * 0.014, by - 0.055, bz), 0.034, segments=12, mat_index=5)
            # L-shaped standoff stem up into rail underside
            ttube(
                bm_stairs,
                [(wall_x + inward * 0.010, by - 0.055, bz), (rx, by - 0.055, bz), (rx, by - 0.018, bz)],
                radius=0.0085,
                segments=8,
                bend_steps=3,
                bend_radius=0.016,
                mat_index=5,
            )

    uv_world_box(bm_stairs, scale=1.5)
    ob_stairs = finalize_mesh("Arch_Staircase", bm_stairs, mat_floor_list, collection=coll)
    return [ob_floors, puddle_sr, puddle_cor, puddle_ves, ob_stairs]


# ---------------------------------------------------------------------------
# 3. Multi-Layered Ceilings (T-Bar Grid, Missing Tiles, Plenum Slab, HVAC, Pipes)
# ---------------------------------------------------------------------------

def _build_ceilings_and_plenum(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    """Construct rich multi-layered ceilings everywhere (ZERO dead-black flat ceilings!)."""
    mat_list = [
        mats["ceiling_tile"],   # 0
        mats["ceiling_tbar"],   # 1
        mats["ceiling_slab"],   # 2
        mats["hvac_duct"],      # 3
        mats["rusted_pipe"],    # 4
        mats["brushed_steel"],  # 5
        mats["cable_rubber"],   # 6
        mats["valve_red"],      # 7
        mats["troffer_body"],   # 8
        mats["troffer_tube"],   # 9
        mats["bulkhead_glass"], # 10
        mats["door_frame"],     # 11
    ]

    bm_ceil = bmesh.new()
    bm_plenum = bmesh.new()
    bm_fix = bmesh.new()

    # 1. Structural Upper Concrete Slabs (exposed in plenum above missing acoustic tiles)
    # 1F plenum slab underside at CEIL_1F_SLAB (2.77m) across corridor, side room, vestibule, return
    f_s1 = tbox(bm_plenum, -1.025, CEIL_1F_SLAB + 0.04, -0.375, 8.40, 0.08, 11.40, mat_index=2)
    uv_world_box(bm_plenum, f_s1, scale=2.4)
    # 2F & Stairwell full roof slab underside at CEIL_2F_SLAB (5.72m)
    f_s2 = tbox(bm_plenum, 0.15, CEIL_2F_SLAB + 0.05, -0.375, 10.75, 0.10, 11.40, mat_index=2)
    uv_world_box(bm_plenum, f_s2, scale=2.6)

    # 2. Suspended Aluminum T-Bar Ceiling Grids + Acoustic Tiles + Intentional Missing/Tilted Bays
    def add_suspended_grid(
        x0: float,
        x1: float,
        z0: float,
        z1: float,
        y_grid: float,
        bay: float,
        missing_cells: Sequence[Tuple[int, int]],
        tilted_cells: Sequence[Tuple[int, int]],
        troffer_world_boxes: Sequence[Tuple[float, float, float, float]],
    ) -> None:
        nx = max(1, int(round((x1 - x0) / bay)))
        nz = max(1, int(round((z1 - z0) / bay)))
        dx = (x1 - x0) / nx
        dz = (z1 - z0) / nz

        # Main T-runners along Z and cross-T bars along X
        for ix in range(nx + 1):
            gx = x0 + ix * dx
            tbox(bm_ceil, gx, y_grid, (z0 + z1) * 0.5, 0.026, 0.032, z1 - z0, mat_index=1)
            tbox(bm_ceil, gx, y_grid - 0.015, (z0 + z1) * 0.5, 0.044, 0.005, z1 - z0, mat_index=1)
        for iz in range(nz + 1):
            gz = z0 + iz * dz
            tbox(bm_ceil, (x0 + x1) * 0.5, y_grid, gz, x1 - x0, 0.028, 0.024, mat_index=1)
            tbox(bm_ceil, (x0 + x1) * 0.5, y_grid - 0.015, gz, x1 - x0, 0.005, 0.042, mat_index=1)

        # Individual mineral-fiber acoustic ceiling tiles
        for ix in range(nx):
            for iz in range(nz):
                cx = x0 + (ix + 0.5) * dx
                cz = z0 + (iz + 0.5) * dz
                # Skip tile if a recessed fluorescent troffer occupies this bay
                if any(abs(cx - tx) < tw * 0.55 and abs(cz - tz) < td * 0.55 for tx, tz, tw, td in troffer_world_boxes):
                    continue
                if (ix, iz) in missing_cells:
                    continue
                if (ix, iz) in tilted_cells:
                    # Askew / partially dislodged tile resting diagonally inside the T-bar frame!
                    f_t = tbox(
                        bm_ceil,
                        cx + 0.04,
                        y_grid + 0.045,
                        cz - 0.03,
                        dx - 0.05,
                        0.018,
                        dz - 0.05,
                        bevel=0.002,
                        mat_index=0,
                        rot_three_xyz=(0.24, 0.11, -0.18),
                    )
                else:
                    # Slight natural tile height jitter (+/- 2mm) so grid catches crisp raking GI light
                    jitter = ((ix * 7 + iz * 13) % 5 - 2) * 0.0012
                    f_t = tbox(bm_ceil, cx, y_grid + 0.002 + jitter, cz, dx - 0.034, 0.016, dz - 0.034, mat_index=0)
                # Give each tile unique flipped/rotated UV in [0..1] so stains never repeat
                uv_layer = bm_ceil.loops.layers.uv.verify()
                rot_k = (ix * 3 + iz * 5) % 4
                for f in f_t:
                    for l in f.loops:
                        lx = (l.vert.co.x - (cx - dx * 0.5)) / max(dx, 0.1)
                        ly = (l.vert.co.y - (-cz - dz * 0.5)) / max(dz, 0.1)
                        if rot_k == 1:
                            lx, ly = 1.0 - ly, lx
                        elif rot_k == 2:
                            lx, ly = 1.0 - lx, 1.0 - ly
                        elif rot_k == 3:
                            lx, ly = ly, 1.0 - lx
                        l[uv_layer].uv = (lx, ly)

    troffer_boxes_1f = [
        (0.94, 2.85, 0.42, 1.26),
        (0.94, -0.25, 0.42, 1.26),
        (-2.45, 0.45, 1.26, 0.42),
        (0.95, -3.65, 0.42, 1.26),
    ]
    troffer_boxes_2f = [(-3.55, 3.95, 1.26, 0.42)]

    # 1F Main Corridor ceiling (missing bay at (1, 5) & tilted bay at (0, 2) expose ducts/pipes!)
    add_suspended_grid(-0.03, 1.92, -1.53, 5.23, CEIL_1F_GRID, 0.65, missing_cells=[(1, 5), (0, 2)], tilted_cells=[(1, 6)], troffer_world_boxes=troffer_boxes_1f)
    # 1F Side Room ceiling (missing bay exposing radiator risers & HVAC branch!)
    add_suspended_grid(-5.13, -0.17, -1.53, 2.78, CEIL_1F_GRID, 0.72, missing_cells=[(3, 1)], tilted_cells=[(2, 1)], troffer_world_boxes=troffer_boxes_1f)
    # 1F North Vestibule ceiling
    add_suspended_grid(-1.18, 3.08, -5.98, -1.67, CEIL_1F_GRID, 0.72, missing_cells=[(2, 3)], tilted_cells=[], troffer_world_boxes=troffer_boxes_1f)
    # 1F Stairwell Return Passage ceiling
    add_suspended_grid(2.06, 3.08, -1.53, 5.23, CEIL_1F_GRID, 0.68, missing_cells=[(0, 4)], tilted_cells=[], troffer_world_boxes=[])
    # 2F Overhead Maintenance Gallery ceiling
    add_suspended_grid(-5.13, -2.12, -5.98, 5.23, CEIL_2F_GRID, 0.74, missing_cells=[(2, 9)], tilted_cells=[(1, 9)], troffer_world_boxes=troffer_boxes_2f)
    # 2F Upper Landing ceiling
    add_suspended_grid(-1.98, 3.08, -5.98, -3.37, CEIL_2F_GRID, 0.74, missing_cells=[], tilted_cells=[], troffer_world_boxes=[])

    # 3. Exposed Plenum Infrastructure (Galvanized HVAC Ducts, Twin Steam Pipes, EMT Conduits, Cables)
    # Main Corridor HVAC Rectangular Duct running N-S above grid (y = 2.70m, visible through missing tiles!)
    tbox(bm_plenum, 1.25, CEIL_1F_GRID + 0.085, 0.45, 0.34, 0.11, 10.6, bevel=0.004, mat_index=3)
    for fz in (-4.2, -2.4, -0.6, 1.2, 3.0, 4.6):
        # Bolted sheet-metal duct flange collars
        tbox(bm_plenum, 1.25, CEIL_1F_GRID + 0.085, fz, 0.38, 0.145, 0.024, bevel=0.002, mat_index=5)
    # Side Room HVAC branch duct crossing E-W above grid
    tbox(bm_plenum, -2.55, CEIL_1F_GRID + 0.085, -0.78, 4.90, 0.11, 0.30, bevel=0.004, mat_index=3)
    for fx in (-4.4, -2.8, -1.2):
        tbox(bm_plenum, fx, CEIL_1F_GRID + 0.085, -0.78, 0.024, 0.145, 0.34, bevel=0.002, mat_index=5)
    # 2F Gallery HVAC trunk
    tbox(bm_plenum, -3.45, CEIL_2F_GRID + 0.09, 0.25, 0.36, 0.12, 9.8, bevel=0.004, mat_index=3)

    # Exposed Overhead Utility Pipe Racks hanging visibly BELOW the corridor west ceiling edge (y = 2.46m)
    # AND inside the plenum above missing tiles (adds rich layered silhouette!)
    for px, pr, mi in ((0.24, 0.034, 4), (0.38, 0.024, 4), (0.49, 0.014, 5)):
        tcyl(bm_plenum, (px, CEIL_1F_GRID - 0.11, -5.6), (px, CEIL_1F_GRID - 0.11, 5.15), pr, segments=12, mat_index=mi)
    # Unistrut trapeze hangers + red shutoff handwheel valve along corridor pipe rack
    for hz in (-4.2, -2.4, -0.6, 1.2, 3.0, 4.5):
        tbox(bm_plenum, 0.36, CEIL_1F_GRID - 0.155, hz, 0.42, 0.024, 0.032, bevel=0.002, mat_index=5)
        for sx in (0.17, 0.55):
            tcyl(bm_plenum, (sx, CEIL_1F_GRID - 0.155, hz), (sx, CEIL_1F_SLAB, hz), 0.006, segments=6, mat_index=5)
    # Cast-iron red handwheel valve on corridor ceiling pipe at z = 1.65
    vx, vy, vz = 0.38, CEIL_1F_GRID - 0.11, 1.65
    tcyl(bm_plenum, (vx, vy, vz), (vx, vy - 0.085, vz), 0.011, segments=8, mat_index=5)
    w_pts = [(vx + math.cos(a) * 0.068, vy - 0.085, vz + math.sin(a) * 0.068) for a in np.linspace(0, math.tau, 14, endpoint=False)]
    ttube(bm_plenum, w_pts, radius=0.009, segments=8, bend_steps=1, bend_radius=0.0, closed=True, mat_index=7)

    # Twin EMT electrical conduits + octagonal junction boxes + sagging black cloth-wrapped cable loops in missing bays!
    for cx_c in (0.72, 0.80):
        tcyl(bm_plenum, (cx_c, CEIL_1F_GRID + 0.065, -4.8), (cx_c, CEIL_1F_GRID + 0.065, 4.9), 0.011, segments=8, mat_index=5)
    for jz in (2.05, -0.35, -3.2):
        tbox(bm_plenum, 0.76, CEIL_1F_GRID + 0.065, jz, 0.11, 0.06, 0.11, bevel=0.006, mat_index=5)
    # Sagging cable loops dipping slightly below missing ceiling bays (iconic bodycam environmental storytelling!)
    for loop_pts in (
        [(0.76, CEIL_1F_GRID + 0.06, 1.55), (0.98, CEIL_1F_GRID - 0.16, 1.95), (1.18, CEIL_1F_GRID + 0.06, 2.35)],
        [(0.52, CEIL_1F_GRID + 0.06, -0.65), (0.35, CEIL_1F_GRID - 0.14, -0.35), (0.72, CEIL_1F_GRID + 0.06, 0.02)],
        [(-2.55, CEIL_1F_GRID + 0.06, -0.98), (-2.35, CEIL_1F_GRID - 0.18, -0.72), (-2.15, CEIL_1F_GRID + 0.06, -0.45)],
    ):
        ttube(bm_plenum, loop_pts, radius=0.009, segments=8, bend_steps=6, bend_radius=0.14, mat_index=6)

    # 4. Double-Height East Stairwell Coffered Concrete Beams + Exposed HVAC & Sprinkler Riser
    for bz in (-4.2, -1.8, 0.6, 2.8, 4.4):
        f_b = tbox(bm_plenum, 4.325, CEIL_2F_SLAB - 0.13, bz, 2.34, 0.26, 0.22, bevel=0.008, mat_index=2)
        uv_world_box(bm_plenum, f_b, scale=1.8)
    # Exposed stairwell galvanized duct + red fire-sprinkler riser along upper shaft
    tbox(bm_plenum, 3.62, CEIL_2F_SLAB - 0.34, -0.5, 0.34, 0.22, 9.6, bevel=0.004, mat_index=3)
    tcyl(bm_plenum, (5.34, 0.0, 2.85), (5.34, CEIL_2F_SLAB - 0.28, 2.85), 0.028, segments=10, mat_index=7)
    tcyl(bm_plenum, (5.34, CEIL_2F_SLAB - 0.28, 2.85), (5.34, CEIL_2F_SLAB - 0.28, -5.2), 0.026, segments=10, mat_index=7)

    # 5. Broken Acoustic Ceiling Tile Debris Shards on floor right below missing ceiling bays!
    rng_sh = np.random.default_rng(1423)
    for sx, sz in ((1.05, 1.98), (0.48, -0.32), (-2.42, -0.68)):
        for k in range(7):
            ox = sx + float(rng_sh.uniform(-0.42, 0.42))
            oz = sz + float(rng_sh.uniform(-0.42, 0.42))
            sw_s = float(rng_sh.uniform(0.06, 0.22))
            sd_s = float(rng_sh.uniform(0.05, 0.18))
            tbox(
                bm_ceil,
                ox,
                0.009,
                oz,
                sw_s,
                0.015,
                sd_s,
                bevel=0.002,
                mat_index=0,
                rot_three_xyz=(0.0, float(rng_sh.uniform(0, math.tau)), 0.0),
            )

    # 6. Integrated Lighting Fixture Housings (5 Recessed Fluorescent Troffers + 3 Caged Bulkheads)
    for fix in SLICE_FIXTURES:
        fx, fy, fz = fix["x"], fix["y"], fix["z"]
        ry = fix["ry"]
        if fix["kind"] == "troffer":
            # Build along local X (length 1.20m) or Z depending on ry
            along_z = abs(math.sin(ry)) > 0.7
            tw, td = (0.38, 1.20) if along_z else (1.20, 0.38)
            # Outer recessed white-enamel sheet-metal frame + reflector pan
            tbox(bm_fix, fx, fy + 0.025, fz, tw, 0.075, td, bevel=0.004, mat_index=8)
            tbox(bm_fix, fx, fy - 0.016, fz, tw + 0.03, 0.012, td + 0.03, bevel=0.002, mat_index=1)
            # Twin glass fluorescent tubes
            for off in (-0.085, 0.085):
                if along_z:
                    tcyl(bm_fix, (fx + off, fy - 0.005, fz - 0.54), (fx + off, fy - 0.005, fz + 0.54), 0.017, segments=10, mat_index=9)
                else:
                    tcyl(bm_fix, (fx - 0.54, fy - 0.005, fz + off), (fx + 0.54, fy - 0.005, fz + off), 0.017, segments=10, mat_index=9)
            # 5 Egg-crate louver baffle fins across troffer
            for b_i in range(-2, 3):
                b_off = b_i * 0.21
                if along_z:
                    tbox(bm_fix, fx, fy - 0.014, fz + b_off, tw - 0.04, 0.024, 0.008, mat_index=8)
                else:
                    tbox(bm_fix, fx + b_off, fy - 0.014, fz, 0.008, 0.024, td - 0.04, mat_index=8)
        else:
            # Cast-iron oval caged wall bulkhead lamp
            # Facing +Z if ry==0, facing -X if ry==-pi/2
            facing_x = abs(math.sin(ry)) > 0.7
            if facing_x:
                # Mounted on east wall (x = 5.42), protruding toward -X
                tbox(bm_fix, fx - 0.02, fy, fz, 0.045, 0.24, 0.15, bevel=0.012, mat_index=11)
                tbox(bm_fix, fx - 0.068, fy, fz, 0.075, 0.18, 0.105, bevel=0.022, mat_index=10)
                # Protective wire guard ribs
                for gy in (-0.055, 0.0, 0.055):
                    tbox(bm_fix, fx - 0.088, fy + gy, fz, 0.065, 0.007, 0.125, mat_index=11)
            else:
                # Mounted on fire wall (z = -1.52), protruding toward +Z
                tbox(bm_fix, fx, fy, fz + 0.02, 0.15, 0.24, 0.045, bevel=0.012, mat_index=11)
                tbox(bm_fix, fx, fy, fz + 0.068, 0.105, 0.18, 0.075, bevel=0.022, mat_index=10)
                for gy in (-0.055, 0.0, 0.055):
                    tbox(bm_fix, fx, fy + gy, fz + 0.088, 0.125, 0.007, 0.065, mat_index=11)

    uv_world_box(bm_plenum, scale=1.5)
    uv_world_box(bm_fix, scale=1.0)
    ob_ceil = finalize_mesh("Arch_Ceilings", bm_ceil, mat_list, collection=coll)
    ob_plenum = finalize_mesh("Arch_CeilingPlenum", bm_plenum, mat_list, collection=coll)
    ob_fix = finalize_mesh("Arch_LightFixtures", bm_fix, mat_list, collection=coll)
    return [ob_ceil, ob_plenum, ob_fix]


# ---------------------------------------------------------------------------
# 4. Architectural Trim (Baseboards, Bumper Rails, Dado Rails, Conduit Drops, Plaques)
# ---------------------------------------------------------------------------

def _build_trim_and_conduits(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    mat_list = [
        mats["trim_baseboard"],   # 0
        mats["trim_bumper"],      # 1
        mats["trim_dado"],        # 2
        mats["brushed_steel"],    # 3
        mats["door_frame"],       # 4
        mats["valve_red"],        # 5
        mats["plaque_duty"],      # 6
        mats["plaque_stair"],     # 7
        mats["plaque_restricted"],# 8
    ]
    bm = bmesh.new()

    def add_trim_run_x(x0: float, x1: float, z_face: float, inward_z: float, y_floor: float = 0.0, bumper: bool = False, dado: bool = True) -> None:
        if x1 - x0 < 0.10:
            return
        cx = (x0 + x1) * 0.5
        length = x1 - x0
        # Cove baseboard (y = 0..0.125)
        tbox(bm, cx, y_floor + 0.062, z_face + inward_z * 0.011, length, 0.124, 0.022, bevel=0.003, mat_index=0)
        if dado:
            tbox(bm, cx, y_floor + 1.18, z_face + inward_z * 0.012, length, 0.044, 0.024, bevel=0.004, mat_index=2)
        if bumper:
            tbox(bm, cx, y_floor + 0.85, z_face + inward_z * 0.030, length - 0.08, 0.105, 0.032, bevel=0.008, mat_index=1)

    def add_trim_run_z(x_face: float, inward_x: float, z0: float, z1: float, y_floor: float = 0.0, bumper: bool = False, dado: bool = True) -> None:
        if z1 - z0 < 0.10:
            return
        cz = (z0 + z1) * 0.5
        length = z1 - z0
        tbox(bm, x_face + inward_x * 0.011, y_floor + 0.062, cz, 0.022, 0.124, length, bevel=0.003, mat_index=0)
        if dado:
            tbox(bm, x_face + inward_x * 0.012, y_floor + 1.18, cz, 0.024, 0.044, length, bevel=0.004, mat_index=2)
        if bumper:
            tbox(bm, x_face + inward_x * 0.030, y_floor + 0.85, cz, 0.032, 0.105, length - 0.08, bevel=0.008, mat_index=1)
            # Wall standoff brackets behind bumper rail
            n_br = max(2, int(length / 0.85))
            for k in range(n_br):
                bz = z0 + 0.18 + (length - 0.36) * (k / max(1, n_br - 1))
                tbox(bm, x_face + inward_x * 0.010, y_floor + 0.85, bz, 0.020, 0.075, 0.045, mat_index=3)

    # 1F Main Corridor (west wall face x=-0.03, east wall face x=1.92)
    add_trim_run_z(1.92, -1.0, -1.52, 5.22, bumper=True, dado=True)
    add_trim_run_z(-0.03, 1.0, 1.15, 5.22, bumper=True, dado=True)
    add_trim_run_z(-0.03, 1.0, -1.52, -0.18, bumper=False, dado=False)
    add_trim_run_x(-0.03, 0.72, -1.53, 1.0, bumper=False, dado=True)
    add_trim_run_x(-0.03, 1.92, 5.23, -1.0, bumper=True, dado=True)

    # 1F Side Room (x in [-5.13, -0.17], z in [-1.53, 2.78])
    add_trim_run_z(-5.13, 1.0, -1.52, 2.77, bumper=False, dado=False)
    add_trim_run_z(-0.17, -1.0, 1.15, 2.77, bumper=False, dado=True)
    add_trim_run_z(-0.17, -1.0, -1.52, -0.18, bumper=False, dado=False)
    add_trim_run_x(-5.12, -0.18, 2.78, -1.0, bumper=False, dado=True)
    add_trim_run_x(-5.12, -0.18, -1.53, 1.0, bumper=False, dado=True)

    # 1F North Vestibule & Stairwell Return
    add_trim_run_z(-1.18, 1.0, -5.97, -1.67, bumper=False, dado=True)
    add_trim_run_z(3.08, -1.0, -5.97, -1.67, bumper=False, dado=True)
    add_trim_run_x(-1.18, 3.08, -5.98, 1.0, bumper=False, dado=True)
    add_trim_run_z(2.06, 1.0, -1.52, 5.22, bumper=True, dado=True)
    add_trim_run_z(3.08, -1.0, -1.52, 2.96, bumper=False, dado=False)

    # 2F Upper Maintenance Gallery (x in [-5.13, -2.12], z in [-5.98, 5.23])
    add_trim_run_z(-5.13, 1.0, -5.97, 5.22, y_floor=RISE, bumper=False, dado=False)
    add_trim_run_z(-2.12, -1.0, -1.50, 5.22, y_floor=RISE, bumper=False, dado=True)
    add_trim_run_x(-5.12, -2.12, 5.23, -1.0, y_floor=RISE, bumper=False, dado=True)
    add_trim_run_x(-5.12, -3.55, 2.88, -1.0, y_floor=RISE, bumper=False, dado=True)
    add_trim_run_x(-5.12, -3.55, 3.02, 1.0, y_floor=RISE, bumper=False, dado=True)

    # Recessed Electrical Conduit Drops, Light Switches, Power Outlets & Fire Alarm Pull Box
    def add_switch_drop(x_face: float, inward_x: float, z: float, y_floor: float = 0.0, fire_pull: bool = False) -> None:
        cx = x_face + inward_x * 0.016
        # Vertical EMT conduit from ceiling grid down to switch box
        tcyl(bm, (cx, y_floor + 1.28, z), (cx, y_floor + CEIL_1F_GRID, z), 0.009, segments=8, mat_index=3)
        # Conduit saddle straps
        for sy in (1.72, 2.24):
            tbox(bm, cx, y_floor + sy, z, 0.024, 0.018, 0.042, mat_index=3)
        # Switch box / Fire alarm pull station
        if fire_pull:
            tbox(bm, x_face + inward_x * 0.026, y_floor + 1.24, z, 0.052, 0.145, 0.105, bevel=0.004, mat_index=5)
            tbox(bm, x_face + inward_x * 0.056, y_floor + 1.25, z, 0.016, 0.055, 0.048, bevel=0.002, mat_index=3)
        else:
            tbox(bm, x_face + inward_x * 0.018, y_floor + 1.24, z, 0.036, 0.120, 0.082, bevel=0.003, mat_index=3)
            # Toggle paddles
            for dz_s in (-0.016, 0.016):
                tbox(bm, x_face + inward_x * 0.040, y_floor + 1.24, z + dz_s, 0.014, 0.022, 0.010, mat_index=4)

    add_switch_drop(-0.03, 1.0, 1.32, y_floor=0.0, fire_pull=False)   # Beside side-room door in corridor
    add_switch_drop(1.92, -1.0, -1.25, y_floor=0.0, fire_pull=True)   # Red fire alarm pull beside main fire door
    add_switch_drop(1.92, -1.0, 4.45, y_floor=0.0, fire_pull=False)   # Corridor entry light switch
    add_switch_drop(-0.17, -1.0, 1.30, y_floor=0.0, fire_pull=False)  # Inside side room beside door
    add_switch_drop(-2.12, -1.0, 3.65, y_floor=RISE, fire_pull=False) # 2F gallery switch
    add_switch_drop(-2.12, -1.0, -3.10, y_floor=RISE, fire_pull=False)
    tbox(bm, -2.16, RISE + 1.78, -3.10, 0.085, 0.26, 0.25, bevel=0.009, mat_index=4)
    tbox(bm, -2.205, RISE + 1.78, -3.10, 0.018, 0.19, 0.18, bevel=0.004, mat_index=3)

    # Subtle Physical Beveled Steel Directional Plaques (compact, realistic, riveted — NOT huge web banners!)
    def add_plaque(tx: float, ty: float, tz: float, w: float, h: float, axis: str, sign: float, mat_idx: int) -> None:
        if axis == "x":
            # Normal along +-X
            faces = tbox(bm, tx, ty, tz, 0.010, h, w, bevel=0.002, mat_index=4)
            # Front plaque face slightly proud
            ff = tbox(bm, tx + sign * 0.006, ty, tz, 0.004, h - 0.010, w - 0.010, mat_index=mat_idx)
            uv_layer = bm.loops.layers.uv.verify()
            for f in ff:
                for l in f.loops:
                    u = (l.vert.co.y - (-tz - w * 0.5)) / max(w, 0.01)
                    # Blender Y maps to -Z in glTF. At a -X-facing plaque,
                    # the reader's right is +Z.
                    if sign < 0:
                        u = 1.0 - u
                    v = (l.vert.co.z - (ty - h * 0.5)) / max(h, 0.01)
                    l[uv_layer].uv = (u, v)
        else:
            faces = tbox(bm, tx, ty, tz, w, h, 0.010, bevel=0.002, mat_index=4)
            ff = tbox(bm, tx, ty, tz + sign * 0.006, w - 0.010, h - 0.010, 0.004, mat_index=mat_idx)
            uv_layer = bm.loops.layers.uv.verify()
            for f in ff:
                for l in f.loops:
                    u = (l.vert.co.x - (tx - w * 0.5)) / max(w, 0.01)
                    if sign < 0:
                        u = 1.0 - u
                    v = (l.vert.co.z - (ty - h * 0.5)) / max(h, 0.01)
                    l[uv_layer].uv = (u, v)

    add_plaque(-0.024, 2.34, 0.48, 0.54, 0.145, "x", 1.0, mat_idx=6)              # Above Side Room door
    add_plaque(4.30, 1.76, 5.22, 0.62, 0.165, "z", -1.0, mat_idx=7)               # Stair base south wall
    add_plaque(-2.125, RISE + 1.72, -2.15, 0.50, 0.135, "x", -1.0, mat_idx=8)     # Above locked 2F door
    add_plaque(-2.125, RISE + 1.59, 4.95, 0.32, 0.10, "x", -1.0, mat_idx=8)

    # Project UVs only for non-plaque faces
    non_plaque = [f for f in bm.faces if f.material_index < 6]
    uv_world_box(bm, non_plaque, scale=1.2)

    ob_trim = finalize_mesh("Arch_TrimAndConduits", bm, mat_list, collection=coll)
    return [ob_trim]


# ---------------------------------------------------------------------------
# Entry Point for Architectural Shell
# ---------------------------------------------------------------------------

def build_arch_shell(mats: Dict[str, bpy.types.Material], coll: bpy.types.Collection) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []
    objs.extend(_build_walls(mats, coll))
    objs.extend(_build_floors_puddles_stairs(mats, coll))
    objs.extend(_build_ceilings_and_plenum(mats, coll))
    objs.extend(_build_trim_and_conduits(mats, coll))
    return objs
