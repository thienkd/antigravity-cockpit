#!/usr/bin/env python3
"""
Reproducible Tier-2 Payload Builder (Python 3.12 parity with scripts/build_payload.js).
Produces 100% byte-for-byte identical SHA-256 output.
"""

import hashlib
import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent

ENGINE_MODULES = [
    "engine/security.js",
    "engine/i18n.js",
    "engine/dom_contracts.js",
    "engine/css_glass_engine.js",
    "engine/cockpit_hud.js",
    "engine/companion_runtime.js",
    "engine/vfx_engine.js",
    "engine/bio_audio.js",
    "engine/cinema_director.js",
    "engine/theme_forge.js",
    "engine/studio_modal.js",
]


def read_lf(path: Path) -> str:
    text = path.read_text(encoding="utf-8-sig")
    return text.replace("\r\n", "\n").replace("\r", "\n")


def parse_args(argv):
    out_path = ROOT_DIR / "dist" / "cockpit_payload.js"
    themes_path = ROOT_DIR / "packs" / "builtin" / "themes.json"
    i = 0
    while i < len(argv):
        if argv[i] == "--out" and i + 1 < len(argv):
            out_path = Path(argv[i + 1]).resolve()
            i += 2
        elif argv[i] == "--themes" and i + 1 < len(argv):
            themes_path = Path(argv[i + 1]).resolve()
            i += 2
        else:
            i += 1
    return out_path, themes_path


def main():
    out_path, themes_path = parse_args(sys.argv[1:])
    raw_pack = json.loads(read_lf(themes_path))
    themes = raw_pack.get("themes", []) if isinstance(raw_pack, dict) else []
    themes_json = json.dumps(themes, indent=2, ensure_ascii=False)

    parts = [
        "/* Antigravity Cockpit Tier-2 Payload — Deterministic Zero-Dep Bundle */",
        f"const __AGY_COCKPIT_THEMES__ = {themes_json};",
    ]
    for rel in ENGINE_MODULES:
        src = read_lf(ROOT_DIR / rel).rstrip()
        parts.append(f"/* --- {rel} --- */\n{src}")

    output = "\n\n".join(parts) + "\n"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_bytes = output.encode("utf-8")
    out_path.write_bytes(out_bytes)
    sha = hashlib.sha256(out_bytes).hexdigest()
    print(
        f"[build_payload.py] Built {out_path} ({len(out_bytes) / 1024:.1f} KB, "
        f"{len(ENGINE_MODULES)} modules, {len(themes)} themes, sha256={sha[:12]})"
    )


if __name__ == "__main__":
    main()
