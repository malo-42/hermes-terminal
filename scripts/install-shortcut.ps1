# Installs the executable into %LOCALAPPDATA%\Programs\Hermes Terminal and creates
# shortcuts on the Desktop and in the Start menu.
# Usage (Windows PowerShell): powershell -ExecutionPolicy Bypass -File .\scripts\install-shortcut.ps1

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot "release-windows\hermes-terminal.exe"
if (-not (Test-Path -LiteralPath $source)) {
    throw "Executable not found: $source"
}

if (Get-Process -Name "hermes-terminal" -ErrorAction SilentlyContinue) {
    throw "Close Hermes Terminal first, then run this script again."
}

$installDir = Join-Path $env:LOCALAPPDATA "Programs\Hermes Terminal"
New-Item -ItemType Directory -Force -Path $installDir | Out-Null

$target = Join-Path $installDir "hermes-terminal.exe"
Copy-Item -LiteralPath $source -Destination $target -Force

$shell = New-Object -ComObject WScript.Shell

function New-HermesShortcut([string]$shortcutPath) {
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $target
    $shortcut.WorkingDirectory = $installDir
    $shortcut.IconLocation = "$target,0"
    $shortcut.Description = "Hermes Terminal"
    $shortcut.WindowStyle = 1
    $shortcut.Save()
}

$desktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "Hermes Terminal.lnk"
$startMenuShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "Hermes Terminal.lnk"
New-HermesShortcut $desktopShortcut
New-HermesShortcut $startMenuShortcut

Write-Host "Hermes Terminal installed: $target" -ForegroundColor Green
Write-Host "Desktop shortcut: $desktopShortcut" -ForegroundColor Green
Write-Host "Start menu shortcut: $startMenuShortcut" -ForegroundColor Green
