$ErrorActionPreference = "Stop"
$BinDir = Join-Path $PSScriptRoot "..\src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

Write-Host "=== Downloading yt-dlp.exe ===" -ForegroundColor Cyan
$ytdlpUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
Invoke-WebRequest -Uri $ytdlpUrl -OutFile (Join-Path $BinDir "yt-dlp.exe") -UseBasicParsing
Write-Host "Saved yt-dlp.exe" -ForegroundColor Green

Write-Host "=== Downloading FFmpeg (essentials build with ffmpeg.exe + ffprobe.exe) ===" -ForegroundColor Cyan
$zipPath = Join-Path $env:TEMP "ffmpeg-release-essentials.zip"
$extractDir = Join-Path $env:TEMP "ffmpeg-extract-openbox"
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }

$ffmpegUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
Invoke-WebRequest -Uri $ffmpegUrl -OutFile $zipPath -UseBasicParsing
Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

$ffmpegExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
$ffprobeExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ffprobe.exe" | Select-Object -First 1

if ($ffmpegExe) {
    Copy-Item $ffmpegExe.FullName -Destination (Join-Path $BinDir "ffmpeg.exe") -Force
    Write-Host "Saved ffmpeg.exe" -ForegroundColor Green
}
if ($ffprobeExe) {
    Copy-Item $ffprobeExe.FullName -Destination (Join-Path $BinDir "ffprobe.exe") -Force
    Write-Host "Saved ffprobe.exe" -ForegroundColor Green
}

Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "`nDone! Bundled sidecars in ${BinDir}:" -ForegroundColor Cyan
Get-ChildItem $BinDir | Format-Table Name, @{Label="Size (MB)";Expression={[math]::Round($_.Length / 1MB, 1)}}
