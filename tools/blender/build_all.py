"""Build all 5 reconstructed Blender 5.2 worn props, run QA checks, and render raking-light previews.

Run headless via:
  /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 -P tools/blender/build_all.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from build_breaker_panel import build_breaker_panel
from build_bulkhead_fixture import build_bulkhead_fixture
from build_corridor_trim import build_corridor_trim_kit
from build_fire_door import build_fire_door_assembly
from build_utility_cart import build_utility_cart


def main() -> None:
    out_dir = ROOT / "assets/models/reconstructed"
    out_dir.mkdir(parents=True, exist_ok=True)
    preview_dir = Path("/tmp/latchlight-work/map-blender/blender-previews")
    preview_dir.mkdir(parents=True, exist_ok=True)

    results = []
    builders = [
        ("fire-door-assembly.glb", "01-fire-door-assembly.png", build_fire_door_assembly),
        ("utility-cart.glb", "02-utility-cart.png", build_utility_cart),
        ("breaker-panel.glb", "03-breaker-panel.png", build_breaker_panel),
        ("bulkhead-fixture.glb", "04-bulkhead-fixture.png", build_bulkhead_fixture),
        ("corridor-trim-kit.glb", "05-corridor-trim-kit.png", build_corridor_trim_kit),
    ]

    total_bytes = 0
    for glb_name, png_name, fn in builders:
        stats = fn(out_dir / glb_name, preview_dir / png_name)
        total_bytes += stats["bytes"]
        results.append(stats)

    summary = {
        "total_assets": len(results),
        "total_bytes": total_bytes,
        "total_mb": round(total_bytes / (1024 * 1024), 3),
        "assets": results,
    }
    manifest_path = preview_dir / "build-manifest.json"
    manifest_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("@@JSON@@", json.dumps(summary))


if __name__ == "__main__":
    main()
