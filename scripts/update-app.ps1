# Replaces the installed Hermes Terminal executable and restarts the app.
# Called from WSL by the `hermes-terminal` CLI (scripts/hermes-terminal.sh).
# The swap runs in a detached helper so the calling Bash tab can print its
# message before the app closes.
param(
    [string]$Source,
    [switch]$RestartOnly
)

$ErrorActionPreference = "Stop"

function Resolve-InstalledExe {
    $installDir = Join-Path $env:LOCALAPPDATA "Programs\Hermes Terminal"
    $installed = Join-Path $installDir "hermes-terminal.exe"
    if (Test-Path -LiteralPath $installed) { return $installed }

    # Fall back to the shortcut target (installer or moved executable).
    $shell = New-Object -ComObject WScript.Shell
    foreach ($shortcutPath in @(
        (Join-Path ([Environment]::GetFolderPath("Desktop")) "Hermes Terminal.lnk"),
        (Join-Path ([Environment]::GetFolderPath("Programs")) "Hermes Terminal.lnk")
    )) {
        if (Test-Path -LiteralPath $shortcutPath) {
            $shortcutTarget = $shell.CreateShortcut($shortcutPath).TargetPath
            if ($shortcutTarget -and (Test-Path -LiteralPath $shortcutTarget)) {
                return $shortcutTarget
            }
        }
    }
    throw "Hermes Terminal is not installed yet: run scripts\install-shortcut.ps1 first."
}

function Quote([string]$value) {
    return $value.Replace("'", "''")
}

$target = Resolve-InstalledExe
$staged = ""

if (-not $RestartOnly) {
    if (-not $Source) { throw "Missing -Source <path to hermes-terminal.exe>." }
    if (-not (Test-Path -LiteralPath $Source)) { throw "Executable not found: $Source" }

    # Bring the executable into Windows' temp directory before WSL may shut down.
    $staged = Join-Path $env:TEMP "hermes-terminal-update.exe"
    Copy-Item -LiteralPath $Source -Destination $staged -Force
}

$helperPath = Join-Path $env:TEMP "hermes-terminal-updater.ps1"
$helper = @"
`$ErrorActionPreference = "SilentlyContinue"
Start-Sleep -Milliseconds 900

Stop-Process -Name "hermes-terminal" -Force
`$deadline = (Get-Date).AddSeconds(15)
while ((Get-Process -Name "hermes-terminal" -ErrorAction SilentlyContinue) -and ((Get-Date) -lt `$deadline)) {
    Start-Sleep -Milliseconds 200
}

`$target = '$(Quote $target)'
`$staged = '$(Quote $staged)'
if (`$staged) {
    `$same = (Test-Path -LiteralPath `$target) -and
        ((Get-FileHash -LiteralPath `$target).Hash -eq (Get-FileHash -LiteralPath `$staged).Hash)
    if (-not `$same) {
        for (`$attempt = 0; `$attempt -lt 50; `$attempt++) {
            try {
                Copy-Item -LiteralPath `$staged -Destination `$target -Force
                break
            } catch {
                Start-Sleep -Milliseconds 200
            }
        }
    }
    Remove-Item -LiteralPath `$staged -Force
}
Start-Process -FilePath `$target -WorkingDirectory (Split-Path -Parent `$target)
"@

Set-Content -LiteralPath $helperPath -Value $helper -Encoding UTF8

$argumentLine = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$helperPath`""
Start-Process -FilePath "powershell.exe" -WindowStyle Hidden -ArgumentList $argumentLine

if ($RestartOnly) {
    Write-Host "Restarting Hermes Terminal."
} else {
    Write-Host "Updating Hermes Terminal and restarting it."
}
