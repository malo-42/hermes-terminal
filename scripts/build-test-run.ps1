# All-in-one: preflight, npm install, unit tests, frontend build,
# Playwright E2E tests, Windows Tauri build + NSIS installer, then launch.
# Usage: powershell -ExecutionPolicy Bypass -File .\scripts\build-test-run.ps1

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

function Invoke-Step {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][scriptblock]$Action
    )

    Write-Host ""
    Write-Host "=== $Name ===" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed (exit code $LASTEXITCODE)."
    }
}

Invoke-Step "Preflight WSL / Hermes / Docker / tools" {
    powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ProjectRoot "scripts\preflight.ps1")
}

Invoke-Step "Install npm dependencies" { npm install }
Invoke-Step "Unit tests" { npm test }
Invoke-Step "Frontend build" { npm run build }
Invoke-Step "Install Chromium for Playwright" { npx playwright install chromium }
Invoke-Step "Playwright E2E tests" { npx playwright test }
Invoke-Step "Windows build + NSIS installer" { npm run tauri build }

$exe = Join-Path $ProjectRoot "src-tauri\target\release\hermes-terminal.exe"
if (-not (Test-Path $exe)) {
    throw "Executable not found after the build: $exe"
}

$nsis = Join-Path $ProjectRoot "src-tauri\target\release\bundle\nsis"
Write-Host ""
Write-Host "OK: executable -> $exe" -ForegroundColor Green
if (Test-Path $nsis) {
    Write-Host "OK: installer -> $nsis" -ForegroundColor Green
}
Write-Host "Starting Hermes Terminal..." -ForegroundColor Green
Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe)
