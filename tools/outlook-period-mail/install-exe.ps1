param([Parameter(Mandatory=$true)][string]$Source)
$ErrorActionPreference = 'Stop'
$destination = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper'
$exe = Join-Path $destination 'DispatchMailHelper.exe'
$oldScript = Join-Path $destination 'desktop_helper.py'
New-Item -ItemType Directory -Force -Path $destination | Out-Null

# Only stop this user's installed helper, including the previous Python edition.
$previous = @(Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -ieq 'DispatchMailHelper.exe' -and $_.ExecutablePath -ieq $exe) -or
  ($_.Name -ieq 'pythonw.exe' -and $_.CommandLine -and
   $_.CommandLine.IndexOf(('"' + $oldScript + '"'), [StringComparison]::OrdinalIgnoreCase) -ge 0)
})
foreach ($process in $previous) {
  # A one-file executable can have both a parent and child; stopping one may
  # also exit the other between enumeration and Stop-Process.
  if (Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue) {
    Stop-Process -Id $process.ProcessId -ErrorAction Stop
  }
  Wait-Process -Id $process.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
}
Copy-Item -LiteralPath (Join-Path $Source 'DispatchMailHelper.exe') -Destination $exe -Force
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Dispatch Outlook Helper.lnk'))
$shortcut.TargetPath = $exe
$shortcut.Arguments = ''
$shortcut.WorkingDirectory = $destination
$shortcut.Save()
$started = Start-Process -FilePath $exe -WorkingDirectory $destination -PassThru -WindowStyle Hidden
for ($attempt = 0; $attempt -lt 50; $attempt++) {
  Start-Sleep -Milliseconds 200
  $started.Refresh()
  if ($started.HasExited) { throw 'The helper exited before starting. Check port 47831.' }
  try {
    $response = Invoke-RestMethod -Uri 'http://127.0.0.1:47831/health' -TimeoutSec 2
    if ($response.helperVersion -eq 2) { exit 0 }
  } catch { }
}
throw 'The helper did not become ready.'
