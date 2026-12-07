# Requires the installer-selected PYTHONW and DEST environment variables.
$ErrorActionPreference = 'Stop'
$destination = $env:DEST
$python = $env:PYTHONW
$helper = Join-Path $destination 'desktop_helper.py'
if (-not $destination -or -not (Test-Path -LiteralPath $python -PathType Leaf)) {
  throw 'Python or installation path is unavailable.'
}
New-Item -ItemType Directory -Force -Path $destination | Out-Null

# Stop only the previous copy of this helper; never stop unrelated Python programs.
$quotedHelper = '"' + $helper + '"'
$previous = @(Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.IndexOf($quotedHelper, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
foreach ($process in $previous) {
  Stop-Process -Id $process.ProcessId -ErrorAction Stop
  Wait-Process -Id $process.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop_helper.py') -Destination $helper -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Open-OutlookDraft.ps1') -Destination (Join-Path $destination 'Open-OutlookDraft.ps1') -Force

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Dispatch Outlook Helper.lnk'))
$shortcut.TargetPath = $python
$shortcut.Arguments = $quotedHelper
$shortcut.WorkingDirectory = $destination
$shortcut.Save()

$started = Start-Process -FilePath $python -ArgumentList $quotedHelper -WorkingDirectory $destination -PassThru -WindowStyle Hidden
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  Start-Sleep -Milliseconds 200
  $started.Refresh()
  if ($started.HasExited) { throw 'The helper exited before it started. Port 47831 may already be in use.' }
  try {
    $response = Invoke-RestMethod -Uri 'http://127.0.0.1:47831/health' -TimeoutSec 2
    if ($response.helperVersion -eq 2) { exit 0 }
  } catch { }
}
throw 'The helper did not become ready. Check port 47831 and Python.'
