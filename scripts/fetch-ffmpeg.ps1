param(
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$binaries = Join-Path $root "src-tauri/binaries"
$target = Join-Path $binaries "ffmpeg-x86_64-pc-windows-msvc.exe"
$license = Join-Path $binaries "FFMPEG-LICENSE.txt"
$url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"

New-Item -ItemType Directory -Force -Path $binaries | Out-Null

if (-not $Force -and (Test-Path -LiteralPath $target -PathType Leaf) -and (Test-Path -LiteralPath $license -PathType Leaf)) {
  $sizeMb = [math]::Round((Get-Item -LiteralPath $target).Length / 1MB, 1)
  Write-Host "Using existing FFmpeg payload: $target ($sizeMb MB)"
  return
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("hibiki-ffmpeg-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $temp | Out-Null
try {
  $zip = Join-Path $temp "ffmpeg-release-essentials.zip"
  Write-Host "Downloading FFmpeg essentials build from $url"
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $temp -Force

  $ffmpeg = Get-ChildItem -Path $temp -Recurse -Filter "ffmpeg.exe" -File | Select-Object -First 1
  if (-not $ffmpeg) {
    throw "ffmpeg.exe was not found in the downloaded FFmpeg archive."
  }
  $licenseFile = Get-ChildItem -Path $temp -Recurse -Filter "LICENSE" -File | Select-Object -First 1
  Copy-Item -LiteralPath $ffmpeg.FullName -Destination $target -Force
  if ($licenseFile) {
    Copy-Item -LiteralPath $licenseFile.FullName -Destination $license -Force
  }

  $sizeMb = [math]::Round((Get-Item -LiteralPath $target).Length / 1MB, 1)
  Write-Host "FFmpeg payload ready: $target ($sizeMb MB)"
} finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
