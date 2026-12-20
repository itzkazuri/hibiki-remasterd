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
Invoke-Checked "python" @("-m", "pip", "install", "--upgrade", "pip")
if (-not (Get-Command "uv" -ErrorAction SilentlyContinue)) {
  Invoke-Checked "python" @("-m", "pip", "install", "--upgrade", "uv")
}
Invoke-Checked "uv" @("sync", "--project", "services", "--extra", "build")
Invoke-Checked "rustup" @("target", "add", "x86_64-pc-windows-msvc")
$nsisTemplate = "src-tauri/nsis/installer.nsi"
if (-not (Test-Path -LiteralPath $nsisTemplate -PathType Leaf)) {
  throw "Required Windows packaging input was not found: $nsisTemplate"
}

Invoke-Checked "bun" @("run", "tauri", "build", "--bundles", "nsis")

$installerDirectory = "src-tauri/target/release/bundle/nsis"
$installer = Get-ChildItem -Path $installerDirectory -Filter "*.exe" -File |
  Where-Object { $_.Name -notlike "hibiki-ytmusic-sidecar*" } |
  Select-Object -First 1
$appExecutable = "src-tauri/target/release/hibiki-20.exe"
$sidecarExecutable = "services/dist/hibiki-ytmusic-sidecar.exe"

foreach ($path in @($installer.FullName, $appExecutable, $sidecarExecutable)) {
  if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Expected Windows build output was not created: $path"
  }
}

if ($installer.Length -lt 5MB) {
  throw "Installer is unexpectedly small ($($installer.Length) bytes)."
}

Write-Host "Windows build completed:"
Write-Host "Installer: $($installer.FullName)"
Write-Host "App: $appExecutable"
Write-Host "Python sidecar: $sidecarExecutable"
