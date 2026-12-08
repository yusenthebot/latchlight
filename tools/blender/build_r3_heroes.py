"""Reproducible headless Blender 5.2 LTS builder for Round 3 photorealistic heroes.

Builds TWO distinct photorealistic hero infected characters from:
  - MPFB2 v2.0.18 anatomical human quad topology + native 31-bone cmu_mb rig
  - MakeHuman CC0 photographic male skins, high-poly eyes, teeth, tongue, hair,
    eyebrows, and fitted workwear / institutional suit garments
  - Poly Haven CC0 2K fabric & leather PBR detail maps
  - Real CMU Graphics Lab optical mocap BVHs + Quaternius CC0 Death/Hit clips

Outputs:
  - assets/infected/hero_downstairs.glb
  - assets/infected/hero_upstairs.glb
  - /tmp/latchlight-r3/heroes/renders/*.png (6 Cycles harsh-flashlight QA shots)
  - /tmp/latchlight-r3/heroes/build-report.json

Run strictly headless:
  /opt/homebrew/bin/blender -b --python-exit-code 1 -P tools/blender/build_r3_heroes.py
"""

from __future__ import annotations

import json
import math
import os
import sys
from pathlib import Path
from typing import Any

import bmesh
import bpy
import mathutils
import numpy as np

# Ensure sibling helpers under tools/blender/ are importable
SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import mocap_retarget  # noqa: E402

from bl_ext.user_default.mpfb.entities.clothes.mhclo import Mhclo  # noqa: E402
from bl_ext.user_default.mpfb.services.clothesservice import ClothesService  # noqa: E402
from bl_ext.user_default.mpfb.services.humanservice import HumanService  # noqa: E402
from bl_ext.user_default.mpfb.services.locationservice import LocationService  # noqa: E402
from bl_ext.user_default.mpfb.services.materialservice import MaterialService  # noqa: E402
from bl_ext.user_default.mpfb.services.targetservice import TargetService  # noqa: E402

MPFB_USER_DATA = Path(LocationService.get_user_data())
MPFB_EXT_DATA = Path(LocationService.get_mpfb_data())
TPOSE_JSON = str(MPFB_EXT_DATA / "poses" / "cmu_mb_fk" / "t-pose.json")

ASSETS_TMP = Path("/tmp/latchlight-r3/assets")
MOCAP_DIR = str(ASSETS_TMP / "mocap")
QUATERNIUS_GLTF = str(ASSETS_TMP / "quaternius" / "AnimationLibrary_Godot_Standard.gltf")
POLYHAVEN_DIR = ASSETS_TMP / "polyhaven"

WORK_DIR = Path("/tmp/latchlight-r3/heroes")
TEX_CACHE_DIR = WORK_DIR / "textures"
RENDERS_DIR = WORK_DIR / "renders"
OUT_INFECTED_DIR = REPO_ROOT / "assets" / "infected"


# ---------------------------------------------------------------------------
# Hero definitions
# ---------------------------------------------------------------------------

HERO_SPECS: list[dict[str, Any]] = [
    {
        "id": "hero_downstairs",
        "prefix": "HeroDownstairs",
        "label": "Older Night-Shift Facility Custodian (Downstairs)",
        "out_glb": str(OUT_INFECTED_DIR / "hero_downstairs.glb"),
        "macro": {
            "gender": 1.0,
            "age": 0.78,
            "muscle": 0.36,
            "weight": 0.28,
            "proportions": 0.44,
            "height": 0.56,  # ~1.76m
            "race": {"african": 0.04, "asian": 0.06, "caucasian": 0.90},
        },
        "morphs": [
            ("cheek/l-cheek-volume-decr.target.gz", 0.65),
            ("cheek/r-cheek-volume-decr.target.gz", 0.65),
            ("cheek/l-cheek-inner-decr.target.gz", 0.55),
            ("cheek/r-cheek-inner-decr.target.gz", 0.55),
            ("cheek/l-cheek-bones-incr.target.gz", 0.55),
            ("cheek/r-cheek-bones-incr.target.gz", 0.55),
            ("eyes/l-eye-bag-incr.target.gz", 0.62),
            ("eyes/r-eye-bag-incr.target.gz", 0.62),
            ("eyes/l-eye-push1-in.target.gz", 0.30),
            ("eyes/r-eye-push1-in.target.gz", 0.30),
            ("eyes/l-eye-eyefold-down.target.gz", 0.35),
            ("eyes/r-eye-eyefold-down.target.gz", 0.35),
            ("expression/units/caucasian/eye-left-closure.target.gz", 0.16),
            ("expression/units/caucasian/eye-right-closure.target.gz", 0.12),
            ("expression/units/caucasian/eyebrows-left-inner-up.target.gz", 0.35),
            ("expression/units/caucasian/eyebrows-right-down.target.gz", 0.28),
            ("expression/units/caucasian/mouth-open.target.gz", 0.34),
            ("expression/units/caucasian/mouth-depression.target.gz", 0.26),
            ("expression/units/caucasian/neck-platysma.target.gz", 0.45),
            ("chin/chin-jaw-drop-incr.target.gz", 0.22),
            ("head/head-age-incr.target.gz", 0.52),
            ("head/head-fat-decr.target.gz", 0.55),
            ("neck/neck-trans-forward.target.gz", 0.52),
        ],
        "skin_tex": str(
            MPFB_USER_DATA
            / "skins"
            / "jartur69_old_slavic_male_with_genitals_and_beard"
            / "Jartur_old_Slavic_Male_with_Genitals_and_beard_lsdif.png"
        ),
        "skin_grade": {
            "sat": 0.66,
            "val": 0.78,
            "pallor_tint": (0.86, 0.90, 0.88),
            "bruise_strength": 0.58,
            "vein_strength": 0.26,
            "blood_lip_side": 1.0,  # +X (left lip corner)
            "blood_strength": 0.72,
            "sweat_min": 0.25,
            "sweat_max": 0.76,
            "pore_bump": 0.30,
        },
        "eye_grade": {
            "iris_tint": (0.48, 0.34, 0.20),
            "cloudiness": 0.28,
            "sclera_bloodshot": 0.42,
        },
        "outfit_mhclo": str(MPFB_USER_DATA / "clothes" / "male_casualsuit01" / "male_casualsuit01.mhclo"),
        "outfit_style": {
            "name": "Outfit",
            "polyhaven_fabric": "denim_fabric_04",
            "fabric_uv_scale": 5.5,
            "fabric_normal_strength": 0.45,
            "color_tint": (0.58, 0.64, 0.70),  # weathered slate-navy work shirt & dark charcoal trousers
            "sat": 0.48,
            "val": 0.62,
            "grime_strength": 0.68,
            "blood_zones": [
                # Collar edge smear + right forearm cuff + left thigh wipe
                ((0.06, -0.07, 1.38), 0.11, 0.55),
                ((-0.34, -0.09, 1.05), 0.14, 0.48),
                ((0.12, -0.09, 0.74), 0.16, 0.40),
            ],
            "fold_amp": 0.0042,
            "rough_min": 0.72,
            "rough_max": 0.94,
        },
        "footwear_mhclo": str(
            MPFB_USER_DATA / "clothes" / "toigo_ankle_boots_male" / "toigo_ankle_boots_male.mhclo"
        ),
        "footwear_style": {
            "name": "Boots",
            "polyhaven_fabric": "brown_leather",
            "fabric_uv_scale": 4.0,
            "color_tint": (0.34, 0.26, 0.20),
            "sat": 0.45,
            "val": 0.50,
            "grime_strength": 0.78,
            "rough_min": 0.52,
            "rough_max": 0.88,
        },
        "hair_mhclo": str(MPFB_USER_DATA / "hair" / "short01" / "short01.mhclo"),
        "hair_color": (0.14, 0.13, 0.12),  # damp thinning salt-and-pepper grey-brown
        "hair_rough": 0.84,
        "eyebrow_mhclo": str(MPFB_USER_DATA / "eyebrows" / "eyebrow008" / "eyebrow008.mhclo"),
        "eyebrow_color": (0.11, 0.10, 0.09),
    },
    {
        "id": "hero_upstairs",
        "prefix": "HeroUpstairs",
        "label": "Gaunt Night-Duty Staffer / Technician (Upstairs)",
        "out_glb": str(OUT_INFECTED_DIR / "hero_upstairs.glb"),
        "macro": {
            "gender": 1.0,
            "age": 0.66,
            "muscle": 0.24,
            "weight": 0.20,
            "proportions": 0.58,
            "height": 0.74,  # ~1.84m noticeably taller & gaunter than Hero 1
            "race": {"african": 0.02, "asian": 0.46, "caucasian": 0.52},
        },
        "morphs": [
            ("head/head-rectangular.target.gz", 0.35),
            ("head/head-scale-horiz-decr.target.gz", 0.28),
            ("head/head-age-incr.target.gz", 0.42),
            ("head/head-fat-decr.target.gz", 0.65),
            ("chin/chin-height-incr.target.gz", 0.30),
            ("chin/chin-width-decr.target.gz", 0.28),
            ("chin/chin-jaw-drop-incr.target.gz", 0.18),
            ("cheek/l-cheek-volume-decr.target.gz", 0.75),
            ("cheek/r-cheek-volume-decr.target.gz", 0.75),
            ("cheek/l-cheek-inner-decr.target.gz", 0.65),
            ("cheek/r-cheek-inner-decr.target.gz", 0.65),
            ("cheek/l-cheek-bones-incr.target.gz", 0.68),
            ("cheek/r-cheek-bones-incr.target.gz", 0.68),
            ("eyes/l-eye-bag-incr.target.gz", 0.55),
            ("eyes/r-eye-bag-incr.target.gz", 0.55),
            ("eyes/l-eye-push1-in.target.gz", 0.35),
            ("eyes/r-eye-push1-in.target.gz", 0.35),
            ("eyes/l-eye-eyefold-down.target.gz", 0.32),
            ("eyes/r-eye-eyefold-down.target.gz", 0.32),
            ("expression/units/caucasian/eye-left-closure.target.gz", 0.14),
            ("expression/units/caucasian/eye-right-closure.target.gz", 0.19),
            ("expression/units/caucasian/eyebrows-right-inner-up.target.gz", 0.36),
            ("expression/units/caucasian/eyebrows-left-down.target.gz", 0.30),
            ("expression/units/caucasian/mouth-open.target.gz", 0.34),
            ("expression/units/caucasian/mouth-depression.target.gz", 0.32),
            ("expression/units/caucasian/neck-platysma.target.gz", 0.50),
            ("neck/neck-trans-forward.target.gz", 0.46),
        ],
        "skin_tex": str(
            MPFB_USER_DATA
            / "skins"
            / "onlytheghosts_old_eurasian_male"
            / "old_eurasian_male_diffuse.png"
        ),
        "skin_grade": {
            "sat": 0.58,
            "val": 0.74,
            "pallor_tint": (0.85, 0.87, 0.82),  # distinct sallow-ash cold tone vs Hero 1
            "bruise_strength": 0.64,
            "vein_strength": 0.30,
            "blood_lip_side": -1.0,  # -X (right lip corner)
            "blood_strength": 0.68,
            "sweat_min": 0.24,
            "sweat_max": 0.78,
            "pore_bump": 0.32,
        },
        "eye_grade": {
            "iris_tint": (0.28, 0.22, 0.16),  # darker clouded brown iris
            "cloudiness": 0.34,
            "sclera_bloodshot": 0.46,
        },
        "outfit_mhclo": str(MPFB_USER_DATA / "clothes" / "male_elegantsuit01" / "male_elegantsuit01.mhclo"),
        "outfit_style": {
            "name": "Suit",
            "polyhaven_fabric": "cotton_jersey",
            "fabric_uv_scale": 9.5,
            "fabric_normal_strength": 0.72,
            "fabric_albedo_blend": 0.58,
            "color_tint": (0.86, 0.85, 0.80),  # dark weathered charcoal-slate institutional jacket over stained shirt + wool trousers
            "sat": 0.44,
            "val": 0.96,
            "grime_strength": 0.70,
            "blood_zones": [
                # Shirt collar & tie stain + left lapel smear + cuff
                ((-0.02, -0.10, 1.40), 0.12, 0.72),
                ((0.09, -0.11, 1.30), 0.11, 0.54),
                ((0.36, -0.10, 1.07), 0.13, 0.48),
            ],
            "fold_amp": 0.0055,
            "rough_min": 0.66,
            "rough_max": 0.95,
        },
        "footwear_mhclo": str(MPFB_USER_DATA / "clothes" / "shoes03" / "shoes03.mhclo"),
        "footwear_style": {
            "name": "Shoes",
            "polyhaven_fabric": "brown_leather",
            "fabric_uv_scale": 4.5,
            "color_tint": (0.28, 0.25, 0.23),  # worn scuffed dark charcoal-espresso institutional leather shoes
            "sat": 0.26,
            "val": 0.54,
            "grime_strength": 0.72,
            "rough_min": 0.48,
            "rough_max": 0.86,
        },
        "hair_mhclo": str(MPFB_USER_DATA / "hair" / "short04" / "short04.mhclo"),
        "hair_color": (0.10, 0.095, 0.09),  # damp thinning side-parted dark ash hair (no bangs shadow band)
        "hair_rough": 0.82,
        "eyebrow_mhclo": str(MPFB_USER_DATA / "eyebrows" / "eyebrow001" / "eyebrow001.mhclo"),
        "eyebrow_color": (0.09, 0.085, 0.08),
    },
]


# ---------------------------------------------------------------------------
# Cycles & Baking Helpers
# ---------------------------------------------------------------------------

def configure_cycles(samples: int = 32, use_gpu: bool = True) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 2
    scene.cycles.transparent_max_bounces = 8

    # Enable Metal GPU on Apple Silicon
    if use_gpu:
        try:
            prefs = bpy.context.preferences.addons["cycles"].preferences
            prefs.compute_device_type = "METAL"
            prefs.get_devices()
            gpu_found = False
            for d in prefs.devices:
                if d.type == "METAL":
                    d.use = True
                    gpu_found = True
                else:
                    d.use = False
            scene.cycles.device = "GPU" if gpu_found else "CPU"
        except Exception:
            scene.cycles.device = "CPU"
    else:
        scene.cycles.device = "CPU"


def _load_image(path: str, colorspace: str = "sRGB") -> bpy.types.Image:
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def bake_material_maps(
    obj: bpy.types.Object,
    out_dir: Path,
    base_name: str,
    size: int = 2048,
    albedo_samples: int = 16,
) -> dict[str, Path]:
    """Bake object's active shader node tree to clean Albedo, Roughness, and Normal PNGs."""
    out_dir.mkdir(parents=True, exist_ok=True)
    albedo_path = out_dir / f"{base_name}_albedo.png"
    rough_path = out_dir / f"{base_name}_roughness.png"
    normal_path = out_dir / f"{base_name}_normal.png"

    mat = obj.data.materials[0]
    nt = mat.node_tree

    # Ensure only target object is selected and active
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    scene = bpy.context.scene
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.use_clear = True
    scene.render.bake.use_selected_to_active = False

    def _run_bake(bake_type: str, dst_path: Path, colorspace: str, samples: int, pass_filter=None):
        scene.cycles.samples = samples
        scene.cycles.use_denoising = False
        img = bpy.data.images.new(f"bake_{base_name}_{bake_type}", width=size, height=size, alpha=False)
        img.colorspace_settings.name = colorspace

        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        for n in nt.nodes:
            n.select = False
        tex_node.select = True
        nt.nodes.active = tex_node

        kwargs: dict[str, Any] = {"type": bake_type}
        if pass_filter is not None:
            kwargs["pass_filter"] = pass_filter
        if bake_type == "NORMAL":
            scene.render.bake.normal_space = "TANGENT"
            scene.render.bake.normal_r = "POS_X"
            scene.render.bake.normal_g = "POS_Y"
            scene.render.bake.normal_b = "POS_Z"

        bpy.ops.object.bake(**kwargs)
        img.filepath_raw = str(dst_path)
        img.file_format = "PNG"
        img.save()

        nt.nodes.remove(tex_node)
        bpy.data.images.remove(img)

    # 1. Albedo (Diffuse Color only - evaluates AO & procedural grime cleanly)
    _run_bake("DIFFUSE", albedo_path, "sRGB", albedo_samples, pass_filter={"COLOR"})
    # 2. Roughness
    _run_bake("ROUGHNESS", rough_path, "Non-Color", 4)
    # 3. Normal (OpenGL +Y tangent space)
    _run_bake("NORMAL", normal_path, "Non-Color", 4)

    return {"albedo": albedo_path, "roughness": rough_path, "normal": normal_path}


def assign_baked_pbr_material(
    obj: bpy.types.Object,
    mat_name: str,
    maps: dict[str, Path],
    normal_strength: float = 1.0,
    specular_ior: float = 0.45,
) -> bpy.types.Material:
    """Replace complex bake shader with a clean glTF-native Principled BSDF."""
    mat = bpy.data.materials.new(name=mat_name)
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular_ior
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Albedo
    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = _load_image(str(maps["albedo"]), "sRGB")
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    # Roughness
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = _load_image(str(maps["roughness"]), "Non-Color")
    nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    # Normal
    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = _load_image(str(maps["normal"]), "Non-Color")
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return mat


# ---------------------------------------------------------------------------
# Procedural + Photographic Shader Graphs (for 2K Baking)
# ---------------------------------------------------------------------------

def build_horror_skin_bake_material(
    obj: bpy.types.Object,
    skin_tex_path: str,
    grade: dict[str, Any],
    eye_centers: tuple[tuple[float, float, float], tuple[float, float, float]],
    mouth_center: tuple[float, float, float],
    hand_centers: tuple[tuple[float, float, float], tuple[float, float, float]],
) -> bpy.types.Material:
    """Build layered photorealistic infected skin shader from real MakeHuman photo skin."""
    mat = bpy.data.materials.new(name=f"{obj.name}_SkinBake")
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    # 1. Base photographic skin texture -> cold venous pallor grading
    img_skin = nt.nodes.new("ShaderNodeTexImage")
    img_skin.image = _load_image(skin_tex_path, "sRGB")
    nt.links.new(tex_coord.outputs["UV"], img_skin.inputs["Vector"])

    hsv = nt.nodes.new("ShaderNodeHueSaturation")
    hsv.inputs["Hue"].default_value = 0.505
    hsv.inputs["Saturation"].default_value = grade["sat"]
    hsv.inputs["Value"].default_value = grade["val"]
    nt.links.new(img_skin.outputs["Color"], hsv.inputs["Color"])

    # Multiply with subtle cold olive-venous pallor tint
    tint = nt.nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs["Factor"].default_value = 0.65
    tint.inputs[7].default_value = (*grade["pallor_tint"], 1.0)
    nt.links.new(hsv.outputs["Color"], tint.inputs[6])

    # Cycles AO (only_local=True so hair cards & clothes NEVER cast jagged shadows into skin albedo!)
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.only_local = True
    ao.inputs["Distance"].default_value = 0.075
    nt.links.new(tint.outputs[2], ao.inputs["Color"])

    ao_ramp = nt.nodes.new("ShaderNodeValToRGB")
    ao_ramp.color_ramp.elements[0].position = 0.15
    ao_ramp.color_ramp.elements[0].color = (0.38, 0.34, 0.36, 1.0)
    ao_ramp.color_ramp.elements[1].position = 0.90
    ao_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(ao.outputs["AO"], ao_ramp.inputs["Fac"])

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MULTIPLY"
    mix_ao.inputs["Factor"].default_value = 0.72
    nt.links.new(tint.outputs[2], mix_ao.inputs[6])
    nt.links.new(ao_ramp.outputs["Color"], mix_ao.inputs[7])

    # Helper to create 3D spherical distance mask in Object coordinates
    def _sphere_mask(center: tuple[float, float, float], radius: float, softness: float = 0.45):
        vdist = nt.nodes.new("ShaderNodeVectorMath")
        vdist.operation = "DISTANCE"
        vdist.inputs[1].default_value = center
        nt.links.new(tex_coord.outputs["Object"], vdist.inputs[0])

        mr = nt.nodes.new("ShaderNodeMapRange")
        mr.clamp = True
        mr.inputs["From Min"].default_value = radius * (1.0 - softness)
        mr.inputs["From Max"].default_value = radius
        mr.inputs["To Min"].default_value = 1.0
        mr.inputs["To Max"].default_value = 0.0
        nt.links.new(vdist.outputs["Value"], mr.inputs["Value"])
        return mr.outputs["Result"]

    # 2. Dark periorbital eye-socket bruising
    m_eye_l = _sphere_mask(eye_centers[0], 0.044, 0.70)
    m_eye_r = _sphere_mask(eye_centers[1], 0.044, 0.70)
    eye_max = nt.nodes.new("ShaderNodeMath")
    eye_max.operation = "MAXIMUM"
    nt.links.new(m_eye_l, eye_max.inputs[0])
    nt.links.new(m_eye_r, eye_max.inputs[1])

    bruise_noise = nt.nodes.new("ShaderNodeTexNoise")
    bruise_noise.inputs["Scale"].default_value = 28.0
    bruise_noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tex_coord.outputs["Object"], bruise_noise.inputs["Vector"])

    bruise_fac = nt.nodes.new("ShaderNodeMath")
    bruise_fac.operation = "MULTIPLY"
    nt.links.new(eye_max.outputs["Value"], bruise_fac.inputs[0])
    nt.links.new(bruise_noise.outputs["Fac"], bruise_fac.inputs[1])

    bruise_scale = nt.nodes.new("ShaderNodeMath")
    bruise_scale.operation = "MULTIPLY"
    bruise_scale.inputs[1].default_value = grade["bruise_strength"]
    nt.links.new(bruise_fac.outputs["Value"], bruise_scale.inputs[0])

    mix_bruise = nt.nodes.new("ShaderNodeMix")
    mix_bruise.data_type = "RGBA"
    mix_bruise.blend_type = "MULTIPLY"
    mix_bruise.inputs[7].default_value = (0.28, 0.22, 0.27, 1.0)
    nt.links.new(bruise_scale.outputs["Value"], mix_bruise.inputs["Factor"])
    nt.links.new(mix_ao.outputs[2], mix_bruise.inputs[6])

    # 3. Faint subdermal vascular mottling (temples/neck/hands via Voronoi distance-to-edge)
    vein_vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vein_vor.feature = "DISTANCE_TO_EDGE"
    vein_vor.inputs["Scale"].default_value = 34.0
    nt.links.new(tex_coord.outputs["Object"], vein_vor.inputs["Vector"])

    vein_ramp = nt.nodes.new("ShaderNodeValToRGB")
    vein_ramp.color_ramp.elements[0].position = 0.0
    vein_ramp.color_ramp.elements[0].color = (1.0, 1.0, 1.0, 1.0)
    vein_ramp.color_ramp.elements[1].position = 0.065
    vein_ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)
    nt.links.new(vein_vor.outputs["Distance"], vein_ramp.inputs["Fac"])

    vein_patch = nt.nodes.new("ShaderNodeTexNoise")
    vein_patch.inputs["Scale"].default_value = 7.0
    vein_patch.inputs["Detail"].default_value = 4.0
    nt.links.new(tex_coord.outputs["Object"], vein_patch.inputs["Vector"])

    vein_mask = nt.nodes.new("ShaderNodeMath")
    vein_mask.operation = "MULTIPLY"
    nt.links.new(vein_ramp.outputs["Color"], vein_mask.inputs[0])
    nt.links.new(vein_patch.outputs["Fac"], vein_mask.inputs[1])

    vein_amt = nt.nodes.new("ShaderNodeMath")
    vein_amt.operation = "MULTIPLY"
    vein_amt.inputs[1].default_value = grade["vein_strength"]
    nt.links.new(vein_mask.outputs["Value"], vein_amt.inputs[0])

    mix_vein = nt.nodes.new("ShaderNodeMix")
    mix_vein.data_type = "RGBA"
    mix_vein.blend_type = "MIX"
    mix_vein.inputs[7].default_value = (0.14, 0.16, 0.22, 1.0)
    nt.links.new(vein_amt.outputs["Value"], mix_vein.inputs["Factor"])
    nt.links.new(mix_bruise.outputs[2], mix_vein.inputs[6])

    # 4. Restrained dark coagulated dried blood (#1e0505 - NEVER bright red ketchup!)
    # Tight masks: one lip-corner/chin trickle + knuckles/fingers
    lip_x = 0.022 * grade["blood_lip_side"]
    lip_spot = (mouth_center[0] + lip_x, mouth_center[1] - 0.008, mouth_center[2] - 0.018)
    m_lip = _sphere_mask(lip_spot, 0.036, 0.75)
    m_hand_l = _sphere_mask(hand_centers[0], 0.095, 0.65)
    m_hand_r = _sphere_mask(hand_centers[1], 0.095, 0.65)

    h_max = nt.nodes.new("ShaderNodeMath")
    h_max.operation = "MAXIMUM"
    nt.links.new(m_hand_l, h_max.inputs[0])
    nt.links.new(m_hand_r, h_max.inputs[1])

    h_scale = nt.nodes.new("ShaderNodeMath")
    h_scale.operation = "MULTIPLY"
    h_scale.inputs[1].default_value = 0.75
    nt.links.new(h_max.outputs["Value"], h_scale.inputs[0])

    b_zone = nt.nodes.new("ShaderNodeMath")
    b_zone.operation = "MAXIMUM"
    nt.links.new(m_lip, b_zone.inputs[0])
    nt.links.new(h_scale.outputs["Value"], b_zone.inputs[1])

    b_noise = nt.nodes.new("ShaderNodeTexNoise")
    b_noise.inputs["Scale"].default_value = 46.0
    b_noise.inputs["Detail"].default_value = 8.0
    b_noise.inputs["Roughness"].default_value = 0.65
    nt.links.new(tex_coord.outputs["Object"], b_noise.inputs["Vector"])

    b_thresh = nt.nodes.new("ShaderNodeMapRange")
    b_thresh.clamp = True
    b_thresh.inputs["From Min"].default_value = 0.34
    b_thresh.inputs["From Max"].default_value = 0.56
    nt.links.new(b_noise.outputs["Fac"], b_thresh.inputs["Value"])

    b_mul = nt.nodes.new("ShaderNodeMath")
    b_mul.operation = "MULTIPLY"
    nt.links.new(b_zone.outputs["Value"], b_mul.inputs[0])
    nt.links.new(b_thresh.outputs["Result"], b_mul.inputs[1])

    b_final = nt.nodes.new("ShaderNodeMath")
    b_final.operation = "MULTIPLY"
    b_final.inputs[1].default_value = grade["blood_strength"]
    nt.links.new(b_mul.outputs["Value"], b_final.inputs[0])

    mix_blood = nt.nodes.new("ShaderNodeMix")
    mix_blood.data_type = "RGBA"
    mix_blood.blend_type = "MIX"
    # Very dark coagulated dried blood (sRGB ~#220808 -> linear ~(0.017, 0.0022, 0.0022))
    mix_blood.inputs[7].default_value = (0.022, 0.003, 0.003, 1.0)
    nt.links.new(b_final.outputs["Value"], mix_blood.inputs["Factor"])
    nt.links.new(mix_vein.outputs[2], mix_blood.inputs[6])

    nt.links.new(mix_blood.outputs[2], bsdf.inputs["Base Color"])

    # 5. Dual-scale clammy sweat gloss roughness (glossy brow/nose/lips/blood vs dry cheeks)
    brow_center = (
        0.5 * (eye_centers[0][0] + eye_centers[1][0]),
        0.5 * (eye_centers[0][1] + eye_centers[1][1]) - 0.015,
        0.5 * (eye_centers[0][2] + eye_centers[1][2]) + 0.042,
    )
    nose_center = (
        0.5 * (eye_centers[0][0] + eye_centers[1][0]),
        0.5 * (eye_centers[0][1] + eye_centers[1][1]) - 0.032,
        0.5 * (eye_centers[0][2] + eye_centers[1][2]) - 0.020,
    )
    m_brow = _sphere_mask(brow_center, 0.068, 0.65)
    m_nose = _sphere_mask(nose_center, 0.048, 0.65)
    m_mouth_wet = _sphere_mask(mouth_center, 0.038, 0.65)

    tzone_1 = nt.nodes.new("ShaderNodeMath")
    tzone_1.operation = "MAXIMUM"
    nt.links.new(m_brow, tzone_1.inputs[0])
    nt.links.new(m_nose, tzone_1.inputs[1])

    tzone_2 = nt.nodes.new("ShaderNodeMath")
    tzone_2.operation = "MAXIMUM"
    nt.links.new(tzone_1.outputs["Value"], tzone_2.inputs[0])
    nt.links.new(m_mouth_wet, tzone_2.inputs[1])

    tzone_3 = nt.nodes.new("ShaderNodeMath")
    tzone_3.operation = "MAXIMUM"
    nt.links.new(tzone_2.outputs["Value"], tzone_3.inputs[0])
    nt.links.new(b_final.outputs["Value"], tzone_3.inputs[1])

    sweat_noise = nt.nodes.new("ShaderNodeTexNoise")
    sweat_noise.inputs["Scale"].default_value = 32.0
    sweat_noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tex_coord.outputs["Object"], sweat_noise.inputs["Vector"])

    # Combine T-zone sweat with organic noise variation
    sweat_mix = nt.nodes.new("ShaderNodeMix")
    sweat_mix.data_type = "FLOAT"
    sweat_mix.inputs["Factor"].default_value = 0.62
    nt.links.new(sweat_noise.outputs["Fac"], sweat_mix.inputs[2])
    nt.links.new(tzone_3.outputs["Value"], sweat_mix.inputs[3])

    rough_map = nt.nodes.new("ShaderNodeMapRange")
    rough_map.clamp = True
    rough_map.inputs["From Min"].default_value = 0.0
    rough_map.inputs["From Max"].default_value = 1.0
    # Higher sweat value -> lower roughness (clammy gloss)
    rough_map.inputs["To Min"].default_value = grade["sweat_max"]
    rough_map.inputs["To Max"].default_value = grade["sweat_min"]
    nt.links.new(sweat_mix.outputs[0], rough_map.inputs["Value"])
    nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

    # 6. High-frequency skin pores + photographic skin luminance micro-wrinkles -> Normal
    rgb2bw = nt.nodes.new("ShaderNodeRGBToBW")
    nt.links.new(img_skin.outputs["Color"], rgb2bw.inputs["Color"])

    pore_noise = nt.nodes.new("ShaderNodeTexNoise")
    pore_noise.inputs["Scale"].default_value = 260.0
    pore_noise.inputs["Detail"].default_value = 8.0
    pore_noise.inputs["Roughness"].default_value = 0.6
    nt.links.new(tex_coord.outputs["Object"], pore_noise.inputs["Vector"])

    bump_mix = nt.nodes.new("ShaderNodeMix")
    bump_mix.data_type = "FLOAT"
    bump_mix.inputs["Factor"].default_value = 0.35
    nt.links.new(rgb2bw.outputs["Val"], bump_mix.inputs[2])
    nt.links.new(pore_noise.outputs["Fac"], bump_mix.inputs[3])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = grade["pore_bump"]
    bump.inputs["Distance"].default_value = 0.0022
    nt.links.new(bump_mix.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return mat


def build_garment_bake_material(
    obj: bpy.types.Object,
    orig_diffuse: str | None,
    orig_normal: str | None,
    orig_ao: str | None,
    style: dict[str, Any],
) -> bpy.types.Material:
    """Layer MakeHuman garment maps + Poly Haven 2K CC0 fabric/leather PBR + AO grime + dried blood."""
    mat = bpy.data.materials.new(name=f"{obj.name}_GarmentBake")
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    # Tiled UV mapping for Poly Haven micro-weave fabric/leather
    mapping = nt.nodes.new("ShaderNodeMapping")
    uv_s = float(style.get("fabric_uv_scale", 5.0))
    mapping.inputs["Scale"].default_value = (uv_s, uv_s, uv_s)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    ph_id = style["polyhaven_fabric"]
    ph_dir = POLYHAVEN_DIR / ph_id
    ph_diff = str(ph_dir / f"{ph_id}_Diffuse_2k.jpg")
    ph_nor = str(ph_dir / f"{ph_id}_nor_gl_2k.jpg")
    ph_rough = str(ph_dir / f"{ph_id}_Rough_2k.jpg")

    # 1. Base garment albedo from MakeHuman + Poly Haven micro-weave modulation
    if orig_diffuse and os.path.exists(orig_diffuse):
        img_diff = nt.nodes.new("ShaderNodeTexImage")
        img_diff.image = _load_image(orig_diffuse, "sRGB")
        nt.links.new(tex_coord.outputs["UV"], img_diff.inputs["Vector"])
        base_col_out = img_diff.outputs["Color"]
    else:
        rgb = nt.nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = (*style["color_tint"], 1.0)
        base_col_out = rgb.outputs[0]

    # Multiply with original AO map if provided
    if orig_ao and os.path.exists(orig_ao):
        img_ao = nt.nodes.new("ShaderNodeTexImage")
        img_ao.image = _load_image(orig_ao, "Non-Color")
        nt.links.new(tex_coord.outputs["UV"], img_ao.inputs["Vector"])
        m_oao = nt.nodes.new("ShaderNodeMix")
        m_oao.data_type = "RGBA"
        m_oao.blend_type = "MULTIPLY"
        m_oao.inputs["Factor"].default_value = 0.65
        nt.links.new(base_col_out, m_oao.inputs[6])
        nt.links.new(img_ao.outputs["Color"], m_oao.inputs[7])
        base_col_out = m_oao.outputs[2]

    # Desaturate & darken toward grounded night-shift wear
    hsv = nt.nodes.new("ShaderNodeHueSaturation")
    hsv.inputs["Saturation"].default_value = style["sat"]
    hsv.inputs["Value"].default_value = style["val"]
    nt.links.new(base_col_out, hsv.inputs["Color"])

    tint = nt.nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs["Factor"].default_value = 0.62
    tint.inputs[7].default_value = (*style["color_tint"], 1.0)
    nt.links.new(hsv.outputs["Color"], tint.inputs[6])

    # Blend subtle Poly Haven weave albedo variation (overlay/multiply)
    img_ph_d = nt.nodes.new("ShaderNodeTexImage")
    img_ph_d.image = _load_image(ph_diff, "sRGB")
    nt.links.new(mapping.outputs["Vector"], img_ph_d.inputs["Vector"])

    mix_ph_d = nt.nodes.new("ShaderNodeMix")
    mix_ph_d.data_type = "RGBA"
    mix_ph_d.blend_type = "OVERLAY"
    mix_ph_d.inputs["Factor"].default_value = float(style.get("fabric_albedo_blend", 0.32))
    nt.links.new(tint.outputs[2], mix_ph_d.inputs[6])
    nt.links.new(img_ph_d.outputs["Color"], mix_ph_d.inputs[7])

    # 2. Cycles AO dirt/sweat grime in seams, armpits, collar, cuffs, knees, hems
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.only_local = True
    ao.inputs["Distance"].default_value = 0.14
    nt.links.new(mix_ph_d.outputs[2], ao.inputs["Color"])

    grime_noise = nt.nodes.new("ShaderNodeTexNoise")
    grime_noise.inputs["Scale"].default_value = 9.5
    grime_noise.inputs["Detail"].default_value = 8.0
    grime_noise.inputs["Roughness"].default_value = 0.65
    nt.links.new(tex_coord.outputs["Object"], grime_noise.inputs["Vector"])

    # Hem & knee vertical dirt gradient (stronger near bottom & knees)
    sep_xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex_coord.outputs["Object"], sep_xyz.inputs["Vector"])
    low_grad = nt.nodes.new("ShaderNodeMapRange")
    low_grad.clamp = True
    low_grad.inputs["From Min"].default_value = 0.05
    low_grad.inputs["From Max"].default_value = 0.65
    low_grad.inputs["To Min"].default_value = 0.72
    low_grad.inputs["To Max"].default_value = 0.0
    nt.links.new(sep_xyz.outputs["Z"], low_grad.inputs["Value"])

    ao_inv = nt.nodes.new("ShaderNodeMath")
    ao_inv.operation = "SUBTRACT"
    ao_inv.inputs[0].default_value = 1.0
    nt.links.new(ao.outputs["AO"], ao_inv.inputs[1])

    grime_comb = nt.nodes.new("ShaderNodeMath")
    grime_comb.operation = "MAXIMUM"
    nt.links.new(ao_inv.outputs["Value"], grime_comb.inputs[0])
    nt.links.new(low_grad.outputs["Result"], grime_comb.inputs[1])

    grime_mod = nt.nodes.new("ShaderNodeMath")
    grime_mod.operation = "MULTIPLY"
    nt.links.new(grime_comb.outputs["Value"], grime_mod.inputs[0])
    nt.links.new(grime_noise.outputs["Fac"], grime_mod.inputs[1])

    grime_amt = nt.nodes.new("ShaderNodeMath")
    grime_amt.operation = "MULTIPLY"
    grime_amt.inputs[1].default_value = style["grime_strength"]
    nt.links.new(grime_mod.outputs["Value"], grime_amt.inputs[0])

    mix_grime = nt.nodes.new("ShaderNodeMix")
    mix_grime.data_type = "RGBA"
    mix_grime.blend_type = "MIX"
    mix_grime.inputs[7].default_value = (0.045, 0.038, 0.030, 1.0)
    nt.links.new(grime_amt.outputs["Value"], mix_grime.inputs["Factor"])
    nt.links.new(mix_ph_d.outputs[2], mix_grime.inputs[6])

    col_out = mix_grime.outputs[2]

    # 3. Optional restrained dark dried blood smudges (collar edge, cuff, thigh)
    blood_zones = style.get("blood_zones", [])
    if blood_zones:
        b_acc = None
        for center, radius, strength in blood_zones:
            vd = nt.nodes.new("ShaderNodeVectorMath")
            vd.operation = "DISTANCE"
            vd.inputs[1].default_value = center
            nt.links.new(tex_coord.outputs["Object"], vd.inputs[0])

            mr = nt.nodes.new("ShaderNodeMapRange")
            mr.clamp = True
            mr.inputs["From Min"].default_value = radius * 0.25
            mr.inputs["From Max"].default_value = radius
            mr.inputs["To Min"].default_value = strength
            mr.inputs["To Max"].default_value = 0.0
            nt.links.new(vd.outputs["Value"], mr.inputs["Value"])

            if b_acc is None:
                b_acc = mr.outputs["Result"]
            else:
                mx = nt.nodes.new("ShaderNodeMath")
                mx.operation = "MAXIMUM"
                nt.links.new(b_acc, mx.inputs[0])
                nt.links.new(mr.outputs["Result"], mx.inputs[1])
                b_acc = mx.outputs["Value"]

        bn = nt.nodes.new("ShaderNodeTexNoise")
        bn.inputs["Scale"].default_value = 22.0
        bn.inputs["Detail"].default_value = 7.0
        bn.inputs["Roughness"].default_value = 0.65
        nt.links.new(tex_coord.outputs["Object"], bn.inputs["Vector"])

        br = nt.nodes.new("ShaderNodeMapRange")
        br.clamp = True
        br.inputs["From Min"].default_value = 0.42
        br.inputs["From Max"].default_value = 0.70
        nt.links.new(bn.outputs["Fac"], br.inputs["Value"])

        bmul = nt.nodes.new("ShaderNodeMath")
        bmul.operation = "MULTIPLY"
        nt.links.new(b_acc, bmul.inputs[0])
        nt.links.new(br.outputs["Result"], bmul.inputs[1])

        mix_b = nt.nodes.new("ShaderNodeMix")
        mix_b.data_type = "RGBA"
        mix_b.blend_type = "MIX"
        mix_b.inputs[7].default_value = (0.020, 0.003, 0.003, 1.0)
        nt.links.new(bmul.outputs["Value"], mix_b.inputs["Factor"])
        nt.links.new(col_out, mix_b.inputs[6])
        col_out = mix_b.outputs[2]

    nt.links.new(col_out, bsdf.inputs["Base Color"])

    # 4. Roughness from Poly Haven fabric/leather + grime matte-shift
    img_ph_r = nt.nodes.new("ShaderNodeTexImage")
    img_ph_r.image = _load_image(ph_rough, "Non-Color")
    nt.links.new(mapping.outputs["Vector"], img_ph_r.inputs["Vector"])

    rmap = nt.nodes.new("ShaderNodeMapRange")
    rmap.clamp = True
    rmap.inputs["From Min"].default_value = 0.0
    rmap.inputs["From Max"].default_value = 1.0
    rmap.inputs["To Min"].default_value = style["rough_min"]
    rmap.inputs["To Max"].default_value = style["rough_max"]
    nt.links.new(img_ph_r.outputs["Color"], rmap.inputs["Value"])
    nt.links.new(rmap.outputs["Result"], bsdf.inputs["Roughness"])

    # 5. Combined Normal: MakeHuman garment fold normal + Poly Haven micro-weave normal
    img_ph_n = nt.nodes.new("ShaderNodeTexImage")
    img_ph_n.image = _load_image(ph_nor, "Non-Color")
    nt.links.new(mapping.outputs["Vector"], img_ph_n.inputs["Vector"])

    if orig_normal and os.path.exists(orig_normal):
        img_on = nt.nodes.new("ShaderNodeTexImage")
        img_on.image = _load_image(orig_normal, "Non-Color")
        nt.links.new(tex_coord.outputs["UV"], img_on.inputs["Vector"])

        # Reoriented / linear normal detail blend in tangent space
        n_mix = nt.nodes.new("ShaderNodeMix")
        n_mix.data_type = "RGBA"
        n_mix.blend_type = "MIX"
        n_mix.inputs["Factor"].default_value = float(style.get("fabric_normal_strength", 0.45))
        nt.links.new(img_on.outputs["Color"], n_mix.inputs[6])
        nt.links.new(img_ph_n.outputs["Color"], n_mix.inputs[7])
        nor_src = n_mix.outputs[2]
    else:
        nor_src = img_ph_n.outputs["Color"]

    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(nor_src, nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return mat


# ---------------------------------------------------------------------------
# Eyes, Teeth, Tongue, Hair, Eyebrows Refinement
# ---------------------------------------------------------------------------

def refine_eyes_mesh_and_material(
    eyes_obj: bpy.types.Object,
    eye_grade: dict[str, Any],
    out_dir: Path,
    prefix: str,
) -> None:
    """Strip outer alpha-cornea shells from MPFB2 high-poly eyes & grade crisp glossy eyeballs.

    Keeping only the two 276-vert inner eyeballs with outward normals and a wet glossy
    coat (roughness=0.04, coat=1.0) eliminates alpha-sorting milky cornea glitches in both
    Cycles and Three.js WebGPU while producing razor-sharp bodycam LED specular catchlights.
    """
    bm = bmesh.new()
    bm.from_mesh(eyes_obj.data)
    bm.verts.ensure_lookup_table()

    # Partition into connected islands and delete the 2 smaller-vert-count outer cornea shells (256 verts)
    visited: set[int] = set()
    islands: list[list[bmesh.types.BMVert]] = []
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        comp = []
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    stack.append(o)
        islands.append(comp)

    if len(islands) == 4:
        # Outer cornea shells extend further in -Y (min y is smaller) and have 256 verts vs 276
        islands_sorted = sorted(islands, key=lambda c: len(c))
        to_delete = islands_sorted[:2]
        for comp in to_delete:
            bmesh.ops.delete(bm, geom=comp, context="VERTS")

    # Recalculate normals strictly outward
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(eyes_obj.data)
    bm.free()
    eyes_obj.data.update()

    # Load MakeHuman brown_eye.png and grade pixel-exact bloodshot sclera + dark clouded iris
    src_eye_tex = None
    if eyes_obj.data.materials and eyes_obj.data.materials[0].node_tree:
        for n in eyes_obj.data.materials[0].node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                src_eye_tex = bpy.path.abspath(n.image.filepath)
                break

    if not src_eye_tex or not os.path.exists(src_eye_tex):
        src_eye_tex = str(MPFB_USER_DATA / "eyes" / "materials" / "brown_eye.png")

    img = bpy.data.images.load(src_eye_tex)
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)

    # In MakeHuman brown_eye.png, the iris is centered at (0.5, 0.5) in UV space
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx = (xx / w) - 0.5
    dy = (yy / h) - 0.5
    rad = np.sqrt(dx * dx + dy * dy)

    rgb = px[:, :, :3].copy()

    # Sclera region (outer ring, bright pixels): pale off-white with subtle dark bloodshot veins
    sclera_mask = np.clip((rad - 0.165) / 0.04, 0.0, 1.0)
    # Generate fine radial capillaries in sclera
    ang = np.arctan2(dy, dx)
    vein = np.sin(ang * 19.0 + rad * 42.0) * np.sin(ang * 11.0 - rad * 28.0)
    vein = np.clip((vein - 0.55) / 0.45, 0.0, 1.0) * np.clip((rad - 0.17) / 0.12, 0.0, 1.0)
    bs = float(eye_grade["sclera_bloodshot"])

    # Darken sclera slightly (never glowing neon white!) + warm off-white + red capillary tint
    sclera_rgb = rgb * np.array([0.74, 0.71, 0.66], dtype=np.float32)
    sclera_rgb[:, :, 0] = np.clip(sclera_rgb[:, :, 0] + vein * 0.14 * bs, 0.0, 1.0)
    sclera_rgb[:, :, 1] = np.clip(sclera_rgb[:, :, 1] - vein * 0.18 * bs, 0.0, 1.0)
    sclera_rgb[:, :, 2] = np.clip(sclera_rgb[:, :, 2] - vein * 0.20 * bs, 0.0, 1.0)

    # Iris region (0.065..0.165): dark clouded amber-brown with subtle milky cataract glaze
    iris_tint = np.array(eye_grade["iris_tint"], dtype=np.float32)
    cloud = float(eye_grade["cloudiness"])
    iris_rgb = rgb * iris_tint * 1.15
    # Milky cataract haze near outer iris edge
    cataract = np.clip(1.0 - np.abs(rad - 0.12) / 0.055, 0.0, 1.0) * cloud * 0.28
    iris_rgb = iris_rgb * (1.0 - cataract[:, :, None]) + np.array([0.46, 0.44, 0.40]) * cataract[:, :, None]
    # Dark limbal ring around iris border
    limbal = np.clip(1.0 - np.abs(rad - 0.162) / 0.015, 0.0, 1.0)
    iris_rgb *= (1.0 - 0.55 * limbal[:, :, None])

    # Crisp dark pupil in center (rad < 0.062)
    pupil_mask = np.clip((0.064 - rad) / 0.010, 0.0, 1.0)

    final_rgb = iris_rgb * (1.0 - sclera_mask[:, :, None]) + sclera_rgb * sclera_mask[:, :, None]
    final_rgb = final_rgb * (1.0 - pupil_mask[:, :, None]) + np.array([0.008, 0.007, 0.008]) * pupil_mask[:, :, None]

    out_dir.mkdir(parents=True, exist_ok=True)
    eye_tex_path = out_dir / f"{prefix}_eyes_albedo.png"
    out_px = np.ones((h, w, 4), dtype=np.float32)
    out_px[:, :, :3] = np.clip(final_rgb, 0.0, 1.0)
    out_img = bpy.data.images.new(f"{prefix}_eyes_graded", w, h, alpha=False)
    out_img.pixels[:] = out_px.ravel()
    out_img.filepath_raw = str(eye_tex_path)
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(img)
    bpy.data.images.remove(out_img)

    # Clean opaque wet corneal material
    mat = bpy.data.materials.new(name=f"{prefix}_Eyes")
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.04
    bsdf.inputs["Metallic"].default_value = 0.0
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.42
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = _load_image(str(eye_tex_path), "sRGB")
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    eyes_obj.data.materials.clear()
    eyes_obj.data.materials.append(mat)


def refine_teeth_and_tongue(
    teeth_obj: bpy.types.Object,
    tongue_obj: bpy.types.Object,
    out_dir: Path,
    prefix: str,
) -> None:
    """Create grounded, opaque, aged/stained teeth and moist tongue materials."""
    # Teeth: darken & yellow-stain MakeHuman teeth texture, opaque glossy enamel
    src_teeth = None
    if teeth_obj.data.materials and teeth_obj.data.materials[0].node_tree:
        for n in teeth_obj.data.materials[0].node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                src_teeth = bpy.path.abspath(n.image.filepath)
                break

    mat_t = bpy.data.materials.new(name=f"{prefix}_Teeth")
    nt = mat_t.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.24
    bsdf.inputs["Metallic"].default_value = 0.0
    if src_teeth and os.path.exists(src_teeth):
        img = bpy.data.images.load(src_teeth)
        w, h = img.size
        px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
        # Age/stain enamel slightly yellowish-brown + darkened gums
        px[:, :, 0] = np.clip(px[:, :, 0] * 0.62, 0.0, 1.0)
        px[:, :, 1] = np.clip(px[:, :, 1] * 0.56, 0.0, 1.0)
        px[:, :, 2] = np.clip(px[:, :, 2] * 0.44, 0.0, 1.0)
        px[:, :, 3] = 1.0
        teeth_p = out_dir / f"{prefix}_teeth_albedo.png"
        oi = bpy.data.images.new(f"{prefix}_teeth_img", w, h, alpha=False)
        oi.pixels[:] = px.ravel()
        oi.filepath_raw = str(teeth_p)
        oi.file_format = "PNG"
        oi.save()
        bpy.data.images.remove(img)
        bpy.data.images.remove(oi)
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = _load_image(str(teeth_p), "sRGB")
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (0.45, 0.40, 0.30, 1.0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    teeth_obj.data.materials.clear()
    teeth_obj.data.materials.append(mat_t)

    # Tongue: dark moist brownish-crimson opaque material
    mat_tg = bpy.data.materials.new(name=f"{prefix}_Tongue")
    nt2 = mat_tg.node_tree
    nt2.nodes.clear()
    out2 = nt2.nodes.new("ShaderNodeOutputMaterial")
    bsdf2 = nt2.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf2.inputs["Base Color"].default_value = (0.14, 0.045, 0.042, 1.0)
    bsdf2.inputs["Roughness"].default_value = 0.28
    bsdf2.inputs["Metallic"].default_value = 0.0
    nt2.links.new(bsdf2.outputs["BSDF"], out2.inputs["Surface"])
    tongue_obj.data.materials.clear()
    tongue_obj.data.materials.append(mat_tg)


def refine_alpha_card_material(
    obj: bpy.types.Object,
    mat_name: str,
    tint_rgb: tuple[float, float, float],
    roughness: float,
    out_dir: Path,
    soften_alpha: bool = True,
) -> None:
    """Create matte-damp photorealistic hair or eyebrow material with strand normal map."""
    src_tex = None
    if obj.data.materials and obj.data.materials[0].node_tree:
        for n in obj.data.materials[0].node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                src_tex = bpy.path.abspath(n.image.filepath)
                break

    out_dir.mkdir(parents=True, exist_ok=True)
    baked_rgba = out_dir / f"{mat_name}_rgba.png"
    baked_nor = out_dir / f"{mat_name}_normal.png"

    if src_tex and os.path.exists(src_tex):
        img = bpy.data.images.load(src_tex)
        w, h = img.size
        px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
        # Preserve strand luminance variation while recoloring to realistic dark damp tone
        lum = 0.299 * px[:, :, 0] + 0.587 * px[:, :, 1] + 0.114 * px[:, :, 2]
        valid = px[:, :, 3] > 0.1
        p85 = float(np.percentile(lum[valid], 85)) if np.any(valid) else 0.7
        lum_norm = np.clip(lum / max(0.25, p85), 0.15, 1.30)
        out_px = np.zeros_like(px)
        out_px[:, :, 0] = np.clip(tint_rgb[0] * lum_norm, 0.0, 1.0)
        out_px[:, :, 1] = np.clip(tint_rgb[1] * lum_norm, 0.0, 1.0)
        out_px[:, :, 2] = np.clip(tint_rgb[2] * lum_norm, 0.0, 1.0)
        alpha = px[:, :, 3]
        if soften_alpha:
            # Crisp wispy strands: suppress muddy low-alpha ghost fringes (<0.22) so no flat forehead shadow bar
            alpha = np.clip((alpha - 0.18) / 0.82, 0.0, 1.0)
        out_px[:, :, 3] = alpha

        oi = bpy.data.images.new(f"{mat_name}_img", w, h, alpha=True)
        oi.pixels[:] = out_px.ravel()
        oi.filepath_raw = str(baked_rgba)
        oi.file_format = "PNG"
        oi.save()

        # Generate tangent-space hair-strand micro-normal map from strand luminance so scalp/cards never look plastic
        gx = np.roll(lum_norm, -1, axis=1) - np.roll(lum_norm, 1, axis=1)
        gy = np.roll(lum_norm, -1, axis=0) - np.roll(lum_norm, 1, axis=0)
        strength = 2.6 if soften_alpha else 1.4
        nx = -gx * strength
        ny = -gy * strength
        nz = np.ones_like(nx)
        nlen = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
        nor_px = np.ones((h, w, 4), dtype=np.float32)
        nor_px[:, :, 0] = np.clip(0.5 + 0.5 * (nx / nlen), 0.0, 1.0)
        nor_px[:, :, 1] = np.clip(0.5 + 0.5 * (ny / nlen), 0.0, 1.0)
        nor_px[:, :, 2] = np.clip(0.5 + 0.5 * (nz / nlen), 0.0, 1.0)
        ni = bpy.data.images.new(f"{mat_name}_nor_img", w, h, alpha=False)
        ni.pixels[:] = nor_px.ravel()
        ni.filepath_raw = str(baked_nor)
        ni.file_format = "PNG"
        ni.save()

        bpy.data.images.remove(img)
        bpy.data.images.remove(oi)
        bpy.data.images.remove(ni)

    mat = bpy.data.materials.new(name=mat_name)
    mat.use_backface_culling = False
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.08

    if baked_rgba.exists():
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = _load_image(str(baked_rgba), "sRGB")
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    else:
        bsdf.inputs["Base Color"].default_value = (*tint_rgb, 1.0)

    if baked_nor.exists():
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = _load_image(str(baked_nor), "Non-Color")
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.85
        nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    obj.data.materials.clear()
    obj.data.materials.append(mat)


# ---------------------------------------------------------------------------
# Garment Cloth / Sculpt Wrinkle Folds & Zero-Clip Safety
# ---------------------------------------------------------------------------

def sculpt_garment_wrinkle_folds(
    garment_obj: bpy.types.Object,
    basemesh: bpy.types.Object,
    fold_amp: float = 0.004,
) -> None:
    """Apply anatomical cloth wrinkle folds at elbows, waist, knees, and cuffs without skin clipping."""
    bm = bmesh.new()
    bm.from_mesh(garment_obj.data)
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    # Build BVH of basemesh to guarantee outward displacement never pushes cloth into skin
    bvh_tree = mathutils.bvhtree.BVHTree.FromObject(basemesh, bpy.context.evaluated_depsgraph_get())

    xs = [v.co.x for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    z_min, z_max = min(zs), max(zs)
    h = max(0.5, z_max - z_min)

    for v in bm.verts:
        p = v.co
        n = v.normal
        # Normalized height along garment
        zn = (p.z - z_min) / h

        # Pin collar opening (top) and sleeve/ankle rims to prevent gap or skin clip
        loc_hit, _, _, dist_skin = bvh_tree.find_nearest(p)
        if dist_skin is None:
            dist_skin = 0.02

        # Compute anatomical bend-zone weights:
        # 1) Knee bunching (z ~ 0.42..0.56m)
        w_knee = math.exp(-((p.z - 0.48) / 0.11) ** 2)
        # 2) Ankle cuff bunching (z ~ 0.10..0.24m)
        w_ankle = math.exp(-((p.z - 0.16) / 0.08) ** 2)
        # 3) Waist/belt tuck creases (z ~ 0.92..1.08m)
        w_waist = math.exp(-((p.z - 0.99) / 0.09) ** 2)
        # 4) Elbow creases (|x| ~ 0.28..0.44m, z ~ 1.02..1.24m)
        w_elbow = math.exp(-((abs(p.x) - 0.35) / 0.10) ** 2) * math.exp(-((p.z - 1.13) / 0.10) ** 2)
        # 5) Shoulder/chest drape (z ~ 1.24..1.42m, |x| < 0.24m)
        w_chest = math.exp(-((p.z - 1.32) / 0.12) ** 2) * math.exp(-(p.x / 0.22) ** 2)

        # Anisotropic horizontal & diagonal wrinkle waves (non-periodic multi-frequency)
        wave_h = (
            0.55 * math.sin(p.z * 62.0 + math.sin(p.x * 16.0) * 1.4 + p.y * 12.0)
            + 0.30 * math.sin(p.z * 115.0 - p.x * 22.0 + p.y * 18.0)
            + 0.15 * math.cos((p.z + p.x * 0.7) * 165.0)
        )
        wave_diag = (
            0.60 * math.sin((p.z * 48.0 + abs(p.x) * 34.0) + p.y * 15.0)
            + 0.40 * math.cos((p.z * 88.0 - abs(p.x) * 28.0))
        )

        # Combine weighted folds (biased slightly outward so cloth never dents inward through skin)
        disp = fold_amp * (
            (w_knee * 1.15 + w_ankle * 0.95 + w_waist * 1.05) * wave_h
            + (w_elbow * 1.10 + w_chest * 0.65) * wave_diag
        )
        # Prevent inward push where cloth is very close to body skin
        if dist_skin < 0.0055:
            disp = max(disp, 0.0055 - dist_skin)
        elif disp < 0.0:
            disp = max(disp, -(dist_skin - 0.004))

        # Fade near extreme top neckline (z > z_max - 0.03)
        if p.z > z_max - 0.035:
            disp = max(0.0, disp) * 0.35

        v.co = p + n * disp

    bm.normal_update()
    bm.to_mesh(garment_obj.data)
    bm.free()
    garment_obj.data.update()


def extract_mhclo_texture_paths(obj: bpy.types.Object) -> tuple[str | None, str | None, str | None]:
    """Extract (diffuse, normal, ao) image paths from an MPFB2 MAKESKIN garment material."""
    diff = nor = ao = None
    if not obj.data.materials or not obj.data.materials[0].node_tree:
        return diff, nor, ao
    for n in obj.data.materials[0].node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            fp = bpy.path.abspath(n.image.filepath)
            fn = os.path.basename(fp).lower()
            if "norm" in fn or "bump" in fn:
                nor = fp
            elif "_ao" in fn or "ambient" in fn:
                ao = fp
            elif "spec" in fn or "rough" in fn or "height" in fn:
                continue
            elif diff is None:
                diff = fp
    return diff, nor, ao


def assign_rigid_head_weights(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    """Bind eyes, teeth, tongue, hair, eyebrows 100% rigidly to Head bone."""
    obj.vertex_groups.clear()
    vg = obj.vertex_groups.new(name="Head")
    all_verts = list(range(len(obj.data.vertices)))
    vg.add(all_verts, 1.0, "REPLACE")
    obj.parent = arm
    # Remove any old armature modifiers and add clean one
    for m in list(obj.modifiers):
        if m.type == "ARMATURE":
            obj.modifiers.remove(m)
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm


def apply_all_mask_modifiers(obj: bpy.types.Object) -> int:
    """Permanently apply all MASK modifiers on basemesh so occluded skin is deleted."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mask_names = [m.name for m in obj.modifiers if m.type == "MASK"]
    for mname in mask_names:
        bpy.ops.object.modifier_apply(modifier=mname)
    return len(mask_names)


def delete_remaining_occluded_body_faces(
    basemesh: bpy.types.Object,
    garment_objs: list[bpy.types.Object],
) -> int:
    """Safety sweep: remove any hidden basemesh polygon enclosed inside clothes/boots.

    Leaves exposed head/neck (z > 1.38) and hands/wrists untouched, while eliminating
    any stray occluded torso/pelvis/thigh/shin/foot faces that could poke through on
    extreme mocap bends.
    """
    depsgraph = bpy.context.evaluated_depsgraph_get()
    # Measure garment bounding height ranges & build BVH trees
    bvhs = [mathutils.bvhtree.BVHTree.FromObject(g, depsgraph) for g in garment_objs]

    bm = bmesh.new()
    bm.from_mesh(basemesh.data)
    bm.faces.ensure_lookup_table()

    # Check ankle/foot height and wrist X distance so exposed hands & neck/head are never deleted
    to_del = []
    for f in bm.faces:
        c = f.calc_center_median()
        # Keep head completely intact
        if c.z > 1.45:
            continue
        # Keep exposed neck, throat, and open-collar V-neck sternum intact
        if c.z > 1.34 and math.hypot(c.x, c.y + 0.025) < 0.078:
            continue
        if c.z > 1.28 and abs(c.x) < 0.068 and c.y < -0.02:
            continue
        # Keep exposed hands & fingers intact (beyond sleeve cuff)
        if c.z > 0.85 and abs(c.x) > 0.415:
            continue
        # Check if face center is inside (or behind outward normal of) any garment surface
        for bvh in bvhs:
            loc, norm, _, dist = bvh.find_nearest(c)
            if loc is not None and dist < 0.055:
                # If vector from cloth surface to skin point goes opposite cloth normal -> skin is inside cloth!
                if (c - loc).dot(norm) < 0.004:
                    to_del.append(f)
                    break

    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")
        bm.to_mesh(basemesh.data)
        basemesh.data.update()
    bm.free()
    return len(to_del)


def tuck_boot_shaft_under_trousers(foot_obj: bpy.types.Object) -> None:
    """Taper upper boot shaft slightly inward above ankle so trouser cuffs drape cleanly over boots."""
    bm = bmesh.new()
    bm.from_mesh(foot_obj.data)
    bm.verts.ensure_lookup_table()
    # Compute left/right ankle centroids around z in [0.10, 0.20]
    for side_sign in (1.0, -1.0):
        side_verts = [v for v in bm.verts if v.co.x * side_sign > 0 and v.co.z > 0.10]
        if not side_verts:
            continue
        cx = sum(v.co.x for v in side_verts) / len(side_verts)
        cy = sum(v.co.y for v in side_verts) / len(side_verts)
        for v in side_verts:
            if v.co.z > 0.095:
                t = min(1.0, (v.co.z - 0.095) / 0.070)
                shrink = 1.0 - 0.28 * t
                v.co.x = cx + (v.co.x - cx) * shrink
                v.co.y = cy + (v.co.y - cy) * shrink
    bm.normal_update()
    bm.to_mesh(foot_obj.data)
    bm.free()
    foot_obj.data.update()


# ---------------------------------------------------------------------------
# Build Single Hero
# ---------------------------------------------------------------------------

def build_hero(spec: dict[str, Any]) -> dict[str, Any]:
    """Construct, shade, bake, rig, retarget, and export one photorealistic hero."""
    hid = spec["id"]
    prefix = spec["prefix"]
    print(f"\n================ BUILDING {hid} ({spec['label']}) ================")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    configure_cycles(samples=16, use_gpu=True)

    # 1. Create anatomical MPFB2 human with target macrodetails
    basemesh = HumanService.create_human(
        mask_helpers=True,
        detailed_helpers=True,
        extra_vertex_groups=True,
        feet_on_ground=True,
        scale=0.1,
        macro_detail_dict=spec["macro"],
    )
    basemesh.name = f"{prefix}_Body"
    basemesh.data.name = f"{prefix}_BodyMesh"

    # 2. Apply anatomical horror face & posture morph targets
    tdir = Path(LocationService.get_mpfb_data("targets"))
    for rel_target, weight in spec["morphs"]:
        tpath = tdir / rel_target
        if tpath.exists():
            TargetService.load_target(basemesh, str(tpath), weight=weight)
        else:
            print(f"  [WARN] target missing: {tpath}")

    # Re-ground feet after morphs
    bpy.context.view_layer.update()
    # Compute lowest vertex of 'body' vertex group
    body_vg_idx = basemesh.vertex_groups["body"].index if "body" in basemesh.vertex_groups else -1
    min_z = 1e9
    for v in basemesh.data.vertices:
        if body_vg_idx >= 0 and not any(g.group == body_vg_idx for g in v.groups):
            continue
        if v.co.z < min_z:
            min_z = v.co.z
    if min_z < 1e8 and abs(min_z) > 1e-4:
        basemesh.location.z -= min_z
        bpy.ops.object.select_all(action="DESELECT")
        basemesh.select_set(True)
        bpy.context.view_layer.objects.active = basemesh
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 3. Attach MPFB2 anatomical assets (Eyes, Teeth, Tongue, Hair, Eyebrows, Outfit, Footwear)
    eyes_obj = HumanService.add_mhclo_asset(
        str(MPFB_USER_DATA / "eyes" / "high-poly" / "high-poly.mhclo"),
        basemesh,
        asset_type="Eyes",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    eyes_obj.name = f"{prefix}_Eyes"
    eyes_obj.data.name = f"{prefix}_EyesMesh"

    teeth_obj = HumanService.add_mhclo_asset(
        str(MPFB_USER_DATA / "teeth" / "teeth_base" / "teeth_base.mhclo"),
        basemesh,
        asset_type="Teeth",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    teeth_obj.name = f"{prefix}_Teeth"
    teeth_obj.data.name = f"{prefix}_TeethMesh"

    tongue_obj = HumanService.add_mhclo_asset(
        str(MPFB_USER_DATA / "tongue" / "tongue01" / "tongue01.mhclo"),
        basemesh,
        asset_type="Tongue",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    tongue_obj.name = f"{prefix}_Tongue"
    tongue_obj.data.name = f"{prefix}_TongueMesh"

    hair_obj = HumanService.add_mhclo_asset(
        spec["hair_mhclo"],
        basemesh,
        asset_type="Hair",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    hair_obj.name = f"{prefix}_Hair"
    hair_obj.data.name = f"{prefix}_HairMesh"

    brow_obj = HumanService.add_mhclo_asset(
        spec["eyebrow_mhclo"],
        basemesh,
        asset_type="Eyebrows",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    brow_obj.name = f"{prefix}_Eyebrows"
    brow_obj.data.name = f"{prefix}_EyebrowsMesh"

    outfit_obj = HumanService.add_mhclo_asset(
        spec["outfit_mhclo"],
        basemesh,
        asset_type="Clothes",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    outfit_obj.name = f"{prefix}_{spec['outfit_style']['name']}"
    outfit_obj.data.name = f"{outfit_obj.name}Mesh"

    foot_obj = HumanService.add_mhclo_asset(
        spec["footwear_mhclo"],
        basemesh,
        asset_type="Clothes",
        subdiv_levels=0,
        material_type="MAKESKIN",
        set_up_rigging=False,
    )
    foot_obj.name = f"{prefix}_{spec['footwear_style']['name']}"
    foot_obj.data.name = f"{foot_obj.name}Mesh"

    # Measure eye, mouth, and hand centers BEFORE deleting anything so skin shader masks hit dead center!
    eye_verts_l = [v.co for v in eyes_obj.data.vertices if v.co.x > 0]
    eye_verts_r = [v.co for v in eyes_obj.data.vertices if v.co.x < 0]
    eye_c_l = tuple(np.mean([[v.x, v.y, v.z] for v in eye_verts_l], axis=0).tolist())
    eye_c_r = tuple(np.mean([[v.x, v.y, v.z] for v in eye_verts_r], axis=0).tolist())
    teeth_c = tuple(np.mean([[v.co.x, v.co.y, v.co.z] for v in teeth_obj.data.vertices], axis=0).tolist())

    # 4. Bake all shape keys permanently into basemesh (removes morph overhead & enables modifier apply)
    if basemesh.data.shape_keys is not None:
        bpy.ops.object.select_all(action="DESELECT")
        basemesh.select_set(True)
        bpy.context.view_layer.objects.active = basemesh
        # Create Mix key and delete all keys in reverse order so morphed geometry is baked permanently
        basemesh.shape_key_add(name="BakedMix", from_mix=True)
        keys = basemesh.data.shape_keys.key_blocks
        for i in range(len(keys) - 2, -1, -1):
            basemesh.active_shape_key_index = i
            bpy.ops.object.shape_key_remove(all=False)
        basemesh.active_shape_key_index = 0
        bpy.ops.object.shape_key_remove(all=False)

    # Ensure footwear sole sits cleanly at z = 0 BEFORE rigging so armature & all meshes align identically
    bpy.context.view_layer.update()
    foot_min_z = min((foot_obj.matrix_world @ v.co).z for v in foot_obj.data.vertices)
    if abs(foot_min_z) > 1e-4:
        shift_z = -foot_min_z
        for m_pre in [basemesh, eyes_obj, teeth_obj, tongue_obj, hair_obj, brow_obj, outfit_obj, foot_obj]:
            for v in m_pre.data.vertices:
                v.co.z += shift_z
            m_pre.data.update()
        eye_c_l = (eye_c_l[0], eye_c_l[1], eye_c_l[2] + shift_z)
        eye_c_r = (eye_c_r[0], eye_c_r[1], eye_c_r[2] + shift_z)
        teeth_c = (teeth_c[0], teeth_c[1], teeth_c[2] + shift_z)

    # 5. Add MPFB2 native 31-bone cmu_mb rig BEFORE deleting occluded body faces so cloth weight transfer is exact!
    rig = HumanService.add_builtin_rig(basemesh, "cmu_mb", import_weights=True)
    rig.name = f"{prefix}_Rig"
    rig.data.name = f"{prefix}_Armature"

    hand_c_l = tuple((rig.matrix_world @ rig.data.bones["LeftHand"].head_local).to_tuple())
    hand_c_r = tuple((rig.matrix_world @ rig.data.bones["RightHand"].head_local).to_tuple())

    # Interpolate exact cmu_mb weights from basemesh onto outfit & footwear
    for gobj, mhclo_path in [(outfit_obj, spec["outfit_mhclo"]), (foot_obj, spec["footwear_mhclo"])]:
        mhclo = Mhclo()
        mhclo.load(mhclo_path)
        ClothesService.set_up_rigging(
            basemesh,
            gobj,
            rig,
            mhclo,
            interpolate_weights=True,
            import_subrig=False,
            import_weights=False,
        )
        gobj.parent = rig

    # Rigidly bind skull attachments (eyes, teeth, tongue, hair, eyebrows) 100% to Head bone
    for skull_obj in [eyes_obj, teeth_obj, tongue_obj, hair_obj, brow_obj]:
        assign_rigid_head_weights(skull_obj, rig)

    # 6. Refine clothing wrinkle folds BEFORE deleting occluded body faces (uses body BVH for zero-clip!)
    sculpt_garment_wrinkle_folds(outfit_obj, basemesh, fold_amp=spec["outfit_style"]["fold_amp"])
    tuck_boot_shaft_under_trousers(foot_obj)

    # 7. Permanently apply all MASK modifiers (Hide helpers + Delete.*) & safety-sweep occluded skin!
    n_masks = apply_all_mask_modifiers(basemesh)
    n_extra_del = delete_remaining_occluded_body_faces(basemesh, [outfit_obj, foot_obj])
    print(f"  Applied {n_masks} MPFB2 MASK modifiers + safety-removed {n_extra_del} occluded body faces.")

    # 8. Build photorealistic layered shaders and bake 2K PBR maps!
    hero_tex_dir = TEX_CACHE_DIR / hid
    hero_tex_dir.mkdir(parents=True, exist_ok=True)

    # 8a. Skin 2K bake
    print("  Baking 2K horror photographic skin maps...")
    build_horror_skin_bake_material(
        basemesh,
        spec["skin_tex"],
        spec["skin_grade"],
        eye_centers=(eye_c_l, eye_c_r),
        mouth_center=teeth_c,
        hand_centers=(hand_c_l, hand_c_r),
    )
    skin_maps = bake_material_maps(basemesh, hero_tex_dir, f"{hid}_skin", size=2048, albedo_samples=16)
    assign_baked_pbr_material(basemesh, f"{prefix}_Skin", skin_maps, normal_strength=0.95, specular_ior=0.48)

    # 8b. Outfit 2K bake (MakeHuman garment + Poly Haven 2K fabric + AO grime + dried blood)
    print("  Baking 2K weathered garment maps...")
    o_diff, o_nor, o_ao = extract_mhclo_texture_paths(outfit_obj)
    build_garment_bake_material(outfit_obj, o_diff, o_nor, o_ao, spec["outfit_style"])
    outfit_maps = bake_material_maps(outfit_obj, hero_tex_dir, f"{hid}_outfit", size=2048, albedo_samples=16)
    assign_baked_pbr_material(outfit_obj, f"{prefix}_Outfit", outfit_maps, normal_strength=1.0, specular_ior=0.35)

    # 8c. Footwear 1K bake (MakeHuman boots/shoes + Poly Haven 2K leather + mud/grime)
    print("  Baking 1K weathered footwear maps...")
    f_diff, f_nor, f_ao = extract_mhclo_texture_paths(foot_obj)
    build_garment_bake_material(foot_obj, f_diff, f_nor, f_ao, spec["footwear_style"])
    foot_maps = bake_material_maps(foot_obj, hero_tex_dir, f"{hid}_footwear", size=1024, albedo_samples=12)
    assign_baked_pbr_material(foot_obj, f"{prefix}_Footwear", foot_maps, normal_strength=1.0, specular_ior=0.45)

    # 8d. Eyes, Teeth, Tongue, Hair, Eyebrows
    print("  Refining eyes, teeth, tongue, hair, and eyebrows...")
    refine_eyes_mesh_and_material(eyes_obj, spec["eye_grade"], hero_tex_dir, prefix)
    refine_teeth_and_tongue(teeth_obj, tongue_obj, hero_tex_dir, prefix)
    refine_alpha_card_material(
        hair_obj, f"{prefix}_Hair", spec["hair_color"], spec["hair_rough"], hero_tex_dir, soften_alpha=True
    )
    refine_alpha_card_material(
        brow_obj, f"{prefix}_Eyebrows", spec["eyebrow_color"], 0.65, hero_tex_dir, soften_alpha=False
    )

    # Ensure smooth shading on all character meshes
    hero_meshes = [basemesh, outfit_obj, foot_obj, eyes_obj, teeth_obj, tongue_obj, hair_obj, brow_obj]
    for mobj in hero_meshes:
        for poly in mobj.data.polygons:
            poly.use_smooth = True

    # 9. Retarget & bake all 10 CMU + Quaternius CC0 optical mocap clips onto cmu_mb!
    print("  Retargeting 10 optical mocap & Quaternius CC0 clips onto cmu_mb...")
    clip_reports = mocap_retarget.retarget_all_clips(
        dst_arm=rig,
        hero_meshes=hero_meshes,
        mocap_dir=MOCAP_DIR,
        quaternius_gltf=QUATERNIUS_GLTF,
        tpose_json_path=TPOSE_JSON,
    )
    for cr in clip_reports:
        print(
            f"    clip {cr['name']:15s}: {cr['frames']:3d}f ({cr['duration_s']:.2f}s) "
            f"yaw={cr['yaw_align_deg']:6.1f} dz={cr['z_ground_offset_m']:+.3f}m "
            f"finalMinZ={cr['final_min_z_m']:+.3f}m plantsL={cr['left_foot_plants']} plantsR={cr['right_foot_plants']}"
        )

    # Save .blend checkpoint for inspection & Cycles rendering
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    blend_path = WORK_DIR / f"{hid}.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 10. Export clean GLB with 2K WebP PBR & all 10 NLA tracks!
    # Unmute ALL NLA tracks right before glTF export so Blender 5.2 exports all 10 clips!
    for trk in rig.animation_data.nla_tracks:
        trk.mute = False

    OUT_INFECTED_DIR.mkdir(parents=True, exist_ok=True)
    out_glb = spec["out_glb"]
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for mobj in hero_meshes:
        mobj.select_set(True)
    bpy.context.view_layer.objects.active = rig

    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_image_webp_fallback=False,
        export_skins=True,
        export_morph_animation=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=True,
        export_anim_slide_to_zero=True,
    )

    # Compute exact mesh stats
    tri_breakdown = {}
    total_tris = 0
    for mobj in hero_meshes:
        t = sum(len(p.vertices) - 2 for p in mobj.data.polygons)
        tri_breakdown[mobj.name] = t
        total_tris += t

    glb_size = os.path.getsize(out_glb)
    print(f"  EXPORTED {out_glb}: {total_tris:,} tris, {glb_size / (1024 * 1024):.2f} MB")

    return {
        "id": hid,
        "label": spec["label"],
        "glb_path": out_glb,
        "blend_path": str(blend_path),
        "glb_bytes": glb_size,
        "glb_mb": round(glb_size / (1024 * 1024), 2),
        "total_tris": total_tris,
        "tri_breakdown": tri_breakdown,
        "bones": [b.name for b in rig.data.bones],
        "clips": clip_reports,
    }


# ---------------------------------------------------------------------------
# Mandatory 6 Harsh Raking-Flashlight Cycles Verification Renders
# ---------------------------------------------------------------------------

def _setup_bodycam_inspection_rig(
    cam_loc: tuple[float, float, float],
    target: tuple[float, float, float],
    lens_mm: float = 50.0,
    res_x: int = 1024,
    res_y: int = 1280,
) -> None:
    """Create dark industrial inspection room with harsh bodycam raking LED + dim cool rim."""
    scene = bpy.context.scene
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.25

    # Remove old lights/cameras/floor
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT") or o.name.startswith("QA_"):
            bpy.data.objects.remove(o, do_unlink=True)

    # Dark concrete floor at z = 0 so grounding & contact shadows are unmistakable
    bpy.ops.mesh.primitive_plane_add(size=10.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "QA_Floor"
    fmat = bpy.data.materials.new("QA_FloorMat")
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.045, 0.048, 0.052, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.72
    floor.data.materials.append(fmat)

    # Very dim dark cool corridor ambient world (bodycam flashlight dominates)
    world = bpy.data.worlds.new("QA_World")
    scene.world = world
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.014, 0.017, 0.024, 1.0)
    bg.inputs["Strength"].default_value = 0.45

    # Camera pointing at target
    cam_data = bpy.data.cameras.new("QA_Cam")
    cam_data.lens = lens_mm
    cam_obj = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = cam_loc
    direction = mathutils.Vector(target) - mathutils.Vector(cam_loc)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    # 1. Harsh raking LED bodycam flashlight (offset slightly right & above camera to cast crisp relief!)
    cam_right = direction.cross(mathutils.Vector((0, 0, 1))).normalized()
    key_loc = mathutils.Vector(cam_loc) + cam_right * 0.55 + mathutils.Vector((0.0, 0.0, 0.28))
    dist = direction.length
    spot_data = bpy.data.lights.new("QA_Flashlight", type="SPOT")
    spot_data.energy = 110.0 * (dist * dist / 4.0)
    spot_data.color = (0.94, 0.96, 1.0)  # cool 5800K LED flashlight
    spot_data.spot_size = math.radians(52.0)
    spot_data.spot_blend = 0.35
    spot_data.shadow_soft_size = 0.06
    spot_obj = bpy.data.objects.new("QA_Flashlight", spot_data)
    scene.collection.objects.link(spot_obj)
    spot_obj.location = key_loc
    spot_obj.rotation_euler = (mathutils.Vector(target) - key_loc).to_track_quat("-Z", "Y").to_euler()

    # 2. Subtle cool emergency corridor rim light from back-left (separates silhouette cleanly)
    rim_loc = mathutils.Vector(target) - direction.normalized() * 2.2 - cam_right * 1.4 + mathutils.Vector((0, 0, 0.85))
    rim_data = bpy.data.lights.new("QA_Rim", type="AREA")
    rim_data.energy = 55.0
    rim_data.size = 1.2
    rim_data.color = (0.62, 0.76, 1.0)
    rim_obj = bpy.data.objects.new("QA_Rim", rim_data)
    scene.collection.objects.link(rim_obj)
    rim_obj.location = rim_loc
    rim_obj.rotation_euler = (mathutils.Vector(target) - rim_loc).to_track_quat("-Z", "Y").to_euler()

    # 3. Very subtle dim warm floor bounce fill so dark fabrics stay legible in shadows
    fill_loc = mathutils.Vector(cam_loc) - cam_right * 1.1 + mathutils.Vector((0, 0, -0.35))
    fill_data = bpy.data.lights.new("QA_Fill", type="AREA")
    fill_data.energy = 18.0
    fill_data.size = 1.4
    fill_data.color = (0.85, 0.78, 0.70)
    fill_obj = bpy.data.objects.new("QA_Fill", fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = fill_loc
    fill_obj.rotation_euler = (mathutils.Vector(target) - fill_loc).to_track_quat("-Z", "Y").to_euler()


def _activate_clip_and_frame(rig: bpy.types.Object, clip_name: str, frac: float) -> int:
    """Mute all NLA tracks except clip_name and evaluate at normalized fraction [0..1]."""
    target_trk = None
    for trk in rig.animation_data.nla_tracks:
        if trk.name == clip_name:
            trk.mute = False
            target_trk = trk
        else:
            trk.mute = True
    if target_trk is None or not target_trk.strips:
        return 0
    strip = target_trk.strips[0]
    frame = int(round(strip.frame_start + frac * (strip.frame_end - strip.frame_start)))
    bpy.context.scene.frame_set(frame)
    bpy.context.view_layer.update()
    return frame


def _face_camera_frame(rig: bpy.types.Object, eyes_obj: bpy.types.Object, side_offset: float = 0.10):
    """Compute front-on close-up camera location & target along actual evaluated face forward vector."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    ev_eyes = eyes_obj.evaluated_get(depsgraph)
    em = ev_eyes.to_mesh()
    eye_pts = [ev_eyes.matrix_world @ v.co for v in em.vertices]
    ev_eyes.to_mesh_clear()
    eye_c = sum(eye_pts, mathutils.Vector((0, 0, 0))) / max(1, len(eye_pts))

    # Head center -> eye center gives exact evaluated face forward direction!
    head_p = rig.matrix_world @ rig.pose.bones["Head"].head
    fwd = eye_c - head_p
    fwd.z *= 0.35
    if fwd.length < 1e-4:
        fwd = mathutils.Vector((0.0, -1.0, 0.0))
    else:
        fwd.normalize()
    right = fwd.cross(mathutils.Vector((0.0, 0.0, 1.0))).normalized()
    target = eye_c + mathutils.Vector((0.0, 0.0, -0.055))
    cam_loc = eye_c + fwd * 0.58 + right * side_offset + mathutils.Vector((0.0, 0.0, -0.02))
    return tuple(cam_loc), tuple(target)


def render_verification_shots() -> list[str]:
    """Render all 6 mandatory Blender Cycles harsh-flashlight inspection PNGs."""
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    rendered: list[str] = []

    # --- Hero 1 shots (1, 2, 3, 6) ---
    bpy.ops.wm.open_mainfile(filepath=str(WORK_DIR / "hero_downstairs.blend"))
    configure_cycles(samples=48, use_gpu=True)
    rig1 = bpy.data.objects["HeroDownstairs_Rig"]

    # Shot 1: hero1_front_34.png (full-body front 3/4 view in idle_sway pose)
    _activate_clip_and_frame(rig1, "idle_sway", 0.25)
    hips_p = rig1.matrix_world @ rig1.pose.bones["Hips"].head
    _setup_bodycam_inspection_rig(
        cam_loc=(hips_p.x + 1.05, hips_p.y - 2.35, 1.08),
        target=(hips_p.x, hips_p.y, 0.88),
        lens_mm=50.0,
        res_x=1024,
        res_y=1280,
    )
    p1 = str(RENDERS_DIR / "hero1_front_34.png")
    bpy.context.scene.render.filepath = p1
    bpy.ops.render.render(write_still=True)
    rendered.append(p1)

    # Shot 2: hero1_face_closeup.png (harsh bodycam LED face/eye/teeth/collar close-up in level gaze)
    _activate_clip_and_frame(rig1, "look_around", 0.55)
    c2, t2 = _face_camera_frame(rig1, bpy.data.objects["HeroDownstairs_Eyes"], side_offset=0.08)
    _setup_bodycam_inspection_rig(cam_loc=c2, target=t2, lens_mm=72.0, res_x=1024, res_y=1024)
    p2 = str(RENDERS_DIR / "hero1_face_closeup.png")
    bpy.context.scene.render.filepath = p2
    bpy.ops.render.render(write_still=True)
    rendered.append(p2)

    # Shot 3: hero1_mocap_stalk.png (mid-stride front 3/4 in stalk_limp optical mocap pose)
    _activate_clip_and_frame(rig1, "stalk_limp", 0.35)
    hips_p = rig1.matrix_world @ rig1.pose.bones["Hips"].head
    _setup_bodycam_inspection_rig(
        cam_loc=(hips_p.x + 1.35, hips_p.y - 2.15, 1.05),
        target=(hips_p.x, hips_p.y, 0.88),
        lens_mm=48.0,
        res_x=1024,
        res_y=1280,
    )
    p3 = str(RENDERS_DIR / "hero1_mocap_stalk.png")
    bpy.context.scene.render.filepath = p3
    bpy.ops.render.render(write_still=True)
    rendered.append(p3)

    # Shot 6: hero1_collapse_end.png (final frame of collapse_death proving floor contact & intact skeleton)
    _activate_clip_and_frame(rig1, "collapse_death", 1.0)
    hips_p = rig1.matrix_world @ rig1.pose.bones["Hips"].head
    head_p = rig1.matrix_world @ rig1.pose.bones["Head"].head
    mid_c = (hips_p + head_p) * 0.5
    _setup_bodycam_inspection_rig(
        cam_loc=(mid_c.x + 1.85, mid_c.y - 1.55, 1.15),
        target=(mid_c.x, mid_c.y, 0.16),
        lens_mm=45.0,
        res_x=1280,
        res_y=960,
    )
    p6 = str(RENDERS_DIR / "hero1_collapse_end.png")
    bpy.context.scene.render.filepath = p6
    bpy.ops.render.render(write_still=True)
    rendered.append(p6)

    # --- Hero 2 shots (4, 5) ---
    bpy.ops.wm.open_mainfile(filepath=str(WORK_DIR / "hero_upstairs.blend"))
    configure_cycles(samples=48, use_gpu=True)
    rig2 = bpy.data.objects["HeroUpstairs_Rig"]

    # Shot 4: hero2_front_34.png (full-body front 3/4 view proving distinct human & clothes)
    _activate_clip_and_frame(rig2, "idle_sway", 0.30)
    hips_p = rig2.matrix_world @ rig2.pose.bones["Hips"].head
    _setup_bodycam_inspection_rig(
        cam_loc=(hips_p.x - 1.15, hips_p.y - 2.75, 1.16),
        target=(hips_p.x, hips_p.y, 0.96),
        lens_mm=48.0,
        res_x=1024,
        res_y=1280,
    )
    p4 = str(RENDERS_DIR / "hero2_front_34.png")
    bpy.context.scene.render.filepath = p4
    bpy.ops.render.render(write_still=True)
    rendered.append(p4)

    # Shot 5: hero2_face_closeup.png (close-up face/eye/jacket realism check in level gaze)
    _activate_clip_and_frame(rig2, "look_around", 0.45)
    c5, t5 = _face_camera_frame(rig2, bpy.data.objects["HeroUpstairs_Eyes"], side_offset=-0.08)
    _setup_bodycam_inspection_rig(cam_loc=c5, target=t5, lens_mm=72.0, res_x=1024, res_y=1024)
    p5 = str(RENDERS_DIR / "hero2_face_closeup.png")
    bpy.context.scene.render.filepath = p5
    bpy.ops.render.render(write_still=True)
    rendered.append(p5)

    return rendered


def main() -> None:
    reports = []
    for spec in HERO_SPECS:
        reports.append(build_hero(spec))

    print("\n================ RENDERING 6 CYCLES VERIFICATION SHOTS ================")
    renders = render_verification_shots()

    out_report = {
        "heroes": reports,
        "renders": renders,
    }
    report_path = WORK_DIR / "build-report.json"
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(out_report, f, indent=2)
    print(f"\nDONE! Saved report to {report_path}")


if __name__ == "__main__":
    main()
