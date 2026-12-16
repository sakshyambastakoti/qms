# Phase 0: Pre-Deployment Site Audit (Windows Counter PC)
# Run in PowerShell before quoting/buying final hardware or deploying.
$ErrorActionPreference = "Continue"

Write-Host "=== 1. OS Edition & Build ===" -ForegroundColor Cyan
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber, OSArchitecture | Format-List

Write-Host "=== 2. Active Directory / Domain Status ===" -ForegroundColor Cyan
systeminfo | findstr /B /C:"Domain"
if (Get-Command dsregcmd -ErrorAction SilentlyContinue) {
    dsregcmd /status | findstr /C:"AzureAdJoined" /C:"DomainJoined"
}
$wcm = Get-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WcmSvc\GroupPolicy" -ErrorAction SilentlyContinue
if ($wcm) {
    Write-Host "WCM GroupPolicy: fMinimizeConnections=$($wcm.fMinimizeConnections), fBlockNonDomain=$($wcm.fBlockNonDomain)"
} else {
    Write-Host "WCM GroupPolicy keys not currently set (will configure in Phase 1)."
}

Write-Host "`n=== 3. Network Adapters & MAC Addresses ===" -ForegroundColor Cyan
Get-NetAdapter | Select-Object Name, InterfaceDescription, Status, LinkSpeed, MacAddress | Format-Table -AutoSize

Write-Host "=== 4. Wi-Fi Interfaces, Bands & Channels ===" -ForegroundColor Cyan
netsh wlan show interfaces

Write-Host "=== 5. IPv4 Default Routes & Forwarding ===" -ForegroundColor Cyan
Get-NetIPInterface -AddressFamily IPv4 | Select-Object InterfaceAlias, InterfaceMetric, Dhcp, Forwarding | Format-Table -AutoSize
Get-NetRoute -AddressFamily IPv4 -DestinationPrefix "0.0.0.0/0" | Select-Object InterfaceAlias, NextHop, RouteMetric | Format-Table -AutoSize
