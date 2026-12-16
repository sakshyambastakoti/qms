# Phase 1: Configure Dual-Wi-Fi Multihoming (ESP-LINK) & WCM Policies on Windows
# MUST be run in an elevated (Administrator) PowerShell prompt.
param(
    [string]$CurrentAdapterName = "Wi-Fi 2",
    [string]$EspLinkName        = "ESP-LINK",
    [string]$OfficeAdapterName  = "Wi-Fi",
    [string]$EspSsid            = "TOK-DISPLAY-01",
    [string]$OfficeSsid         = "",
    [string]$StaticIp           = "192.168.147.2",
    [int]$PrefixLength          = 24,
    [int]$Metric                = 500
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw "Please run this script as Administrator."
}

Write-Host "[1/6] Checking adapter '$CurrentAdapterName' / '$EspLinkName'..." -ForegroundColor Cyan
$adapter = Get-NetAdapter -Name $EspLinkName -ErrorAction SilentlyContinue
if (-not $adapter) {
    $adapter = Get-NetAdapter -Name $CurrentAdapterName -ErrorAction SilentlyContinue
    if (-not $adapter) {
        Get-NetAdapter | Format-Table Name, InterfaceDescription, MacAddress, Status
        throw "Could not find adapter '$CurrentAdapterName' or '$EspLinkName'. Pass -CurrentAdapterName '<exact name>'."
    }
    Rename-NetAdapter -Name $CurrentAdapterName -NewName $EspLinkName
    $adapter = Get-NetAdapter -Name $EspLinkName
}

Write-Host "    Adapter: $($adapter.Name) | MAC: $($adapter.MacAddress) | Desc: $($adapter.InterfaceDescription)" -ForegroundColor Green
Write-Host "    IMPORTANT: Save MAC '$($adapter.MacAddress)' for CYD Serial 'SET_MAC $($adapter.MacAddress -replace '-', ':')'!" -ForegroundColor Yellow

Write-Host "[2/6] Configuring Wi-Fi profile isolation & auto-connect..." -ForegroundColor Cyan
netsh wlan set profileparameter name="$EspSsid" interface="$EspLinkName" connectionmode=auto 2>$null
netsh wlan delete profile name="$EspSsid" interface="$OfficeAdapterName" 2>$null
if (-not [string]::IsNullOrWhiteSpace($OfficeSsid)) {
    netsh wlan delete profile name="$OfficeSsid" interface="$EspLinkName" 2>$null
}

Write-Host "[3/6] Assigning static IP $StaticIp/$PrefixLength (NO gateway, NO DNS, metric $Metric)..." -ForegroundColor Cyan
Set-NetIPInterface -InterfaceAlias $EspLinkName -Dhcp Disabled -InterfaceMetric $Metric
Remove-NetIPAddress -InterfaceAlias $EspLinkName -AddressFamily IPv4 -Confirm:$false -ErrorAction SilentlyContinue
New-NetIPAddress -InterfaceAlias $EspLinkName -IPAddress $StaticIp -PrefixLength $PrefixLength | Out-Null
Set-DnsClientServerAddress -InterfaceAlias $EspLinkName -ResetServerAddresses
Disable-NetAdapterBinding -Name $EspLinkName -ComponentID ms_tcpip6 -ErrorAction SilentlyContinue

Write-Host "[4/6] Disabling Windows Connection Manager (WCM) auto-disconnect policies..." -ForegroundColor Cyan
reg add "HKLM\SOFTWARE\Policies\Microsoft\Windows\WcmSvc\GroupPolicy" /v fMinimizeConnections /t REG_DWORD /d 0 /f | Out-Null
reg add "HKLM\SOFTWARE\Policies\Microsoft\Windows\WcmSvc\Local" /v fMinimizeConnections /t REG_DWORD /d 0 /f | Out-Null
reg add "HKLM\SOFTWARE\Policies\Microsoft\Windows\WcmSvc\GroupPolicy" /v fBlockNonDomain /t REG_DWORD /d 0 /f | Out-Null

Write-Host "[5/6] Disabling USB selective suspend on active power plan..." -ForegroundColor Cyan
powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 | Out-Null
powercfg /SETDCVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 | Out-Null
powercfg /SETACTIVE SCHEME_CURRENT | Out-Null
Write-Host "    Reminder: Also turn OFF 'Random hardware addresses' for '$EspLinkName' in Windows Settings -> Wi-Fi -> Hardware properties," -ForegroundColor Yellow
Write-Host "    and uncheck 'Allow the computer to turn off this device to save power' in Device Manager for the USB dongle & USB Root Hubs." -ForegroundColor Yellow

Write-Host "[6/6] Verifying split routing & zero IP forwarding..." -ForegroundColor Cyan
Find-NetRoute -RemoteIPAddress 8.8.8.8 | Select-Object InterfaceAlias, NextHop | Format-Table -AutoSize
Find-NetRoute -RemoteIPAddress 192.168.147.1 | Select-Object InterfaceAlias, NextHop | Format-Table -AutoSize
Get-NetIPInterface -AddressFamily IPv4 | Select-Object InterfaceAlias, Forwarding | Format-Table -AutoSize
