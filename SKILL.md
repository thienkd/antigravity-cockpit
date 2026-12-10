---
name: antigravity-cockpit
description: >-
  Inspect context 4-bucket breakdown, cache hit rate, tok/s speed, 7-day weekly
  quota pacing, 30-day usage heatmap, Git branch/worktree context, Swarm 3-Tier
  Roster, Markdown session export, OKLCH themes, Privacy Shield, and .agytheme
  v3.0 packs in Google Antigravity IDE.
---

# Cockpit & Theme Studio (`antigravity-cockpit`)

Use the bundled zero-dependency MCP tools (`cockpit`) to operate both **Tier 1 (Zero-CDP Native Cockpit)** and **Tier 2 (Optional 120fps Visual Engine)**:

- `open_cockpit_studio`: Open the interactive Side-Pane / Global Cockpit & Theme Studio (`ui://agy-cockpit/studio.html`).
- `get_telemetry_snapshot`: Inspect live context limit (`512K`/`256K`), 4-bucket breakdown (`Messages`/`Replies`/`Tools`/`System`), cache hit rate & cache-drop alerts, `tok/s` & TTFT, 7-day weekly quota pacing, 30-day CLI+Desktop heatmap, Git branch/worktree state, and Swarm `plan.json`/`view.json` status.
- `switch_theme`: Switch between built-in pure-MIT OKLCH themes (`Midnight Obsidian`, `Aurora Borealis`, `Solaris Amber`, `Nebula Violet`, `Daylight Paper`) or installed `.agytheme v3.0` pack themes.
- `set_persona`: Configure Main Chat persona and Swarm 3-Tier Persona Sync (`off`, `visual_only`, `coordinator`, `micro_opt_in`).
- `toggle_focus_mode`: Toggle Deep Focus Mode (low-distraction visual & notification state).
- `bind_workspace_profile`: Bind a workspace folder to a theme and environment safety profile (`dev`, `staging`, `prod`).
- `install_theme_pack`: Verify (SHA-256, Magic Bytes, SVG XSS Guard) and install a local `.agytheme` v3.0 / v2.0 pack (such as `my-theme-pack.agytheme`).
- `forge_theme_from_image`: Extract an accessible WCAG AA OKLCH color palette from a local regular image file.
- `export_session_markdown`: Export the current or target Antigravity conversation from `transcript.jsonl` into clean Markdown (with optional PII redaction).
- `diagnose_compatibility`: Offline Compatibility Doctor checking Antigravity version, `hooks.json`, Sidecar status, `DOM_CONTRACTS`, and optional Tier-2 CDP readiness.

## Safety & Coexistence Rules

- Local-first by default (`0` background internet traffic; `AGY_OFFLINE_ONLY=1` disables all outbound checks).
- Never registers `PreToolUse` — user tool-approval prompts remain completely untouched.
- Never overwrites sibling plugins (stores data strictly under `~/.gemini/antigravity/plugin_data/antigravity-cockpit/`).
