# The installer ZIP adds a UTF-8 BOM for Windows PowerShell 5.1.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = '배차 메일 도우미 설치'
$form.StartPosition = 'CenterScreen'
$form.ClientSize = New-Object System.Drawing.Size(510, 310)
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.Font = New-Object System.Drawing.Font('Malgun Gothic', 10)

$title = New-Object System.Windows.Forms.Label
$title.Text = '배차 메일 도우미 설치'
$title.Font = New-Object System.Drawing.Font('Malgun Gothic', 16, [System.Drawing.FontStyle]::Bold)
$title.AutoSize = $true
$title.Location = New-Object System.Drawing.Point(25, 20)
$form.Controls.Add($title)

$description = New-Object System.Windows.Forms.Label
$description.Text = "한 번 설치하면 배차 웹에서 Outlook 초안을 바로 열 수 있습니다.`r`nPython이 없으면 공식 설치 파일을 내려받아 설치합니다."
$description.AutoSize = $false
$description.Size = New-Object System.Drawing.Size(460, 58)
$description.Location = New-Object System.Drawing.Point(28, 68)
$form.Controls.Add($description)

$status = New-Object System.Windows.Forms.Label
$status.Text = '설치 시작을 눌러 주세요.'
$status.AutoSize = $false
$status.Size = New-Object System.Drawing.Size(460, 75)
$status.Location = New-Object System.Drawing.Point(28, 138)
$form.Controls.Add($status)

$install = New-Object System.Windows.Forms.Button
$install.Text = '설치 시작'
$install.Size = New-Object System.Drawing.Size(125, 38)
$install.Location = New-Object System.Drawing.Point(225, 245)
$form.Controls.Add($install)

$close = New-Object System.Windows.Forms.Button
$close.Text = '닫기'
$close.Size = New-Object System.Drawing.Size(110, 38)
$close.Location = New-Object System.Drawing.Point(365, 245)
$close.Add_Click({ $form.Close() })
$form.Controls.Add($close)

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

$install.Add_Click({
  $install.Enabled = $false
  $close.Enabled = $false
  $status.ForeColor = [System.Drawing.Color]::FromArgb(40, 80, 145)
  $status.Text = "설치 중입니다. 잠시만 기다려 주세요...`r`n기존 도우미를 확인하고 새 버전을 실행합니다."
  $form.Refresh()

  try {
    $python = Get-Command pythonw.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if (-not (Test-Python $python)) {
      $python = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper\Python314\pythonw.exe'
    }
    if (-not (Test-Python $python)) {
      $root = Join-Path $env:LOCALAPPDATA 'Programs\Python'
      $python = Get-ChildItem -LiteralPath $root -Directory -Filter 'Python3*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { Join-Path $_.FullName 'pythonw.exe' } |
        Where-Object { Test-Python $_ } | Select-Object -First 1
    }
    if (-not $python) {
      $registryPaths = @('HKCU:\Software\Python\PythonCore\*\InstallPath', 'HKLM:\Software\Python\PythonCore\*\InstallPath', 'HKLM:\Software\WOW6432Node\Python\PythonCore\*\InstallPath')
      $python = Get-ItemProperty -Path $registryPaths -ErrorAction SilentlyContinue |
        ForEach-Object { if ($_.'(default)') { Join-Path $_.'(default)' 'pythonw.exe' } } |
        Where-Object { Test-Python $_ } | Select-Object -First 1
    }
    if (-not $python) {
      $status.Text = "Python이 없어 공식 설치 파일을 내려받고 있습니다.`r`n인터넷 연결에 따라 몇 분 걸릴 수 있습니다."
      $form.Refresh()
      $pythonSetup = Join-Path $PSScriptRoot 'Install-Python.ps1'
      if (-not (Test-Path -LiteralPath $pythonSetup -PathType Leaf)) { throw 'Python 설치 파일이 없습니다. ZIP 전체를 다시 받아 압축을 풀어 주세요.' }
      $setupProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $pythonSetup + '"')) -PassThru -WindowStyle Hidden
      if (-not $setupProcess.WaitForExit(660000)) { throw 'Python 설치 시간이 초과됐습니다. 인터넷 연결과 보안 설정을 확인해 주세요.' }
      $python = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper\Python314\pythonw.exe'
      if ($setupProcess.ExitCode -ne 0 -or -not (Test-Python $python)) { throw 'Python 자동 설치에 실패했습니다. 인터넷 연결과 회사 PC의 보안 설정을 확인해 주세요.' }
      $status.Text = "Python 설치가 완료됐습니다.`r`n메일 도우미를 설치하고 실행을 확인합니다."
      $form.Refresh()
    }
    $env:PYTHONW = $python
    $env:DEST = Join-Path $env:LOCALAPPDATA 'DispatchOutlookHelper'
    $installer = Join-Path $PSScriptRoot 'Install-Helper.ps1'
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) { throw '설치 파일이 없습니다. ZIP 전체를 압축 해제한 뒤 다시 실행해 주세요.' }
    $process = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $installer + '"')) -PassThru -WindowStyle Hidden
    if (-not $process.WaitForExit(30000)) { throw '설치 응답 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.' }
    if ($process.ExitCode -ne 0) { throw '도우미를 실행하지 못했습니다. Python과 회사 PC의 보안 설정, 포트 47831 사용 여부를 확인해 주세요.' }
    $status.ForeColor = [System.Drawing.Color]::FromArgb(20, 115, 65)
    $status.Text = "설치가 완료됐습니다. 도우미가 정상 실행 중입니다.`r`n배차 웹의 기간 공유에서 ‘Outlook 초안 열기’를 눌러 주세요.`r`n메일은 Outlook에서 확인한 뒤 직접 보냅니다."
    $install.Text = '설치 완료'
  } catch {
    $status.ForeColor = [System.Drawing.Color]::Firebrick
    $status.Text = "설치하지 못했습니다.`r`n$($_.Exception.Message)"
    $install.Enabled = $true
    $install.Text = '다시 시도'
  } finally {
    $close.Enabled = $true
  }
})

[void]$form.ShowDialog()
