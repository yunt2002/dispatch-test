param([Parameter(Mandatory=$true)][string]$ProgressPath)
$ErrorActionPreference = 'Stop'

function Set-Stage([string]$Stage) {
  @{ stage = $Stage } | ConvertTo-Json -Compress | Set-Content -LiteralPath $ProgressPath -Encoding UTF8
}
function Test-Python([string]$PythonW) {
  if ($PythonW -match '\\Microsoft\\WindowsApps\\') { return $false }
  if (-not $PythonW -or -not (Test-Path -LiteralPath $PythonW -PathType Leaf)) { return $false }
  $pythonExe = Join-Path (Split-Path -Parent $PythonW) 'python.exe'
  if (-not (Test-Path -LiteralPath $pythonExe -PathType Leaf)) { return $false }
  try {
    $check = Start-Process -FilePath $pythonExe -ArgumentList @('-c', '"import sys;sys.exit(sys.version_info<(3,9))"') -PassThru -WindowStyle Hidden
    if (-not $check.WaitForExit(8000)) { return $false }
    return $check.ExitCode -eq 0
  } catch { return $false }
}

try {
  Set-Stage 'python-check'
  $python = Get-Command pythonw.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
  if (-not (Test-Python $python)) { $python = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper\Python314\pythonw.exe' }
  if (-not (Test-Python $python)) {
    $root = Join-Path $env:LOCALAPPDATA 'Programs\Python'
    $python = Get-ChildItem -LiteralPath $root -Directory -Filter 'Python3*' -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'pythonw.exe' } |
      Where-Object { Test-Python $_ } | Select-Object -First 1
  }
  if (-not $python) {
    $registryPaths = @('HKCU:\Software\Python\PythonCore\*\InstallPath', 'HKLM:\Software\Python\PythonCore\*\InstallPath', 'HKLM:\Software\WOW6432Node\Python\PythonCore\*\InstallPath')
    $python = Get-ItemProperty -Path $registryPaths -ErrorAction SilentlyContinue |
      ForEach-Object { if ($_.'(default)') { Join-Path $_.'(default)' 'pythonw.exe' } } |
      Where-Object { Test-Python $_ } | Select-Object -First 1
  }
  if (-not $python) {
    Set-Stage 'python-download'
    $pythonSetup = Join-Path $PSScriptRoot 'Install-Python.ps1'
    if (-not (Test-Path -LiteralPath $pythonSetup -PathType Leaf)) { throw 'python-files' }
    $setupProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $pythonSetup + '"'), '-ProgressPath', ('"' + $ProgressPath + '"')) -PassThru -WindowStyle Hidden
    if (-not $setupProcess.WaitForExit(660000)) { throw 'python-timeout' }
    $python = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper\Python314\pythonw.exe'
    if ($setupProcess.ExitCode -ne 0 -or -not (Test-Python $python)) { throw 'python-failed' }
  }
  Set-Stage 'helper-install'
  $env:PYTHONW = $python
  $env:DEST = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper'
  $installer = Join-Path $PSScriptRoot 'Install-Helper.ps1'
  if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) { throw 'helper-files' }
  $process = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $installer + '"')) -PassThru -WindowStyle Hidden
  if (-not $process.WaitForExit(30000)) { throw 'helper-timeout' }
  if ($process.ExitCode -ne 0) { throw 'helper-failed' }
  Set-Stage 'complete'
  exit 0
} catch {
  $errorCode = $_.Exception.Message
  $failedStage = ''
  try { $failedStage = (Get-Content -LiteralPath $ProgressPath -Raw -Encoding UTF8 | ConvertFrom-Json).stage } catch { }
  try { @{ stage = 'error'; code = $errorCode; failedStage = $failedStage } | ConvertTo-Json -Compress | Set-Content -LiteralPath $ProgressPath -Encoding UTF8 } catch { }
  exit 1
}
