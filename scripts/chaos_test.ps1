# Phase 5: Live Chaos & Security Verification against real CYD (192.168.147.1) & Bridge (127.0.0.1:8787)
param(
    [string]$EspUrl    = "http://192.168.147.1",
    [string]$BridgeUrl = "http://127.0.0.1:8787"
)

$ErrorActionPreference = "Continue"

Write-Host "=== Test A: Localhost Boundary Check (expect 403 on wrong Host) ===" -ForegroundColor Cyan
try {
    Invoke-WebRequest -Uri "$BridgeUrl/api/bridge/status" -UseBasicParsing | Out-Null
    Write-Host "FAIL: Request without displaysystem.localhost:8787 Host succeeded!" -ForegroundColor Red
} catch {
    Write-Host "PASS: Rejected invalid Host ($($_.Exception.Response.StatusCode.value__))" -ForegroundColor Green
}

Write-Host "`n=== Test B: ESP Health Check ===" -ForegroundColor Cyan
$health = Invoke-RestMethod -Uri "$EspUrl/api/health" -TimeoutSec 3
$health | Format-List

Write-Host "=== Test C: Rapid 20 Token Updates via Bridge (expect settle on 020) ===" -ForegroundColor Cyan
$headers = @{
    Host   = "displaysystem.localhost:8787"
    Origin = "http://displaysystem.localhost:8787"
}
1..20 | ForEach-Object {
    $tok = $_.ToString("D3")
    $body = @{ request_id = "chaos-$_"; token = $tok; counter = "01"; announce = $false } | ConvertTo-Json
    Invoke-RestMethod -Uri "$BridgeUrl/api/bridge/token" -Method POST -Headers $headers -ContentType "application/json" -Body $body | Out-Null
}
Start-Sleep -Milliseconds 300
$afterHealth = Invoke-RestMethod -Uri "$EspUrl/api/health"
Write-Host "Final CYD displayed token: $($afterHealth.token)" -ForegroundColor ($afterHealth.token -eq "020" ? "Green" : "Red")

Write-Host "`n=== Test D: 6 Wrong PIN Attempts on /api/auth (expect 429 on 6th) ===" -ForegroundColor Cyan
1..6 | ForEach-Object {
    try {
        $null = Invoke-RestMethod -Uri "$EspUrl/api/challenge" -TimeoutSec 2
    } catch {}
    try {
        $bad = @{ hmac = ("0" * 64) } | ConvertTo-Json
        Invoke-WebRequest -Uri "$EspUrl/api/auth" -Method POST -ContentType "application/json" -Body $bad -UseBasicParsing | Out-Null
    } catch {
        $code = $_.Exception.Response.StatusCode.value__
        Write-Host "Attempt $_ -> HTTP $code"
    }
}
