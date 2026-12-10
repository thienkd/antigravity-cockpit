# Security Policy & Architecture (`SECURITY.md`)

## Supported Versions

| Version | Supported | Runtime Requirement |
| :--- | :---: | :--- |
| `1.x` (`main`) | Yes | Node.js `>= 22.0.0` (Zero NPM Dependencies) |

---

## Defense-in-Depth Architecture

**Cockpit & Theme Studio (`antigravity-cockpit`)** operates as a **Local-First, Opt-In Network** plugin with zero third-party NPM dependencies (`dependencies: {}`).

### 1. Local-First & Opt-In Network Policy (`AGY_OFFLINE_ONLY=1`)
- **Zero Background Internet Calls by Default**: Neither the daemon/sidecar, MCP server, hooks, nor injected renderer payload makes outbound internet requests automatically.
- **Explicit User Opt-In Only**: Release update checks (`https://api.github.com/repos/thienkd/antigravity-cockpit/releases/latest`) or remote `.agytheme` pack fetches execute **only** when explicitly triggered by the user, enforce strict HTTPS + SHA-256 + semver/URL allowlists, and never auto-execute remote code.
- **Hard Offline Kill-Switch**: Setting `AGY_OFFLINE_ONLY=1` (or `"offlineOnly": true` in config) disables all outbound HTTPS code paths completely.
- **CI-Only Compatibility Radar**: `.github/workflows/agy-radar.yml` runs solely on GitHub Actions servers — zero traffic from end-user machines.

### 2. Loopback HTTP, Sidecar UI & Strict Request Limits
- **Loopback & Host Pinning**: Local server binds exclusively to `127.0.0.1` on an ephemeral OS port (or `ANTIGRAVITY_SIDECAR_WEB_PORT` in sidecar mode). Mismatched `Host` headers receive `403 Forbidden`.
- **256-Bit Ephemeral Closure Token**: Generated via `crypto.randomBytes(32)` in memory, isolated inside a JavaScript closure (`__AGY_COCKPIT_SEC__`, never exposed on `window`), verified via `crypto.timingSafeEqual` on `X-Agy-Token` / `X-Sidecar-Token`.
- **No Wildcard CORS & Strict Body Caps**: POST endpoints enforce tight byte caps, immediately pause streams and clear buffers on overflow, return `413 Payload Too Large` with `Connection: close`, and destroy the request stream (`req.destroy()`).
- **Proxy Isolation**: Both `mcp_config.json` and `sidecars/cockpit/sidecar.json` set `NODE_USE_ENV_PROXY=0` so corporate proxy variables cannot intercept `127.0.0.1` loopback traffic.

### 3. `.agytheme` v3.0 Pack Verification & Renderer Sanitization
- Every imported `.agytheme` package passes **Prototype-Pollution Stripping** (`__proto__`, `constructor`, `prototype`), **Magic-Byte Verification** (PNG/JPEG/WebP/GIF/GLB), **SVG XSS Sanitization** (strips `<script>`, `<foreignObject>`, `on*=`, `javascript:`, `<?xml-stylesheet?>`), **CSS URL/Value Allowlisting**, and strict byte caps before storage under `~/.gemini/antigravity/plugin_data/antigravity-cockpit/packs/`.
- All untrusted telemetry (`transcript.jsonl`, Git branch names, Swarm `plan.json`/`view.json`, custom quotes) renders strictly via `.textContent` (never `.innerHTML`).

### 4. Non-Gating Hooks & Swarm Prompt-Injection Immunity
- Registers only **5 non-blocking hooks** (`SessionStart`, `PreInvocation`, `PostToolUse`, `PostInvocation`, `Stop`) and deliberately **never** registers `PreToolUse`, ensuring tool-approval dialogs are never intercepted or auto-approved.
- Persona directives resolve strictly from closed enum registries (never interpolating untrusted theme/pack strings), automatically mute under Privacy Shield (`Alt+Shift+P`) or Deep Focus Mode, and **hard-exclude `monitor*` and `narrator*` Swarm workers** to protect Swarm board integrity.

### 5. Peace-Coexistence & Local Privacy
- Stores isolated plugin data under `~/.gemini/antigravity/plugin_data/antigravity-cockpit/` with `0600` POSIX permissions on logs and automatic PII redaction (`$HOME` -> `~`, UUID redaction).
- Never modifies Antigravity's application binaries or `app.asar`, never accesses OAuth tokens/Keychains, and coexists cleanly with sibling plugins (`data-agy-ext-root="antigravity-cockpit"`, never hiding `[data-agy-management-page]`).

---

## Reporting a Vulnerability

Please report security vulnerabilities privately via [GitHub Private Vulnerability Reporting](https://github.com/thienkd/antigravity-cockpit/security/advisories/new).
