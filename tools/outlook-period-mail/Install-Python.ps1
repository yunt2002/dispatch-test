param([string]$ProgressPath)
# Official Python 3.14.10 Windows x64 installer, verified against python.org.
$ErrorActionPreference = 'Stop'
$url = 'https://www.python.org/ftp/python/3.14.10/python-3.14.10-amd64.exe'
$expectedSha256 = '92480239264744fe0386a1bd8275786fefa126e3129e56a68e22b52c73329965'
$target = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper\Python314'
$tempFile = Join-Path ([IO.Path]::GetTempPath()) ('dispatch-python-' + [guid]::NewGuid().ToString('N') + '.exe')

if ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') {
  throw 'Automatic Python setup supports 64-bit x64 Windows only.'
}
try {
  if ($ProgressPath) { '{"stage":"python-download"}' | Set-Content -LiteralPath $ProgressPath -Encoding UTF8 }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $url -OutFile $tempFile -UseBasicParsing
  if ((Get-FileHash -LiteralPath $tempFile -Algorithm SHA256).Hash -ne $expectedSha256) {
    throw 'The downloaded Python installer checksum is invalid.'
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $tempFile
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Python Software Foundation(?:,|$)') {
    throw 'The downloaded Python installer signature is invalid.'
  }
  if ($ProgressPath) { '{"stage":"python-install"}' | Set-Content -LiteralPath $ProgressPath -Encoding UTF8 }
  $args = @('/quiet', 'InstallAllUsers=0', 'PrependPath=0', 'Include_launcher=0', 'Include_test=0', 'Include_pip=0', ('TargetDir=' + $target))
  # A target path containing spaces must be quoted as a single process argument.
  $args[-1] = '"TargetDir=' + $target + '"'
  $process = Start-Process -FilePath $tempFile -ArgumentList $args -PassThru -WindowStyle Hidden
  if (-not $process.WaitForExit(600000)) { throw 'Python installation timed out.' }
  if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $target 'pythonw.exe') -PathType Leaf)) {
    throw 'Python installation did not complete.'
  }
} finally {
  if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile -Force -ErrorAction SilentlyContinue }
}
