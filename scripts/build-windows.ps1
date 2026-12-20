$ErrorActionPreference = "Stop"

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$Program,
    [Parameter(Mandatory = $true)][string[]]$ToolArgs
  )

  Write-Host "> $Program $($ToolArgs -join ' ')"
  & $Program @ToolArgs
  if ($LASTEXITCODE -ne 0) {
    throw "$Program failed with exit code $LASTEXITCODE"
  }
}

Invoke-Checked "bun" @("install", "--frozen-lockfile")
& (Join-Path $PSScriptRoot "fetch-ffmpeg.ps1")
Invoke-Checked "python" @("-m", "pip", "install", "--upgrade", "pip")
if (-not (Get-Command "uv" -ErrorAction SilentlyContinue)) {
  Invoke-Checked "python" @("-m", "pip", "install", "--upgrade", "uv")
}
Invoke-Checked "uv" @("sync", "--project", "services", "--extra", "build")
Invoke-Checked "rustup" @("target", "add", "x86_64-pc-windows-msvc")
$ffmpegPayload = "src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe"
$ffmpegLicense = "src-tauri/binaries/FFMPEG-LICENSE.txt"
$nsisTemplate = "src-tauri/nsis/installer.nsi"
foreach ($path in @($ffmpegPayload, $ffmpegLicense, $nsisTemplate)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Required Windows packaging input was not found: $path"
  }
}

Invoke-Checked "bun" @("run", "tauri", "build", "--bundles", "nsis")

$installerDirectory = "src-tauri/target/release/bundle/nsis"
$installer = Get-ChildItem -Path $installerDirectory -Filter "*.exe" -File |
  Where-Object { $_.Name -notlike "hibiki-ytmusic-sidecar*" } |
  Select-Object -First 1
$appExecutable = "src-tauri/target/release/hibiki-20.exe"
$sidecarExecutable = "services/dist/hibiki-ytmusic-sidecar.exe"
$runtimeFfmpeg = "src-tauri/target/release/ffmpeg.exe"
$runtimeLicense = "src-tauri/target/release/FFMPEG-LICENSE.txt"

# Raw app executable bundle needs FFmpeg next to it too; NSIS installs its own
# copy conditionally through the installer template.
if (Test-Path -LiteralPath $appExecutable -PathType Leaf) {
  Copy-Item -LiteralPath $ffmpegPayload -Destination $runtimeFfmpeg -Force
  Copy-Item -LiteralPath $ffmpegLicense -Destination $runtimeLicense -Force
}

foreach ($path in @($installer.FullName, $appExecutable, $sidecarExecutable, $runtimeFfmpeg, $runtimeLicense)) {
  if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Expected Windows build output was not created: $path"
  }
}

if ($installer.Length -lt 10MB) {
  throw "Installer is unexpectedly small ($($installer.Length) bytes); FFmpeg payload may be missing."
}

Write-Host "Windows build completed:"
Write-Host "Installer: $($installer.FullName)"
Write-Host "App: $appExecutable"
Write-Host "Bundled FFmpeg: $runtimeFfmpeg"
Write-Host "Python sidecar: $sidecarExecutable"
