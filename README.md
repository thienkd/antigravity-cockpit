<div align="center">
  <img src="assets/logo.svg" width="76" height="76" alt="Cockpit & Theme Studio Logo" />
  <h1>Cockpit &amp; Theme Studio (<code>antigravity-cockpit</code>)</h1>
  <p><strong>Zero-Dependency Agentic IDE Cockpit &amp; 120fps Zero-Live-Blur Theme Engine for Google Antigravity 2.39+</strong></p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a.svg" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/dependencies-0%20(Zero%20NPM)-38bdf8.svg" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-10b981.svg" alt="Node.js >= 22" />
    <img src="https://img.shields.io/badge/Antigravity-2.39%2B%20Native%20Plugin%20%2B%20Sidecar-a855f7.svg" alt="Antigravity 2.39+" />
    <img src="https://img.shields.io/badge/i18n-EN%20%7C%20VI%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E-f59e0b.svg" alt="EN VI JA" />
  </p>
</div>

---

## Why `antigravity-cockpit`?

**Cockpit & Theme Studio** is a **100% Pure-MIT, Zero-Dependency** native plugin for **Google Antigravity 2.39+** built on a clean **2-Tier Architecture**:

- **Tier 1 — Zero-CDP Native Cockpit (1-Click Out-of-the-Box):** Runs immediately as a Native Antigravity Plugin (`mcp_config.json` + `sidecars/cockpit/sidecar.json` + 5 safe non-blocking hooks) with **zero CDP flag setup required**:
  - **Context 4-Bucket Forensics & Native `/compact`:** Reads dynamic `512K`/`256K` limits via built-in `node:sqlite`, breaks context down into `Messages / Replies / Tools / System`, tracks compaction savings, and sends `/compact` cleanly via official MCP App `ui/message` (`app.sendMessage`) + `ui/update-model-context`.
  - **Cache Hit Rate %, Cache-Drop Alerts, `tok/s` & TTFT:** Monitors prompt cache reuse and alerts on short-interval cache drops, computes streaming speed and reference session cost locally.
  - **7-Day Weekly Quota Pacing & 30-Day Activity Heatmap:** Compares `agy usage` weekly quota against a linear 7-day pace reference (`ahead` / `watch` / `burning_fast`) and aggregates Desktop + `agy` CLI usage into a 30-day heatmap.
  - **Swarm 3-Tier Persona Sync:** Reads Antigravity's official `.system_generated/swarm/plan.json` & `swarm_view/view.json` to map workers deterministically to visual archetypes (Tier A default `0` tokens, Tier B Coordinator narration `0` extra worker tokens, Tier C opt-in micro-persona `~40` tokens with hard exclusion of `monitor*` & `narrator*`).
  - **Zero-Git Branch/Worktree Pill & Environment Safety Guard:** Reads `.git/HEAD` and worktrees directly via `node:fs` (`< 1ms`, works without `git` installed) and classifies `prod` / `staging` / `dev` workspaces.
  - **1-Click Clean Markdown Session Exporter:** Exports `transcript.jsonl` to Markdown with automatic PII redaction.
- **Tier 2 — Optional 120fps Visual Engine & `.agytheme` v3.0 Pack Runtime:** Unlock via `--remote-debugging-port=0` for Zero-Live-Blur L-Glass, Working Composer Border Beam, Active Sidebar Session Pulse, 1-Click **Privacy Shield (`Alt+Shift+P`)**, 15s Showcase Director (`Alt+Shift+C`), 0 KB Bio-Acoustic WebAudio chimes (`>= 12s`), Perceptual OKLCH Forge, and dynamic `.agytheme v3.0` community packs.

---

## Quick Install (Windows • macOS • Linux • WSL2)

> **Requirement:** Node.js `>= 22.0.0` (zero `npm install` needed).

### Windows (PowerShell)
```powershell
git clone https://github.com/thienkd/antigravity-cockpit.git "$HOME\.gemini\config\plugins\antigravity-cockpit"
powershell -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\antigravity-cockpit\scripts\install-win.ps1"
```

### macOS / Linux / WSL2
```bash
git clone https://github.com/thienkd/antigravity-cockpit.git "$HOME/.gemini/config/plugins/antigravity-cockpit"
bash "$HOME/.gemini/config/plugins/antigravity-cockpit/scripts/install-unix.sh"
```

Reload Antigravity plugins and open **Plugins → Cockpit Studio** (works immediately in Tier-1 Zero-CDP mode!).

---

## `.agytheme` v3.0 Open Pack Ecosystem

The core plugin ships with **5 Pure-MIT OKLCH themes** (`Midnight Obsidian`, `Aurora Borealis`, `Solaris Amber`, `Nebula Violet`, `Daylight Paper`) and **zero third-party artwork**. Community or personal theme packs install dynamically via `install_theme_pack` after passing SHA-256, Magic-Byte, SVG XSS, and prototype-pollution verification:

```bash
# Convert any legacy themes/themes.json repo into a verified .agytheme v3.0 bundle
node scripts/pack_theme_bundle.js --src /path/to/theme-pack --out ./my-pack.agytheme
```

---

## Security, Local-First & Coexistence Guarantees

See [`SECURITY.md`](SECURITY.md) for the complete architecture:

1. **Local-First & Zero Background Network:** `0` outbound internet requests by default; set `AGY_OFFLINE_ONLY=1` to hard-disable even explicit user-clicked release checks.
2. **No `PreToolUse` Hook:** Registers only 5 non-blocking hooks (`SessionStart`, `PreInvocation`, `PostToolUse`, `PostInvocation`, `Stop`) so tool approval gates are never intercepted.
3. **Peaceful Coexistence with Sibling Plugins:** Data isolated in `~/.gemini/antigravity/plugin_data/antigravity-cockpit/`, all DOM roots tagged `data-agy-ext-root="antigravity-cockpit"`, and `[data-agy-management-page]` is always preserved.
4. **Automated CI-Only Antigravity Feature Radar:** `.github/workflows/agy-radar.yml` monitors `antigravity.google/api/releases.json` & `learning-index.json` weekly on GitHub Actions (zero runtime requests on user machines).

---

## Tóm Tắt Tiếng Việt (`VI`)

**Cockpit & Theme Studio (`antigravity-cockpit`)** là bản lõi **thuần MIT, 0 thư viện NPM** cho **Google Antigravity 2.39+**, tách kiến trúc **2 tầng**:
- **Tầng 1 (Zero-CDP, chạy ngay sau 1 click):** MCP Side-Pane + Native Sidecar theo dõi Ngữ cảnh 4 nhóm (`Tin/AI/Tool/HT`), nút `/compact` bản địa qua `app.sendMessage()`, tỷ lệ trúng Cache & cảnh báo tụt cache, tốc độ `tok/s`, Nhịp hạn mức tuần 7 ngày, Heatmap 30 ngày (Desktop + CLI), nhánh Git/Worktree không cần cài `git`, đồng bộ **Swarm 3 tầng** (`plan.json`/`view.json`) và xuất hội thoại ra Markdown có ẩn PII.
- **Tầng 2 (Tùy chọn CDP 120fps):** Kính `Zero Live Blur`, viền sáng khung chat khi AI làm việc, Khiên Che Mật (`Alt+Shift+P`), âm báo WebAudio `0 KB`, Lò rèn OKLCH và nạp động mọi gói chủ đề **`.agytheme` v3.0** (bao gồm đóng gói chuyển đổi trực tiếp từ kho `antigravity-shinobu-theme` qua `scripts/pack_theme_bundle.js`).

---

## License

Licensed under the [MIT License](LICENSE). Antigravity is a trademark of Google LLC; this project is an independent community plugin not affiliated with Google LLC.
