param(
    [switch]$EnableCdp
)

$ErrorActionPreference = 'Stop'
$PluginRoot = Split-Path -Parent $PSScriptRoot
Write-Host "[install-win] Installing Cockpit & Theme Studio from $PluginRoot"

& node "$PluginRoot\scripts\build_payload.js"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$ConfigFile = Join-Path $env:USERPROFILE ".gemini\config\config.json"
$ConfigDir = Split-Path -Parent $ConfigFile
if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null }

$cfg = if (Test-Path $ConfigFile) {
    Get-Content $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
    [PSCustomObject]@{}
}
if (-not $cfg.sidecars) {
    $cfg | Add-Member -NotePropertyName sidecars -NotePropertyValue ([PSCustomObject]@{})
}
$sidecarKey = 'antigravity-cockpit/cockpit'
if (-not $cfg.sidecars.PSObject.Properties[$sidecarKey]) {
    $cfg.sidecars | Add-Member -NotePropertyName $sidecarKey -NotePropertyValue ([PSCustomObject]@{ enabled = $true })
} else {
    $cfg.sidecars.$sidecarKey.enabled = $true
}
$jsonOut = ($cfg | ConvertTo-Json -Depth 12) -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($ConfigFile, $jsonOut + "`n", (New-Object System.Text.UTF8Encoding $false))
Write-Host "[install-win] Enabled native sidecar '$sidecarKey' in $ConfigFile (Tier-1 Zero-CDP ready!)."

if ($EnableCdp) {
    Write-Host "[install-win] Tier-2 CDP requested: launch Antigravity with --remote-debugging-port=0 to unlock 120fps Live Visual Engine."
}

& node "$PluginRoot\scripts\verify_cdp.js"
