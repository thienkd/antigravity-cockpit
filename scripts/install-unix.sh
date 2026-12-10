#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "[install-unix] Building Tier-2 payload for Cockpit & Theme Studio..."
node "${PLUGIN_ROOT}/scripts/build_payload.js"

CONFIG_FILE="${HOME}/.gemini/config/config.json"
mkdir -p "$(dirname "${CONFIG_FILE}")"

node -e '
const fs = require("node:fs");
const p = process.argv[1];
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) {}
if (!cfg.sidecars || typeof cfg.sidecars !== "object") cfg.sidecars = {};
cfg.sidecars["antigravity-cockpit/cockpit"] = Object.assign({}, cfg.sidecars["antigravity-cockpit/cockpit"] || {}, { enabled: true });
fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
' "${CONFIG_FILE}"

echo "[install-unix] Enabled native sidecar antigravity-cockpit/cockpit in ${CONFIG_FILE}."
node "${PLUGIN_ROOT}/scripts/verify_cdp.js"
