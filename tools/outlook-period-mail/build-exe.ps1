param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$build = Join-Path $root '.outlook-build'
$dist = Join-Path $build 'dist'
New-Item -ItemType Directory -Force -Path $build, $dist | Out-Null
& $Python -m PyInstaller --noconfirm --onefile --windowed --name DispatchMailHelper `
  --add-data "$(Join-Path $PSScriptRoot 'Open-OutlookDraft.ps1');." `
  --distpath $dist --workpath (Join-Path $build 'work-helper') --specpath $build `
  (Join-Path $PSScriptRoot 'desktop_helper.py')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $Python -m PyInstaller --noconfirm --onefile --windowed --name DispatchMailSetup `
  --add-data "$(Join-Path $dist 'DispatchMailHelper.exe');." `
  --add-data "$(Join-Path $PSScriptRoot 'install-exe.ps1');." `
  --distpath $dist --workpath (Join-Path $build 'work-setup') --specpath $build `
  (Join-Path $PSScriptRoot 'setup_app.py')
exit $LASTEXITCODE
