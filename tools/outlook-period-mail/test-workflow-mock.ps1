param([Parameter(Mandatory=$true)][string]$ProgressPath, [Parameter(Mandatory=$true)][string]$Mode)
$ErrorActionPreference = 'Stop'
$script:installed = $Mode -eq 'existing'
function Get-Command { param($Name, $ErrorAction) if ($Name -eq 'pythonw.exe' -and $script:installed) { [pscustomobject]@{ Source = 'C:\FakePython\pythonw.exe' } } }
function Get-ChildItem { param($LiteralPath, [switch]$Directory, $Filter, $ErrorAction) }
function Get-ItemProperty { param($Path, $ErrorAction) }
function Test-Path {
  param($LiteralPath, $PathType)
  if ($LiteralPath -match 'pythonw?\.exe$') { return $script:installed }
  return $true
}
function Start-Process {
  param($FilePath, $ArgumentList, [switch]$PassThru, $WindowStyle)
  $kind = if ($FilePath -match 'python\.exe$') { 'python-check' } elseif (($ArgumentList -join ' ') -match 'Install-Python\.ps1') { 'python-install' } else { 'helper-install' }
  Add-Content -LiteralPath ($ProgressPath + '.calls') -Value $kind
  if ($kind -eq 'python-install' -and $Mode -ne 'failure') { $script:installed = $true }
  $code = if ($kind -eq 'python-install' -and $Mode -eq 'failure') { 1 } else { 0 }
  $result = [pscustomobject]@{ ExitCode = $code }
  $result | Add-Member ScriptMethod WaitForExit { param($milliseconds) return $true }
  return $result
}
. (Join-Path $PSScriptRoot 'Install-Workflow.ps1') -ProgressPath $ProgressPath
exit $LASTEXITCODE
