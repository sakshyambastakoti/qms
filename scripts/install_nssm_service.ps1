# Install QMS Local Bridge as an auto-starting Windows Service via NSSM
# Run as Administrator. Requires nssm.exe in PATH or pass -NssmPath.
param(
    [string]$ServiceName = "TokenDisplayBridge",
    [string]$NssmPath    = "nssm.exe",
    [string]$BridgeDir   = (Resolve-Path (Join-Path $PSScriptRoot "..\bridge")).Path
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw "Please run this script as Administrator."
}

$nssmCmd = Get-Command $NssmPath -ErrorAction SilentlyContinue
if (-not $nssmCmd) {
    throw "NSSM not found ('$NssmPath'). Download from https://nssm.cc/download and place nssm.exe in PATH or pass -NssmPath."
}

$nodeCmd = (Get-Command node.exe -ErrorAction Stop).Source
$serverJs = Join-Path $BridgeDir "server.js"
$logDir = Join-Path $BridgeDir "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Remove existing service if reinstalling
& $nssmCmd.Source stop $ServiceName 2>$null
& $nssmCmd.Source remove $ServiceName confirm 2>$null

& $nssmCmd.Source install $ServiceName $nodeCmd "`"$serverJs`""
& $nssmCmd.Source set $ServiceName AppDirectory $BridgeDir
& $nssmCmd.Source set $ServiceName DisplayName "QMS CYD Token Display Bridge"
& $nssmCmd.Source set $ServiceName Description "Localhost bridge, DPAPI auth, ESP-LINK watchdog, and offline PCM voice engine for CYD QMS"
& $nssmCmd.Source set $ServiceName Start SERVICE_DELAYED_AUTO_START
& $nssmCmd.Source set $ServiceName AppExit Default Restart
& $nssmCmd.Source set $ServiceName AppRestartDelay 3000
& $nssmCmd.Source set $ServiceName AppStdout (Join-Path $logDir "bridge-stdout.log")
& $nssmCmd.Source set $ServiceName AppStderr (Join-Path $logDir "bridge-stderr.log")
& $nssmCmd.Source set $ServiceName AppRotateFiles 1
& $nssmCmd.Source set $ServiceName AppRotateBytes 1048576

& $nssmCmd.Source start $ServiceName
Write-Host "[NSSM] Service '$ServiceName' installed and started (Delayed Auto-Start, 3000ms restart)." -ForegroundColor Green
