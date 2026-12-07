# Exercise the Python bootstrap without downloading or installing software.
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Utility
Import-Module Microsoft.PowerShell.Security
$script:expectedHash = '92480239264744fe0386a1bd8275786fefa126e3129e56a68e22b52c73329965'
$script:hash = $script:expectedHash
$script:signatureStatus = 'Valid'
$script:started = 0
function Invoke-WebRequest { param($Uri, $OutFile, [switch]$UseBasicParsing) }
function Get-FileHash { param($LiteralPath, $Algorithm) [pscustomobject]@{ Hash = $script:hash } }
function Get-AuthenticodeSignature {
  param($LiteralPath)
  [pscustomobject]@{ Status = $script:signatureStatus; SignerCertificate = [pscustomobject]@{ Subject = 'CN=Python Software Foundation, O=Python Software Foundation' } }
}
function Test-Path { param($LiteralPath, $PathType) return $true }
function Remove-Item { param($LiteralPath, [switch]$Force, $ErrorAction) }
function Start-Process {
  param($FilePath, $ArgumentList, [switch]$PassThru, $WindowStyle)
  $script:started++
  $process = [pscustomobject]@{ ExitCode = 0 }
  $process | Add-Member ScriptMethod WaitForExit { param($milliseconds) return $true }
  return $process
}
$bootstrap = Join-Path $PSScriptRoot 'Install-Python.ps1'
. $bootstrap
if ($script:started -ne 1) { throw 'Expected verified Python installer to run once.' }
$script:hash = 'bad'
try { . $bootstrap; throw 'Bad hash was accepted.' } catch {
  if ($_.Exception.Message -notmatch 'checksum') { throw }
}
if ($script:started -ne 1) { throw 'Installer ran despite invalid checksum.' }
$script:hash = $script:expectedHash
$script:signatureStatus = 'NotSigned'
try { . $bootstrap; throw 'Unsigned installer was accepted.' } catch {
  if ($_.Exception.Message -notmatch 'signature') { throw }
}
if ($script:started -ne 1) { throw 'Installer ran despite invalid signature.' }
Write-Output 'Python installer verification tests passed.'
