# Checks the Windows/WSL environment before launching Hermes Terminal.
# Usage: powershell -ExecutionPolicy Bypass -File .\scripts\preflight.ps1
# Exits with code 1 when a required component is missing.

$ErrorActionPreference = "Continue"
$problems = New-Object System.Collections.Generic.List[string]

function Section([string]$title) {
    Write-Host ""
    Write-Host "== $title ==" -ForegroundColor Cyan
}

Section "Build tools"
foreach ($tool in @("node", "npm", "rustc", "cargo")) {
    $command = Get-Command $tool -ErrorAction SilentlyContinue
    if ($command) {
        $version = (& $tool --version 2>$null | Select-Object -First 1)
        Write-Host ("OK   {0}: {1}" -f $tool, $version) -ForegroundColor Green
    } else {
        Write-Host ("KO   {0} not found in PATH" -f $tool) -ForegroundColor Red
        $problems.Add("$tool not found in PATH")
    }
}

if (Get-Command rustup -ErrorAction SilentlyContinue) {
    $targets = (& rustup target list --installed 2>$null)
    if ($targets -contains "x86_64-pc-windows-msvc") {
        Write-Host "OK   Rust target x86_64-pc-windows-msvc is installed" -ForegroundColor Green
    } else {
        Write-Host "KO   Rust target x86_64-pc-windows-msvc is missing (rustup target add x86_64-pc-windows-msvc)" -ForegroundColor Red
        $problems.Add("Rust target x86_64-pc-windows-msvc is missing")
    }
}

Section "WSL distributions (the star marks the default one)"
wsl.exe --list --verbose
if ($LASTEXITCODE -ne 0) {
    Write-Host "KO   WSL is not available or no distribution is installed." -ForegroundColor Red
    exit 1
}

Section "Default distribution"
$distro = (wsl.exe -e printenv WSL_DISTRO_NAME 2>$null)
if ([string]::IsNullOrWhiteSpace(($distro -join ""))) {
    Write-Host "KO   no default distribution detected." -ForegroundColor Red
    $problems.Add("no default WSL distribution")
} else {
    Write-Host ("OK   {0}" -f ($distro -join " ")) -ForegroundColor Green
}

Section "Hermes in the default distribution"
$hermes = (wsl.exe -e bash -lic 'type -P hermes' 2>$null)
if ([string]::IsNullOrWhiteSpace(($hermes -join ""))) {
    Write-Host "KO   hermes not found via 'bash -lic type -P hermes'." -ForegroundColor Red
    Write-Host "     If it is a shell alias or function, the app needs to be adapted." -ForegroundColor Yellow
    $problems.Add("hermes not found via type -P hermes")
} else {
    Write-Host ("OK   {0}" -f ($hermes -join " ")) -ForegroundColor Green
    wsl.exe -e bash -lic 'hermes --version' 2>$null | ForEach-Object { Write-Host "     $_" }
}

Section "Docker"
$dockerWsl = (wsl.exe -e docker version --format '{{.Server.Version}}' 2>$null)
$dockerWslOk = ($LASTEXITCODE -eq 0) -and -not [string]::IsNullOrWhiteSpace(($dockerWsl -join ""))
if ($dockerWslOk) {
    Write-Host ("OK   docker in WSL: {0}" -f ($dockerWsl -join " ")) -ForegroundColor Green
} else {
    Write-Host "KO   docker unreachable from WSL (Docker Desktop integration or engine inside the distro)." -ForegroundColor Yellow
}

$dockerWinOk = $false
if (Get-Command docker.exe -ErrorAction SilentlyContinue) {
    $dockerWin = (docker.exe version --format '{{.Server.Version}}' 2>$null)
    $dockerWinOk = ($LASTEXITCODE -eq 0) -and -not [string]::IsNullOrWhiteSpace(($dockerWin -join ""))
    if ($dockerWinOk) {
        Write-Host ("OK   docker.exe: {0}" -f ($dockerWin -join " ")) -ForegroundColor Green
    } else {
        Write-Host "KO   docker.exe is present but the daemon is unreachable." -ForegroundColor Yellow
    }
} else {
    Write-Host "KO   docker.exe is not in PATH." -ForegroundColor Yellow
}

if (-not ($dockerWslOk -or $dockerWinOk)) {
    $problems.Add("Docker unreachable (neither wsl -e docker nor docker.exe)")
}

if ($dockerWslOk -or $dockerWinOk) {
    Section "Running containers whose name starts with hermes-"
    if ($dockerWslOk) {
        $containers = (wsl.exe -e docker ps --format '{{.Names}}' 2>$null | Where-Object { $_ -like "hermes-*" })
    } else {
        $containers = (docker.exe ps --format '{{.Names}}' 2>$null | Where-Object { $_ -like "hermes-*" })
    }
    if ($containers) {
        $containers | ForEach-Object { Write-Host "     $_" }
    } else {
        Write-Host "     (no hermes-* container is running right now)"
    }
}

Write-Host ""
if ($problems.Count -gt 0) {
    Write-Host "Preflight failed:" -ForegroundColor Red
    $problems | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }
    exit 1
}

Write-Host "Preflight OK." -ForegroundColor Green
exit 0
