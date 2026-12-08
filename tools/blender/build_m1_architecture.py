"""Master Headless Builder for Milestone M1 Track 1:
Photorealistic Modular Architecture, Hero Props & Dual-State Cycles Metal GPU GI Lightmaps.

Usage (strictly headless):
  /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 \
      -P tools/blender/build_m1_architecture.py -- \
      --bake-res 2048 --bake-samples 128 --render-samples 80

Outputs:
  - assets/level/night-quarters-arch.glb   (static shell + hero props, UV0 + UV1/TEXCOORD_1)
  - assets/level/lightmap-poweroff.png / .webp
  - assets/level/lightmap-poweron.png  / .webp
  - assets/level/lightmap-meta.json
  - /tmp/latchlight-m1/arch/renders/01..06_*.png (6 x 1920x1080 Cycles verification frames)
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import time
from pathlib import Path
from typing import List

import bpy

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from m1_arch_shell import build_arch_shell
from m1_hero_props import build_all_hero_props
from m1_lightmap_bake import (
    bake_dual_state_lightmaps,
    render_verification_frames,
    unwrap_global_lightmap_uv2,
)
from m1_materials import create_m1_materials
from pbr_wear import clear_scene, ensure_collection, export_glb

REPO_ROOT = SCRIPT_DIR.parents[1]
OUT_LEVEL_DIR = REPO_ROOT / "assets/level"
OUT_RENDERS_DIR = Path("/tmp/latchlight-m1/arch/renders")


def verify_exported_glb(glb_path: Path) -> dict:
    """Inspect the binary GLB JSON chunk to prove TEXCOORD_1, hook names, and zero Han chars."""
    data = glb_path.read_bytes()
    chunk_len = struct.unpack("<I", data[12:16])[0]
    doc = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))

    han_re = re.compile(r"[\u4e00-\u9fff]")
    for group_key in ("nodes", "meshes", "materials", "images"):
        for item in doc.get(group_key, []):
            name = item.get("name", "")
            if han_re.search(name):
                raise RuntimeError(f"Han lettering forbidden in shipped glTF {group_key}: {name}")

    node_names = sorted(n.get("name", "") for n in doc.get("nodes", []))
    meshes_with_uv0 = 0
    meshes_with_uv1 = 0
    missing_uv1_meshes: List[str] = []
    for m in doc.get("meshes", []):
        mname = m.get("name", "")
        has_uv0 = all("TEXCOORD_0" in p["attributes"] for p in m.get("primitives", []))
        has_uv1 = all("TEXCOORD_1" in p["attributes"] for p in m.get("primitives", []))
        if has_uv0:
            meshes_with_uv0 += 1
        if has_uv1:
            meshes_with_uv1 += 1
        elif not mname.startswith("WindowGlass_"):
            missing_uv1_meshes.append(mname)

    required_hooks = [
        "Hero_DutyRadio",
        "Hero_CRTMonitor",
        "CRT_Screen",
        "Hero_Noticeboard",
        "Hero_BreakerCabinet",
        "BreakerLever",
        "WetPuddle_SideRoom",
        "WetPuddle_Corridor",
        "WetPuddle_Vestibule",
        "WindowGlass_SideRoomExt",
        "WindowGlass_UpperGalleryExt",
        "WindowGlass_StairwellExt",
        "WindowGlass_SideRoomObs",
    ]
    missing_hooks = [h for h in required_hooks if h not in node_names]
    if missing_hooks:
        raise RuntimeError(f"Missing required GLB hook nodes: {missing_hooks}")
    if missing_uv1_meshes:
        raise RuntimeError(f"Meshes missing TEXCOORD_1 lightmap UVs: {missing_uv1_meshes}")

    return {
        "nodes": len(node_names),
        "nodeNames": node_names,
        "meshes": len(doc.get("meshes", [])),
        "meshesWithUV0": meshes_with_uv0,
        "meshesWithUV1": meshes_with_uv1,
        "materials": len(doc.get("materials", [])),
        "images": len(doc.get("images", [])),
        "sizeMB": round(glb_path.stat().st_size / (1024 * 1024), 2),
    }


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build M1 Night Quarters Architecture + Dual-State GI Lightmaps")
    p.add_argument("--bake-res", type=int, default=2048, help="Lightmap square resolution (2048 or 4096)")
    p.add_argument("--bake-samples", type=int, default=128, help="Cycles bake samples per state")
    p.add_argument("--render-samples", type=int, default=80, help="Cycles verification render samples")
    p.add_argument("--skip-bake", action="store_true", help="Skip lightmap baking (geometry/render iteration)")
    p.add_argument("--skip-renders", action="store_true", help="Skip 6 verification renders")
    return p.parse_args(argv)


def main() -> None:
    t0 = time.time()
    args = parse_args()

    print("[M1] Clearing scene & synthesizing PBR material library...")
    clear_scene()
    mats = create_m1_materials()
    print(f"[M1] Built {len(mats)} PBR materials in {time.time() - t0:.1f}s")

    coll_arch = ensure_collection("M1_Architecture")
    coll_props = ensure_collection("M1_HeroProps")

    t1 = time.time()
    arch_objs = build_arch_shell(mats, coll_arch)
    prop_objs = build_all_hero_props(mats, coll_props)
    all_objs = arch_objs + prop_objs
    print(f"[M1] Constructed {len(all_objs)} static objects in {time.time() - t1:.1f}s")

    glass_objs = [o for o in all_objs if o.name.startswith("WindowGlass_")]
    lightmap_objs = [o for o in all_objs if o.type == "MESH" and not o.name.startswith("WindowGlass_")]

    t2 = time.time()
    print(f"[M1] Unwrapping global non-overlapping UV2 (UVMap_Light) across {len(lightmap_objs)} meshes...")
    uv_stats = unwrap_global_lightmap_uv2(lightmap_objs, island_margin=0.0038)
    print(f"[M1] UV2 unwrap complete in {time.time() - t2:.1f}s: {uv_stats}")

    # Restore UV0 active before GLB export so TEXCOORD_0 = UVMap, TEXCOORD_1 = UVMap_Light
    for ob in lightmap_objs:
        ob.data.uv_layers.active = ob.data.uv_layers["UVMap"]

    t3 = time.time()
    glb_path = OUT_LEVEL_DIR / "night-quarters-arch.glb"
    print(f"[M1] Exporting web-optimized GLB -> {glb_path}...")
    exp_stats = export_glb(glb_path, objects=all_objs)
    glb_check = verify_exported_glb(glb_path)
    print(f"[M1] GLB exported in {time.time() - t3:.1f}s: tris={exp_stats['tris']}, size={glb_check['sizeMB']} MB, UV1={glb_check['meshesWithUV1']}/{glb_check['meshes']}")

    srgb_off, srgb_on, meta = None, None, None
    if not args.skip_bake:
        t4 = time.time()
        print(f"[M1] Baking dual-state {args.bake_res}x{args.bake_res} Cycles Metal GPU GI lightmaps ({args.bake_samples} spp)...")
        meta, srgb_off, srgb_on = bake_dual_state_lightmaps(
            lightmap_objects=lightmap_objs,
            glass_objects=glass_objs,
            out_dir=OUT_LEVEL_DIR,
            resolution=args.bake_res,
            bake_samples=args.bake_samples,
        )
        print(f"[M1] Dual-state lightmaps baked in {time.time() - t4:.1f}s")
        print("[M1] Power-Off stats:", json.dumps(meta["states"]["powerOff"], indent=2))
        print("[M1] Power-On stats:", json.dumps(meta["states"]["powerOn"], indent=2))

    if not args.skip_renders:
        t5 = time.time()
        print(f"[M1] Rendering 6 x 1920x1080 Cycles verification frames ({args.render_samples} spp) -> {OUT_RENDERS_DIR}...")
        written = render_verification_frames(OUT_RENDERS_DIR, srgb_off, srgb_on, samples=args.render_samples)
        print(f"[M1] Rendered {len(written)} verification frames in {time.time() - t5:.1f}s")

    summary = {
        "totalSeconds": round(time.time() - t0, 1),
        "tris": exp_stats["tris"],
        "glb": glb_check,
        "uv2": uv_stats,
        "bakeRes": args.bake_res if not args.skip_bake else None,
    }
    print("@@SUMMARY@@", json.dumps(summary))


if __name__ == "__main__":
    main()
