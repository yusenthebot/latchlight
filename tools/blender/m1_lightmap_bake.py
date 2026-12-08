"""M1 Track 1 Global UV2 Unwrapping, Dual-State Cycles Metal GPU GI Baking & 6-Frame Verification Renders.

Responsibilities:
  1. Unwrap a clean, non-overlapping global UV2 channel ('UVMap_Light' -> glTF TEXCOORD_1)
     across all lightmapped static objects with adequate island margin (>= 8px @ 2K / 16px @ 4K).
  2. Wire explicit ShaderNodeUVMap('UVMap') into all PBR image nodes so material evaluation
     always uses UV1 (TEXCOORD_0) while Cycles bakes irradiance into UV2 (TEXCOORD_1).
  3. Bake two pure diffuse irradiance lightmaps (direct + multi-bounce indirect, color=False)
     using Cycles Metal GPU + OpenImageDenoise:
       - assets/level/lightmap-poweroff.png & .webp (Power-Out Emergency State)
       - assets/level/lightmap-poweron.png  & .webp (Breaker-Restored State)
  4. Compute per-zone average linear irradiance RGB for all 8 ROOM_ZONES and write
     assets/level/lightmap-meta.json.
  5. Render 6 high-resolution 1920x1080 Cycles verification frames to /tmp/latchlight-m1/arch/renders/
     including the side-by-side lightmap atlas preview (06_lightmap_atlas_preview.png).
"""

from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

import bpy
import numpy as np
from mathutils import Vector

from m1_arch_shell import CEIL_1F_GRID, CEIL_2F_GRID, RISE, t2b
from m1_materials import draw_text

# Exact 8 ROOM_ZONES from src/solo-layout.js (Three.js world bounds)
ROOM_ZONES = [
    {"id": "corridor_entry", "floor": 0, "minX": -0.10, "maxX": 2.04, "minZ": 3.10, "maxZ": 5.05},
    {"id": "corridor_main", "floor": 0, "minX": -0.10, "maxX": 2.04, "minZ": -1.60, "maxZ": 3.10},
    {"id": "duty_records_room", "floor": 0, "minX": -5.20, "maxX": -0.10, "minZ": -1.60, "maxZ": 2.85},
    {"id": "north_vestibule", "floor": 0, "minX": -1.25, "maxX": 3.15, "minZ": -5.40, "maxZ": -1.60},
    {"id": "stairwell_return", "floor": 0, "minX": 2.04, "maxX": 3.15, "minZ": -1.60, "maxZ": 5.05},
    {"id": "stairwell", "floor": 0.5, "minX": 3.15, "maxX": 5.30, "minZ": -3.00, "maxZ": 5.05},
    {"id": "upper_landing", "floor": 1, "minX": -2.05, "maxX": 5.30, "minZ": -5.40, "maxZ": -3.00},
    {"id": "upper_duty_gallery", "floor": 1, "minX": -5.20, "maxX": -2.05, "minZ": -5.40, "maxZ": 5.05},
]

EXPOSURE_SCALE = 2.0  # Linear irradiance [0..2.0] encoded to sRGB [0..1]; Three.js lightMapIntensity = 2.0


# ---------------------------------------------------------------------------
# Cycles Metal GPU Setup
# ---------------------------------------------------------------------------

def configure_cycles_metal_gpu(samples: int = 128, max_bounces: int = 6, diffuse_bounces: int = 4) -> str:
    """Configure Blender 5.2 Cycles on Apple Silicon Metal GPU with OpenImageDenoise."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    metal_names = []
    for dev in prefs.devices:
        use_metal = dev.type == "METAL"
        dev.use = use_metal
        if use_metal:
            metal_names.append(dev.name)

    scene.cycles.device = "GPU" if metal_names else "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    except Exception:
        pass
    scene.cycles.max_bounces = max_bounces
    scene.cycles.diffuse_bounces = diffuse_bounces
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.sample_clamp_direct = 16.0
    scene.cycles.sample_clamp_indirect = 8.0
    scene.cycles.use_light_tree = True
    return f"{scene.cycles.device} ({', '.join(metal_names) if metal_names else 'CPU'})"


# ---------------------------------------------------------------------------
# Explicit UV1 Material Wiring & Global UV2 (UVMap_Light) Atlas Unwrap
# ---------------------------------------------------------------------------

def pin_materials_to_uv0(objects: Sequence[bpy.types.Object], uv0_name: str = "UVMap") -> None:
    """Ensure every PBR ShaderNodeTexImage explicitly reads UV0 ('UVMap') so switching
    the active UV layer to 'UVMap_Light' for baking NEVER corrupts PBR texture lookup."""
    seen = set()
    for ob in objects:
        if ob.type != "MESH":
            continue
        for mat in ob.data.materials:
            if mat is None or mat.name in seen or not mat.node_tree:
                continue
            seen.add(mat.name)
            nt = mat.node_tree
            uv_node = next((n for n in nt.nodes if n.type == "UVMAP" and n.uv_map == uv0_name), None)
            if uv_node is None:
                uv_node = nt.nodes.new("ShaderNodeUVMap")
                uv_node.uv_map = uv0_name
                uv_node.location = (-860, 120)
            for node in nt.nodes:
                if node.type == "TEX_IMAGE" and not node.inputs["Vector"].is_linked:
                    nt.links.new(uv_node.outputs["UV"], node.inputs["Vector"])


def unwrap_global_lightmap_uv2(
    lightmap_objects: Sequence[bpy.types.Object],
    uv0_name: str = "UVMap",
    uv1_name: str = "UVMap_Light",
    island_margin: float = 0.0032,
) -> dict:
    """Create and pack a two-tier global non-overlapping UV2 atlas across all lightmapped meshes.

    Tier 1 (v in [0.003, 0.775], ~77% of atlas): Primary large architectural surfaces
      (Arch_Walls, Arch_Floors, Arch_Ceilings, Arch_Staircase, Arch_CeilingPlenum, Arch_DoorWindowFrames)
      so walls, ceilings, floors & stairs get high, crisp, uniform lightmap texel density!
    Tier 2 (v in [0.785, 0.997], ~21% of atlas): Hero props, trim, conduits, radiators & furniture
      packed cleanly without stealing padding area from the primary architecture!
    """
    bpy.ops.object.select_all(action="DESELECT")
    valid: List[bpy.types.Object] = []

    for ob in lightmap_objects:
        if ob.type != "MESH" or len(ob.data.polygons) == 0:
            continue
        me = ob.data
        if len(me.uv_layers) == 0:
            uv0 = me.uv_layers.new(name=uv0_name)
        else:
            uv0 = me.uv_layers[0]
            uv0.name = uv0_name
        uv0.active_render = True

        uv1 = me.uv_layers.get(uv1_name)
        if uv1 is None:
            uv1 = me.uv_layers.new(name=uv1_name)
        me.uv_layers.active = uv1
        valid.append(ob)

    pin_materials_to_uv0(valid, uv0_name=uv0_name)

    tier1_names = {
        "Arch_Walls",
        "Arch_Floors",
        "Arch_Ceilings",
        "Arch_Staircase",
        "Arch_CeilingPlenum",
        "Arch_DoorWindowFrames",
    }
    tier1 = [o for o in valid if o.name in tier1_names]
    tier2 = [o for o in valid if o.name not in tier1_names]

    def pack_tier(objs: Sequence[bpy.types.Object], v_lo: float, v_hi: float, margin: float) -> None:
        if not objs:
            return
        bpy.ops.object.select_all(action="DESELECT")
        for ob in objs:
            ob.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]

        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(66.0),
            island_margin=0.0020,
            area_weight=1.0,
            correct_aspect=True,
            scale_to_bounds=False,
        )
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(
            udim_source="CLOSEST_UDIM",
            rotate=True,
            scale=True,
            margin_method="SCALED",
            margin=margin,
            shape_method="AABB",
        )
        bpy.ops.object.mode_set(mode="OBJECT")

        # Remap packed [0..1]x[0..1] strictly into disjoint V band [v_lo..v_hi] & U [0.003..0.997]
        v_span = v_hi - v_lo
        for ob in objs:
            uv1 = ob.data.uv_layers[uv1_name]
            n = len(uv1.data)
            if n == 0:
                continue
            buf = np.empty(n * 2, dtype=np.float32)
            uv1.data.foreach_get("uv", buf)
            uvs = buf.reshape((-1, 2))
            uvs[:, 0] = 0.003 + uvs[:, 0] * 0.994
            uvs[:, 1] = v_lo + uvs[:, 1] * v_span
            uv1.data.foreach_set("uv", uvs.ravel())

    pack_tier(tier1, v_lo=0.003, v_hi=0.775, margin=island_margin)
    pack_tier(tier2, v_lo=0.785, v_hi=0.997, margin=island_margin * 0.85)

    # Verify UV2 bounds across all objects
    u_min, u_max, v_min, v_max = 1e9, -1e9, 1e9, -1e9
    total_loops = 0
    for ob in valid:
        uv1 = ob.data.uv_layers[uv1_name]
        n = len(uv1.data)
        if n == 0:
            continue
        buf = np.empty(n * 2, dtype=np.float32)
        uv1.data.foreach_get("uv", buf)
        uvs = buf.reshape((-1, 2))
        u_min = min(u_min, float(uvs[:, 0].min()))
        u_max = max(u_max, float(uvs[:, 0].max()))
        v_min = min(v_min, float(uvs[:, 1].min()))
        v_max = max(v_max, float(uvs[:, 1].max()))
        total_loops += n

    return {
        "objects": len(valid),
        "tier1ArchObjects": len(tier1),
        "tier2PropObjects": len(tier2),
        "loops": total_loops,
        "uv_bounds": [round(u_min, 5), round(v_min, 5), round(u_max, 5), round(v_max, 5)],
        "island_margin": island_margin,
    }


# ---------------------------------------------------------------------------
# Dual-State Cinematic Architectural Lighting Rig (Power-Off vs Power-On)
# ---------------------------------------------------------------------------

def _clear_lighting_collection(name: str = "M1_Lighting") -> bpy.types.Collection:
    coll = bpy.data.collections.get(name)
    if coll is not None:
        for ob in list(coll.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
    else:
        coll = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(coll)
    return coll


def _aim_object(ob: bpy.types.Object, target_b: Tuple[float, float, float]) -> None:
    direction = Vector(target_b) - ob.location
    if direction.length > 1e-6:
        ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def _add_area(
    coll: bpy.types.Collection,
    name: str,
    pos_t: Tuple[float, float, float],
    aim_t: Tuple[float, float, float],
    size_x: float,
    size_y: float,
    color: Tuple[float, float, float],
    energy: float,
    spread_deg: float = 140.0,
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name, type="AREA")
    ldata.shape = "RECTANGLE"
    ldata.size = size_x
    ldata.size_y = size_y
    ldata.color = color
    ldata.energy = energy
    if hasattr(ldata, "spread"):
        ldata.spread = math.radians(spread_deg)
    ob = bpy.data.objects.new(name, ldata)
    ob.location = Vector(t2b(*pos_t))
    _aim_object(ob, t2b(*aim_t))
    coll.objects.link(ob)
    return ob


def _add_point(
    coll: bpy.types.Collection,
    name: str,
    pos_t: Tuple[float, float, float],
    color: Tuple[float, float, float],
    energy: float,
    radius: float = 0.12,
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name, type="POINT")
    ldata.color = color
    ldata.energy = energy
    ldata.shadow_soft_size = radius
    ob = bpy.data.objects.new(name, ldata)
    ob.location = Vector(t2b(*pos_t))
    coll.objects.link(ob)
    return ob


def _add_spot(
    coll: bpy.types.Collection,
    name: str,
    pos_t: Tuple[float, float, float],
    aim_t: Tuple[float, float, float],
    color: Tuple[float, float, float],
    energy: float,
    cone_deg: float = 55.0,
    blend: float = 0.55,
    radius: float = 0.14,
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name, type="SPOT")
    ldata.color = color
    ldata.energy = energy
    ldata.spot_size = math.radians(cone_deg)
    ldata.spot_blend = blend
    ldata.shadow_soft_size = radius
    ob = bpy.data.objects.new(name, ldata)
    ob.location = Vector(t2b(*pos_t))
    _aim_object(ob, t2b(*aim_t))
    coll.objects.link(ob)
    return ob


def _set_material_emission(mat_name: str, strength: float) -> None:
    mat = bpy.data.materials.get(mat_name)
    if not mat or not mat.node_tree:
        return
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf and "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = strength


def setup_lighting_state(state: str) -> None:
    """Configure the Cycles scene for 'poweroff' (emergency) or 'poweron' (breaker restored)."""
    assert state in ("poweroff", "poweron")
    coll = _clear_lighting_collection("M1_Lighting")
    scene = bpy.context.scene

    # Rainy-night overcast exterior world sky (never pitch black!)
    world = bpy.data.worlds.get("M1_NightWorld") or bpy.data.worlds.new("M1_NightWorld")
    scene.world = world
    bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = (0.085, 0.135, 0.225, 1.0)
        bg.inputs["Strength"].default_value = 1.0

    power_on = state == "poweron"

    # Toggle emissive material tubes/globes for crisp visual realism in renders & bounces
    _set_material_emission("Mat_Fixture_FluorescentTube", 7.5 if power_on else 0.04)
    _set_material_emission("Mat_Fixture_BulkheadAmber", 4.5 if not power_on else 2.8)
    _set_material_emission("Mat_Radio_Dial", 3.4 if not power_on else 2.4)
    _set_material_emission("Mat_CRT_Screen", 1.2 if not power_on else 1.8)
    _set_material_emission("Mat_Breaker_LED", 4.0)

    # -----------------------------------------------------------------------
    # 1. Exterior Rainy-Night Skylight Portals & Distant Sodium Streetlight
    # -----------------------------------------------------------------------
    sky_scale = 1.0 if not power_on else 0.72
    cool_sky = (0.50, 0.70, 1.00)
    # West Side Room exterior window portal
    _add_area(coll, "Sky_SideRoom", (-5.58, 1.65, 0.25), (-2.0, 1.45, 0.25), 2.25, 1.30, cool_sky, 115.0 * sky_scale, 135.0)
    # Raking moonlight beam through Side Room Venetian blinds
    _add_spot(coll, "Moon_SideRoom", (-8.8, 3.6, 0.9), (-1.8, 0.7, -0.1), (0.60, 0.78, 1.0), 420.0 * sky_scale, 46.0, 0.55, 0.18)

    # West 2F Gallery exterior window portal
    _add_area(coll, "Sky_UpperGallery", (-5.58, RISE + 1.62, -0.35), (-2.6, RISE + 1.45, -0.35), 2.10, 1.30, cool_sky, 95.0 * sky_scale, 135.0)

    # East Stairwell exterior window portal + distant warm sodium streetlight bounce
    _add_area(coll, "Sky_Stairwell", (5.88, 4.14, -0.85), (3.4, 3.2, -0.85), 2.35, 1.20, cool_sky, 130.0 * sky_scale, 135.0)
    _add_spot(coll, "Sodium_Stairwell", (8.2, 5.4, -0.45), (3.6, 1.9, -1.25), (1.0, 0.68, 0.34), 320.0 * sky_scale, 52.0, 0.60, 0.22)

    # -----------------------------------------------------------------------
    # 2. Emergency Amber Bulkheads & Diegetic Practicals (Primary in Power-Off!)
    # -----------------------------------------------------------------------
    amber_hot = (1.0, 0.56, 0.22)
    amber_soft = (1.0, 0.62, 0.28)
    bk_mult = 1.0 if not power_on else 0.55

    # Corridor North Fire-Door Bulkhead (washes corridor ceiling grid, pipes & fire door!)
    _add_point(coll, "Bulkhead_FireDoor", (0.56, 2.02, -1.34), amber_hot, 58.0 * bk_mult, radius=0.14)
    # East Stairwell Mid-Flight Bulkhead
    _add_point(coll, "Bulkhead_StairMid", (5.20, 2.25, 1.15), amber_hot, 82.0 * bk_mult, radius=0.16)
    # 2F Stairwell North Landing Bulkhead
    _add_point(coll, "Bulkhead_StairTop", (5.20, RISE + 1.95, -3.95), amber_soft, 74.0 * bk_mult, radius=0.16)

    # Diegetic local bounces (Breaker red LED, CRT standby phosphor, 2F Duty Radio amber dial)
    _add_point(coll, "Diegetic_BreakerLED", (-1.50, 1.66, -1.22), (1.0, 0.16, 0.06), 4.5, radius=0.06)
    _add_point(coll, "Diegetic_CRT", (-2.14, 1.02, 0.66), (0.48, 0.84, 0.72), 8.5 if not power_on else 12.0, radius=0.12)
    _add_point(coll, "Diegetic_RadioDial", (-4.46, RISE + 1.02, 4.62), (1.0, 0.66, 0.24), 14.0 if not power_on else 8.0, radius=0.09)

    # Broad secondary spill from emergency fittings and window reveals into the overhead voids.
    # The emitters sit below the slab, so Cycles still resolves occlusion from the duct and grid.
    plenum_spill = (
        ("Corridor", (0.91, CEIL_1F_GRID + 0.027, 1.05), 1.10, 4.8, (1.0, 0.77, 0.52), 1.45),
        ("SideRoom", (-2.68, CEIL_1F_GRID + 0.030, -0.51), 2.6, 1.25, (0.58, 0.74, 1.0), 1.25),
        ("UpperGallery", (-3.72, CEIL_2F_GRID + 0.027, 1.01), 1.7, 5.6, (0.69, 0.81, 1.0), 1.75),
        ("StairSoffit", (4.48, CEIL_2F_GRID - 0.58, -0.65), 1.42, 4.6, (0.68, 0.78, 1.0), 6.5),
    )
    for name, (x, y, z), width, depth, color, watts in plenum_spill:
        _add_area(coll, "PlenumBounce_" + name, (x, y, z), (x, y + 1.0, z),
                  width, depth, color, watts)

    if not power_on:
        # Subtle emergency exit/corridor ambient scatter in Power-Off so Corridor Entry ceiling grid,
        # pipes, noticeboard, Vestibule & 2F Gallery NEVER collapse into dead-black #000000 voids!
        _add_point(coll, "Emerg_CorridorEntryBounce", (0.94, 2.26, 4.05), (0.78, 0.56, 0.36), 22.0, radius=0.32)
        _add_point(coll, "Emerg_CorridorMidBounce", (0.94, 2.24, 1.25), (0.68, 0.60, 0.52), 14.0, radius=0.35)
        _add_point(coll, "Emerg_VestibuleTrickle", (0.95, 2.28, -3.65), (0.58, 0.70, 0.72), 18.0, radius=0.32)
        _add_point(coll, "Emerg_StairReturnTrickle", (2.58, 2.24, 2.10), (0.85, 0.58, 0.32), 16.0, radius=0.30)
        _add_point(coll, "Emerg_UpperGalleryBounce", (-3.55, RISE + 2.22, 3.65), (0.88, 0.62, 0.34), 20.0, radius=0.32)
        _add_point(coll, "Emerg_UpperLandingBounce", (0.85, RISE + 2.25, -4.45), (0.64, 0.72, 0.85), 18.0, radius=0.35)
    else:
        # -------------------------------------------------------------------
        # 3. Breaker-Restored Institutional Fluorescent Troffers (Power-On!)
        # -------------------------------------------------------------------
        fluor = (0.76, 0.96, 0.90)
        warm_gal = (1.0, 0.88, 0.72)

        def add_troffer_light(name: str, x: float, y_ceil: float, z: float, sx: float, sy: float, col: Tuple[float, float, float], power: float) -> None:
            # Main downward fluorescent diffuser area light
            _add_area(coll, name, (x, y_ceil - 0.04, z), (x, y_ceil - 2.0, z), sx, sy, col, power, spread_deg=148.0)
            # Soft upward indirect ceiling-grid bounce so T-bar & plenum around troffer glow realistically!
            _add_area(coll, name + "_Up", (x, y_ceil - 0.14, z), (x, y_ceil + 1.0, z), sx * 0.9, sy * 0.9, col, power * 0.22, spread_deg=165.0)

        add_troffer_light("Fluor_CorridorSouth", 0.94, CEIL_1F_GRID, 2.85, 0.36, 1.15, fluor, 95.0)
        add_troffer_light("Fluor_CorridorNorth", 0.94, CEIL_1F_GRID, -0.25, 0.36, 1.15, fluor, 105.0)
        add_troffer_light("Fluor_SideRoom", -2.45, CEIL_1F_GRID, 0.45, 1.15, 0.36, fluor, 145.0)
        add_troffer_light("Fluor_Vestibule", 0.95, CEIL_1F_GRID, -3.65, 0.36, 1.15, fluor, 95.0)
        add_troffer_light("Fluor_StairReturn", 2.58, CEIL_1F_GRID, 1.95, 0.34, 1.05, fluor, 55.0)
        add_troffer_light("Fluor_UpperLanding", 0.85, CEIL_2F_GRID, -4.45, 1.15, 0.36, fluor, 88.0)
        add_troffer_light("Fluor_UpperGallery", -3.55, CEIL_2F_GRID, 3.95, 1.15, 0.36, warm_gal, 115.0)
        add_troffer_light("Fluor_UpperGalleryMid", -3.55, CEIL_2F_GRID, -0.55, 0.36, 1.15, fluor, 80.0)

        # Articulated 2F Desk Gooseneck Task Lamp illuminating Hero_DutyRadio & Logbook!
        _add_spot(coll, "DeskLamp_DutyRadio", (-4.71, RISE + 1.14, 4.25), (-4.74, RISE + 0.88, 4.62), (1.0, 0.80, 0.50), 38.0, 68.0, 0.65, 0.06)


# ---------------------------------------------------------------------------
# Cycles Diffuse Irradiance Lightmap Baking (UV2 -> PNG + WebP + Meta JSON)
# ---------------------------------------------------------------------------

def _linear_to_srgb(lin: np.ndarray) -> np.ndarray:
    lin = np.clip(lin, 0.0, 1.0)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * (np.maximum(lin, 1e-8) ** (1.0 / 2.4)) - 0.055).astype(np.float32)


def _save_srgb_png_and_webp(srgb_topdown: np.ndarray, png_path: Path, webp_path: Path, webp_quality: int = 92) -> None:
    """Save an (H, W, 3) float32 top-down sRGB image to lossless PNG and high-quality WebP."""
    h, w = srgb_topdown.shape[:2]
    png_path.parent.mkdir(parents=True, exist_ok=True)
    # Blender image buffer is bottom-to-top
    rgba = np.concatenate([np.flip(srgb_topdown, axis=0), np.ones((h, w, 1), dtype=np.float32)], axis=-1)
    img = bpy.data.images.new("_tmp_export_lm", width=w, height=h, alpha=False, float_buffer=False)
    try:
        img.colorspace_settings.name = "sRGB"
        img.pixels.foreach_set(np.ascontiguousarray(rgba).ravel())
        img.filepath_raw = str(png_path)
        img.file_format = "PNG"
        img.save()
    finally:
        bpy.data.images.remove(img)

    # Encode WebP via cwebp (high quality, crisp smooth GI gradients)
    subprocess.run(
        ["cwebp", "-quiet", "-q", str(webp_quality), "-m", "6", str(png_path), "-o", str(webp_path)],
        check=True,
    )


def _compute_zone_irradiance(
    lightmap_objects: Sequence[bpy.types.Object],
    linear_topdown: np.ndarray,
    uv1_name: str = "UVMap_Light",
) -> Dict[str, List[float]]:
    """Sample baked linear irradiance per ROOM_ZONE directly from mesh polygon centers."""
    h, w = linear_topdown.shape[:2]
    accum: Dict[str, List[np.ndarray]] = {z["id"]: [] for z in ROOM_ZONES}
    weights: Dict[str, List[float]] = {z["id"]: [] for z in ROOM_ZONES}

    for ob in lightmap_objects:
        if ob.type != "MESH" or uv1_name not in ob.data.uv_layers:
            continue
        me = ob.data
        uv1 = me.uv_layers[uv1_name]
        mw = ob.matrix_world
        for poly in me.polygons:
            if poly.area < 1e-4:
                continue
            c_b = mw @ poly.center
            # Convert Blender (x, y_north, z_up) -> Three.js (x, y_up, z_south)
            tx, ty, tz = float(c_b.x), float(c_b.z), float(-c_b.y)
            # Average UV2 of polygon loops
            us, vs = 0.0, 0.0
            for li in poly.loop_indices:
                u, v = uv1.data[li].uv
                us += u
                vs += v
            u_avg = us / len(poly.loop_indices)
            v_avg = vs / len(poly.loop_indices)
            px = int(np.clip(u_avg * (w - 1), 0, w - 1))
            py = int(np.clip((1.0 - v_avg) * (h - 1), 0, h - 1))
            irr = linear_topdown[py, px]

            # Match ROOM_ZONE
            matched = None
            if tx >= 3.15 and -3.0 <= tz <= 3.0:
                matched = "stairwell"
            else:
                upper = ty > RISE * 0.5
                for z in ROOM_ZONES:
                    if upper and z["floor"] < 1:
                        continue
                    if not upper and z["floor"] >= 1:
                        continue
                    if z["minX"] <= tx <= z["maxX"] and z["minZ"] <= tz <= z["maxZ"]:
                        matched = z["id"]
                        break
            if matched is not None:
                accum[matched].append(irr * poly.area)
                weights[matched].append(poly.area)

    out: Dict[str, List[float]] = {}
    for z in ROOM_ZONES:
        zid = z["id"]
        w_sum = sum(weights[zid])
        if w_sum > 1e-5:
            mean_rgb = np.sum(accum[zid], axis=0) / w_sum
            out[zid] = [round(float(c), 4) for c in mean_rgb]
        else:
            out[zid] = [0.05, 0.05, 0.05]
    return out


def bake_dual_state_lightmaps(
    lightmap_objects: Sequence[bpy.types.Object],
    glass_objects: Sequence[bpy.types.Object],
    out_dir: Path,
    resolution: int = 2048,
    bake_samples: int = 128,
    uv0_name: str = "UVMap",
    uv1_name: str = "UVMap_Light",
) -> Tuple[dict, np.ndarray, np.ndarray]:
    """Bake both Power-Off and Power-On Cycles Metal GPU diffuse irradiance lightmaps."""
    device_info = configure_cycles_metal_gpu(samples=bake_samples, max_bounces=6, diffuse_bounces=4)
    scene = bpy.context.scene

    # Hide glass panes from Cycles rays during lightmap baking so exterior sky/moonlight enters cleanly!
    for gob in glass_objects:
        gob.hide_render = True

    # Ensure UV2 ('UVMap_Light') is active on all target meshes for baking
    for ob in lightmap_objects:
        if ob.type == "MESH" and uv1_name in ob.data.uv_layers:
            ob.data.uv_layers.active = ob.data.uv_layers[uv1_name]

    # Collect unique materials across lightmapped objects
    unique_mats: List[bpy.types.Material] = []
    seen_mats = set()
    for ob in lightmap_objects:
        if ob.type != "MESH":
            continue
        for mat in ob.data.materials:
            if mat and mat.name not in seen_mats and mat.node_tree:
                seen_mats.add(mat.name)
                unique_mats.append(mat)

    def run_single_bake(state: str, png_path: Path, webp_path: Path) -> Tuple[np.ndarray, np.ndarray, dict]:
        setup_lighting_state(state)

        # Create 32-bit float linear image buffer for full HDR diffuse irradiance
        bake_img = bpy.data.images.new(f"Bake_{state}", width=resolution, height=resolution, alpha=False, float_buffer=True)
        bake_img.colorspace_settings.name = "Linear Rec.709"

        # Insert temporary unlinked active bake target node in every material
        temp_nodes: List[Tuple[bpy.types.NodeTree, bpy.types.Node]] = []
        for mat in unique_mats:
            nt = mat.node_tree
            for n in nt.nodes:
                n.select = False
            bnode = nt.nodes.new("ShaderNodeTexImage")
            bnode.name = "__M1_BAKE_TARGET__"
            bnode.image = bake_img
            bnode.select = True
            nt.nodes.active = bnode
            temp_nodes.append((nt, bnode))

        # Select all lightmapped meshes for unified atlas bake
        bpy.ops.object.select_all(action="DESELECT")
        for ob in lightmap_objects:
            ob.select_set(True)
        bpy.context.view_layer.objects.active = lightmap_objects[0]

        scene.render.bake.use_pass_direct = True
        scene.render.bake.use_pass_indirect = True
        scene.render.bake.use_pass_color = False  # Pure incident diffuse irradiance!
        scene.render.bake.use_clear = True
        scene.render.bake.margin = max(12, resolution // 160)
        scene.render.bake.margin_type = "EXTEND"

        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, save_mode="INTERNAL")

        # Read back 32-bit float linear irradiance pixels (flip Y to top-down)
        buf = np.empty(resolution * resolution * 4, dtype=np.float32)
        bake_img.pixels.foreach_get(buf)
        lin_topdown = np.flip(buf.reshape((resolution, resolution, 4))[:, :, :3], axis=0).copy()

        # Cleanup temporary bake nodes and image
        for nt, bnode in temp_nodes:
            nt.nodes.remove(bnode)
        bpy.data.images.remove(bake_img)

        # Clamp negative numerical artifacts and compute irradiance stats
        lin_topdown = np.maximum(lin_topdown, 0.0)
        luma = 0.2126 * lin_topdown[..., 0] + 0.7152 * lin_topdown[..., 1] + 0.0722 * lin_topdown[..., 2]
        nonzero = luma[luma > 1e-4]
        stats = {
            "activeTexelFraction": round(float(nonzero.size / luma.size), 4),
            "p10Luma": round(float(np.percentile(nonzero, 10)) if nonzero.size else 0.0, 5),
            "p50Luma": round(float(np.percentile(nonzero, 50)) if nonzero.size else 0.0, 5),
            "p95Luma": round(float(np.percentile(nonzero, 95)) if nonzero.size else 0.0, 5),
            "p99Luma": round(float(np.percentile(nonzero, 99)) if nonzero.size else 0.0, 5),
            "maxLuma": round(float(nonzero.max()) if nonzero.size else 0.0, 5),
            "zoneAverageIrradiance": _compute_zone_irradiance(lightmap_objects, lin_topdown, uv1_name=uv1_name),
        }

        # Encode HDR irradiance -> sRGB with documented EXPOSURE_SCALE
        srgb_topdown = _linear_to_srgb(lin_topdown / EXPOSURE_SCALE)
        _save_srgb_png_and_webp(srgb_topdown, png_path, webp_path, webp_quality=92)
        return lin_topdown, srgb_topdown, stats

    _, srgb_off, stats_off = run_single_bake(
        "poweroff",
        out_dir / "lightmap-poweroff.png",
        out_dir / "lightmap-poweroff.webp",
    )
    _, srgb_on, stats_on = run_single_bake(
        "poweron",
        out_dir / "lightmap-poweron.png",
        out_dir / "lightmap-poweron.webp",
    )

    # Restore glass visibility & UV0 active layer for clean glTF export & verification renders
    for gob in glass_objects:
        gob.hide_render = False
    for ob in lightmap_objects:
        if ob.type == "MESH" and uv0_name in ob.data.uv_layers:
            ob.data.uv_layers.active = ob.data.uv_layers[uv0_name]

    meta = {
        "schemaVersion": "1.0.0",
        "generator": "Blender 5.2 Cycles Metal GPU (tools/blender/build_m1_architecture.py)",
        "device": device_info,
        "resolution": [resolution, resolution],
        "bakeSamples": bake_samples,
        "maxBounces": 6,
        "diffuseBounces": 4,
        "uvChannel": 1,
        "gltfTexCoord": "TEXCOORD_1",
        "uvLayerName": uv1_name,
        "flipY": False,
        "colorSpace": "sRGB",
        "encoding": "srgb_scaled_irradiance",
        "irradianceScale": EXPOSURE_SCALE,
        "threeJsUsage": {
            "textureColorSpace": "THREE.SRGBColorSpace",
            "textureFlipY": False,
            "textureChannel": 1,
            "materialLightMapIntensity": EXPOSURE_SCALE,
            "notes": "Baked diffuse incident irradiance (direct + multi-bounce indirect, albedo excluded). Linear irradiance = srgbToLinear(texel) * irradianceScale.",
        },
        "files": {
            "powerOff": {"webp": "assets/level/lightmap-poweroff.webp", "png": "assets/level/lightmap-poweroff.png"},
            "powerOn": {"webp": "assets/level/lightmap-poweron.webp", "png": "assets/level/lightmap-poweron.png"},
        },
        "states": {
            "powerOff": stats_off,
            "powerOn": stats_on,
        },
    }
    (out_dir / "lightmap-meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return meta, srgb_off, srgb_on


# ---------------------------------------------------------------------------
# 6 Mandatory 1920x1080 Cycles Verification Renders + Atlas Comparison Sheet
# ---------------------------------------------------------------------------

def render_verification_frames(
    renders_dir: Path,
    srgb_off: np.ndarray | None,
    srgb_on: np.ndarray | None,
    samples: int = 80,
) -> List[str]:
    """Render all 6 high-resolution 1920x1080 Cycles verification frames."""
    renders_dir.mkdir(parents=True, exist_ok=True)
    configure_cycles_metal_gpu(samples=samples, max_bounces=6, diffuse_bounces=4)

    scene = bpy.context.scene
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.25

    cam_data = bpy.data.cameras.new("M1_VerifyCam")
    cam_data.clip_start = 0.05
    cam_data.clip_end = 100.0
    cam_ob = bpy.data.objects.new("M1_VerifyCam", cam_data)
    scene.collection.objects.link(cam_ob)
    scene.camera = cam_ob

    shots = [
        # 1. Corridor entry in Power-Off emergency GI
        ("01_corridor_poweroff.png", "poweroff", (0.96, 1.56, 4.92), (0.68, 1.54, -1.60), 22.0, 0.35),
        # 2. Same corridor angle in Power-On restored GI
        ("02_corridor_poweron.png", "poweron", (0.96, 1.56, 4.92), (0.68, 1.54, -1.60), 22.0, 0.05),
        # 3. Side room showing CRT monitor, breaker cabinet + red BreakerLever, wet floor, window reveal, radiator
        ("03_sideroom_crt_breaker.png", "poweron", (-0.34, 1.50, 0.96), (-2.38, 1.12, -0.52), 21.0, 0.05),
        # 4. East staircase looking up — concrete treads, nosings, clear handrails, ceiling beams, amber bounce
        ("04_stairwell_ceilings_rails.png", "poweroff", (4.25, 1.35, 4.15), (4.28, 3.35, -2.50), 22.0, 0.30),
        # 5. Close-up of 2F Vintage Institutional Desktop Duty Radio + handset + coiled cord + dial + desk ensemble
        ("05_upstairs_desktop_radio.png", "poweron", (-3.88, RISE + 1.24, 5.02), (-4.74, RISE + 0.96, 4.58), 34.0, 0.15),
    ]

    written: List[str] = []
    current_state = None
    for fname, state, pos_t, aim_t, lens_mm, exposure in shots:
        if state != current_state:
            setup_lighting_state(state)
            current_state = state
        scene.view_settings.exposure = exposure
        cam_data.lens = lens_mm
        cam_ob.location = Vector(t2b(*pos_t))
        _aim_object(cam_ob, t2b(*aim_t))
        out_path = renders_dir / fname
        scene.render.filepath = str(out_path)
        bpy.ops.render.render(write_still=True)
        written.append(str(out_path))

    bpy.data.objects.remove(cam_ob, do_unlink=True)
    bpy.data.cameras.remove(cam_data)

    # 6. Side-by-side 1920x1080 Lightmap Atlas Preview (Power-Off vs Power-On)
    if srgb_off is not None and srgb_on is not None:
        out_atlas = renders_dir / "06_lightmap_atlas_preview.png"
        H, W = 1080, 1920
        canvas = np.full((H, W, 3), 0.045, dtype=np.float32)

        def resample_sq(img: np.ndarray, size: int) -> np.ndarray:
            idx = np.linspace(0, img.shape[0] - 1, size).astype(np.int32)
            return img[idx[:, None], idx[None, :]]

        sq = 900
        left = resample_sq(srgb_off, sq)
        right = resample_sq(srgb_on, sq)
        y0 = 130
        canvas[y0 : y0 + sq, 40 : 40 + sq] = left
        canvas[y0 : y0 + sq, 980 : 980 + sq] = right
        # Crisp thin borders around each atlas panel
        for x_off in (40, 980):
            canvas[y0 - 2 : y0, x_off - 2 : x_off + sq + 2] = (0.45, 0.48, 0.50)
            canvas[y0 + sq : y0 + sq + 2, x_off - 2 : x_off + sq + 2] = (0.45, 0.48, 0.50)
            canvas[y0 : y0 + sq, x_off - 2 : x_off] = (0.45, 0.48, 0.50)
            canvas[y0 : y0 + sq, x_off + sq : x_off + sq + 2] = (0.45, 0.48, 0.50)

        draw_text(canvas, "M1 CYCLES METAL GPU DUAL-STATE GI LIGHTMAP ATLAS (UV2 / TEXCOORD_1)", 42, 26, scale=4, color=(0.88, 0.90, 0.86), alpha=0.96)
        draw_text(canvas, "LIGHTMAP-POWEROFF : EMERGENCY AMBER + NIGHT SKY", 42, 82, scale=3, color=(0.95, 0.72, 0.42), alpha=0.95)
        draw_text(canvas, "LIGHTMAP-POWERON  : FLUORESCENT + DESK GI", 982, 82, scale=3, color=(0.68, 0.94, 0.86), alpha=0.95)

        rgba = np.concatenate([np.flip(canvas, axis=0), np.ones((H, W, 1), dtype=np.float32)], axis=-1)
        img = bpy.data.images.new("_tmp_atlas_preview", width=W, height=H, alpha=False, float_buffer=False)
        try:
            img.colorspace_settings.name = "sRGB"
            img.pixels.foreach_set(np.ascontiguousarray(rgba).ravel())
            img.filepath_raw = str(out_atlas)
            img.file_format = "PNG"
            img.save()
        finally:
            bpy.data.images.remove(img)
        written.append(str(out_atlas))

    return written
