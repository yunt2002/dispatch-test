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

$script:installProcess = $null
$script:progressFile = $null
$script:currentStage = ''
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$form.Add_FormClosing({ param($sender, $eventArgs) if ($timer.Enabled) { $eventArgs.Cancel = $true } })
$timer.Add_Tick({
  $progress = $null
  if ($script:progressFile -and (Test-Path -LiteralPath $script:progressFile)) {
    try { $progress = Get-Content -LiteralPath $script:progressFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
  }
  if ($progress -and $progress.stage -ne 'error') {
    $script:currentStage = [string]$progress.stage
    switch ($progress.stage) {
      'python-check' { $status.Text = 'Python 설치 여부를 확인하고 있습니다...' }
      'python-download' { $status.Text = "공식 Python을 내려받고 확인하고 있습니다...`r`n인터넷 연결에 따라 몇 분 걸릴 수 있습니다." }
      'python-install' { $status.Text = 'Python을 설치하고 있습니다. 잠시 기다려 주세요...' }
      'helper-install' { $status.Text = '메일 도우미를 설치하고 실행을 확인하고 있습니다...' }
    }
  }
  $script:installProcess.Refresh()
  if (-not $script:installProcess.HasExited) { return }
  $timer.Stop()
  $close.Enabled = $true
  if ($script:installProcess.ExitCode -eq 0 -and $progress -and $progress.stage -eq 'complete') {
    $status.ForeColor = [System.Drawing.Color]::FromArgb(20, 115, 65)
    $status.Text = "설치가 완료됐습니다. 도우미가 정상 실행 중입니다.`r`n배차 웹의 기간 공유에서 ‘Outlook 초안 열기’를 눌러 주세요.`r`n메일은 Outlook에서 확인한 뒤 직접 보냅니다."
    $install.Text = '설치 완료'
  } else {
    $status.ForeColor = [System.Drawing.Color]::Firebrick
    if ($progress -and $progress.failedStage) { $script:currentStage = [string]$progress.failedStage }
    $message = switch ($script:currentStage) {
      'python-download' { 'Python 다운로드 또는 파일 확인에 실패했습니다. 인터넷 연결과 보안 설정을 확인해 주세요.' }
      'python-install' { 'Python 설치에 실패했습니다. 회사 PC의 보안 설정과 디스크 공간을 확인해 주세요.' }
      'helper-install' { '메일 도우미 실행에 실패했습니다. 보안 설정과 포트 47831 사용 여부를 확인해 주세요.' }
      default { '설치 파일과 회사 PC의 보안 설정을 확인해 주세요.' }
    }
    $status.Text = "설치하지 못했습니다.`r`n$message"
    $install.Enabled = $true
    $install.Text = '다시 시도'
  }
  if ($script:progressFile) { Remove-Item -LiteralPath $script:progressFile -Force -ErrorAction SilentlyContinue }
})

$install.Add_Click({
  $install.Enabled = $false
  $close.Enabled = $false
  $script:currentStage = ''
  $status.ForeColor = [System.Drawing.Color]::FromArgb(40, 80, 145)
  $status.Text = '설치를 준비하고 있습니다...'
  try {
    $workflow = Join-Path $PSScriptRoot 'Install-Workflow.ps1'
    if (-not (Test-Path -LiteralPath $workflow -PathType Leaf)) { throw 'missing' }
    $script:progressFile = Join-Path ([IO.Path]::GetTempPath()) ('dispatch-install-' + [guid]::NewGuid().ToString('N') + '.json')
    $script:installProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $workflow + '"'), '-ProgressPath', ('"' + $script:progressFile + '"')) -PassThru -WindowStyle Hidden
    $timer.Start()
  } catch {
    $status.ForeColor = [System.Drawing.Color]::Firebrick
    $status.Text = '설치 파일을 열지 못했습니다. ZIP을 다시 받아 전체 압축을 풀어 주세요.'
    $install.Enabled = $true
    $install.Text = '다시 시도'
    $close.Enabled = $true
  }
})

[void]$form.ShowDialog()
