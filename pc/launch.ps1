Set-Location -Path $PSScriptRoot

Get-Process -Name "bandmixer-mk2" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

$running = Get-NetTCPConnection -LocalPort 1420 -ErrorAction SilentlyContinue
if (-not $running) {
    Write-Host "UI server starting..." -ForegroundColor Cyan
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm.cmd run dev" -WindowStyle Hidden
    $count = 0
    while ($count -lt 30) {
        Start-Sleep -Milliseconds 500
        $check = Get-NetTCPConnection -LocalPort 1420 -ErrorAction SilentlyContinue
        if ($check) {
            break
        }
        $count++
    }
}

Write-Host "Launching BandMixer Mk2..." -ForegroundColor Green
Start-Process -FilePath "$PSScriptRoot\src-tauri\target\debug\bandmixer-mk2.exe" -WorkingDirectory "$PSScriptRoot"
