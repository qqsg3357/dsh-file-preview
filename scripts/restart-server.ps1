# Self-restart helper for the dsh web server (only needed for HOST-side
# plugin changes: client bundle changes hot-reload via HMR, and
# cordis.patch.yml changes hot-apply via the profile patch watcher).
#
# Delays 45s first so the agent turn that launched it can finish and persist.
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restart-server.ps1
param(
  [int]$Port = 3080,
  [int]$DelaySeconds = 45,
  [string]$WorkingDirectory = (Get-Location).Path,
  [string]$DshCommand = (Join-Path $env:APPDATA 'npm\dsh.cmd')
)

$ErrorActionPreference = 'Continue'
$log = Join-Path $PSScriptRoot 'restart-verify.log'

"=== restart run at $(Get-Date -Format o) ===" | Set-Content -Encoding UTF8 $log
Start-Sleep -Seconds $DelaySeconds

# 1. stop the current server (owner of the port), only when it really is dsh
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)" -ErrorAction SilentlyContinue
  if ($proc -and $proc.CommandLine -match 'dsh') {
    "stopping old server pid $($listener.OwningProcess)" | Add-Content -Encoding UTF8 $log
    Stop-Process -Id $listener.OwningProcess -Force
  } else {
    "port owner is not dsh (pid $($listener.OwningProcess)); aborting" | Add-Content -Encoding UTF8 $log
    exit 1
  }
} else {
  "no listener on port $Port; starting fresh" | Add-Content -Encoding UTF8 $log
}

# 2. wait for the port to free
$deadline = (Get-Date).AddSeconds(20)
while ((Get-Date) -lt $deadline) {
  if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 400
}

# 3. start the new server (visible console window, Ctrl+C to stop)
Start-Process -FilePath $DshCommand -ArgumentList 'web' -WorkingDirectory $WorkingDirectory
"started new dsh web" | Add-Content -Encoding UTF8 $log

# 4. wait until it answers
$up = $false
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/" -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $up = $true; break }
  } catch { Start-Sleep -Milliseconds 500 }
}
"server up: $up" | Add-Content -Encoding UTF8 $log

# 5. verify the plugin endpoints
if ($up) {
  $checks = @(
    '/plugins/dsh-file-preview/client.js',
    ('/preview/file?path=' + [uri]::EscapeDataString((Join-Path $WorkingDirectory 'README.md')) + '&cwd=' + [uri]::EscapeDataString($WorkingDirectory))
  )
  foreach ($u in $checks) {
    try {
      $resp = Invoke-WebRequest -UseBasicParsing -Uri ("http://127.0.0.1:$Port" + $u) -TimeoutSec 8
      "  $u -> $($resp.StatusCode) len=$($resp.RawContentLength)" | Add-Content -Encoding UTF8 $log
    } catch {
      $code = $null
      try { $code = $_.Exception.Response.StatusCode.value__ } catch {}
      "  $u -> $code $($_.Exception.Message)" | Add-Content -Encoding UTF8 $log
    }
  }
  try {
    $html = (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/" -TimeoutSec 8).Content
    "  boot manifest mentions plugin: $($html.Contains('dsh-file-preview'))" | Add-Content -Encoding UTF8 $log
  } catch {
    "  boot manifest check failed: $($_.Exception.Message)" | Add-Content -Encoding UTF8 $log
  }
}
"done" | Add-Content -Encoding UTF8 $log
