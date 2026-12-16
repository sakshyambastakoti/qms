# Launch the QMS Browser Shell Overlay as a compact borderless app window
$url = "http://displaysystem.localhost:8787"
$edgePaths = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe"
)
$edge = $edgePaths | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edge) {
    Start-Process $edge -ArgumentList "--app=$url", "--window-size=560,720"
} else {
    Start-Process $url
}
