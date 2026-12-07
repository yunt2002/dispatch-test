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
$description.Text = "한 번 설치하면 배차 웹에서 Outlook 초안을 바로 열 수 있습니다.`r`n클래식 Outlook과 Python 3이 필요합니다."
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

$install.Add_Click({
  $install.Enabled = $false
  $close.Enabled = $false
  $status.ForeColor = [System.Drawing.Color]::FromArgb(40, 80, 145)
  $status.Text = "설치 중입니다. 잠시만 기다려 주세요...`r`n기존 도우미를 확인하고 새 버전을 실행합니다."
  $form.Refresh()

  try {
    $python = Get-Command pythonw.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if (-not $python) {
      $root = Join-Path $env:LOCALAPPDATA 'Programs\Python'
      $python = Get-ChildItem -LiteralPath $root -Directory -Filter 'Python3*' -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'pythonw.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
    if (-not $python) { throw 'Python 3을 찾지 못했습니다. Python을 설치한 뒤 다시 시도해 주세요.' }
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
