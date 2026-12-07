#Requires -Version 5.1
<#
.SYNOPSIS
  배차 기간 공유용 Outlook 메일 초안을 연다. (수신·제목·본문·엑셀 첨부)

.DESCRIPTION
  웹 ZIP을 압축 해제한 폴더에서 mail.json + xlsx 를 읽어 Outlook 초안을 만든다.
  (같은 폴더의 메일초안열기.bat 와 함께 배포됨)
  기본은 Display(초안만). mail.json 의 displayOnly 가 false 일 때만 Send 시도.
  실행 후 바로 종료하므로 PC를 붙잡지 않는다.

.PARAMETER PackagePath
  ZIP 파일 경로. 없으면 이 스크립트 폴더(또는 inbox)의 mail.json 을 사용.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $false)]
  [string]$PackagePath
)

$ErrorActionPreference = "Stop"
$HelperRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$InboxDir = Join-Path $HelperRoot "inbox"
$WorkDir = Join-Path $HelperRoot ".work"

function Write-Info([string]$Message) {
  Write-Host "[배차 Outlook] $Message"
}

function Fail([string]$Message) {
  Write-Host "[배차 Outlook] 오류: $Message" -ForegroundColor Red
  if (-not $env:DISPATCH_OUTLOOK_NO_PAUSE) {
    Read-Host "엔터를 누르면 종료합니다"
  }
  exit 1
}

function Ensure-Dir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Path $Path | Out-Null
  }
}

function Get-NewestFile([string]$Directory, [string]$Filter) {
  Get-ChildItem -LiteralPath $Directory -Filter $Filter -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
}

function Expand-Package([string]$ZipPath, [string]$Destination) {
  if (Test-Path -LiteralPath $Destination) {
    Remove-Item -LiteralPath $Destination -Recurse -Force
  }
  Ensure-Dir $Destination
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $Destination -Force
}

function Resolve-Sources {
  Ensure-Dir $InboxDir

  if ($PackagePath) {
    if (-not (Test-Path -LiteralPath $PackagePath)) {
      Fail "패키지를 찾을 수 없습니다: $PackagePath"
    }
    $item = Get-Item -LiteralPath $PackagePath
    if ($item.Extension -ieq ".zip") {
      return @{ Kind = "zip"; Path = $item.FullName }
    }
    if ($item.Name -ieq "mail.json") {
      return @{ Kind = "json"; Path = $item.FullName; Dir = $item.Directory.FullName }
    }
    Fail "ZIP 또는 mail.json 경로를 지정하세요."
  }

  # 1) ZIP을 푼 바로 그 폴더 (권장: 메일초안열기.bat 와 mail.json 이 같이 있음)
  $hereJson = Join-Path $HelperRoot "mail.json"
  if (Test-Path -LiteralPath $hereJson) {
    return @{ Kind = "json"; Path = $hereJson; Dir = $HelperRoot }
  }

  # 2) inbox 에 넣은 ZIP / mail.json (구버전 안내)
  $zip = Get-NewestFile $InboxDir "*.zip"
  if ($zip) {
    return @{ Kind = "zip"; Path = $zip.FullName }
  }

  $json = Get-NewestFile $InboxDir "mail.json"
  if ($json) {
    return @{ Kind = "json"; Path = $json.FullName; Dir = $json.Directory.FullName }
  }

  Fail "mail.json 을 찾지 못했습니다.`nZIP을 폴더에 푼 뒤, 그 안에서 「메일초안열기.bat」를 실행하세요.`n현재 폴더: $HelperRoot"
}

function Read-MailJson([string]$JsonPath) {
  $raw = Get-Content -LiteralPath $JsonPath -Raw -Encoding UTF8
  $mail = $raw | ConvertFrom-Json
  if (-not $mail) { Fail "mail.json 을 읽지 못했습니다." }
  if (-not $mail.to -or @($mail.to).Count -lt 1) { Fail "mail.json 에 수신(to)이 없습니다." }
  if (-not $mail.subject) { Fail "mail.json 에 제목(subject)이 없습니다." }
  if (-not $mail.excelFileName) { Fail "mail.json 에 excelFileName 이 없습니다." }
  return $mail
}

function Find-Excel([string]$Directory, [string]$PreferredName) {
  $preferred = Join-Path $Directory $PreferredName
  if (Test-Path -LiteralPath $preferred) {
    return (Get-Item -LiteralPath $preferred).FullName
  }
  $xlsx = Get-ChildItem -LiteralPath $Directory -Filter "*.xlsx" -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($xlsx) { return $xlsx.FullName }
  Fail "엑셀(.xlsx)을 찾지 못했습니다. mail.json 과 같은 폴더에 두세요.`n기대 파일명: $PreferredName"
}

$source = Resolve-Sources
$mailDir = $null
$mailJsonPath = $null

if ($source.Kind -eq "zip") {
  Write-Info "ZIP 풀는 중: $($source.Path)"
  Ensure-Dir $WorkDir
  $mailDir = Join-Path $WorkDir ([guid]::NewGuid().ToString("N"))
  Expand-Package -ZipPath $source.Path -Destination $mailDir
  $mailJsonPath = Join-Path $mailDir "mail.json"
  if (-not (Test-Path -LiteralPath $mailJsonPath)) {
    $nested = Get-ChildItem -LiteralPath $mailDir -Filter "mail.json" -Recurse -File | Select-Object -First 1
    if ($nested) {
      $mailJsonPath = $nested.FullName
      $mailDir = $nested.Directory.FullName
    } else {
      Fail "ZIP 안에 mail.json 이 없습니다."
    }
  }
} else {
  $mailJsonPath = $source.Path
  $mailDir = $source.Dir
}

$mail = Read-MailJson $mailJsonPath
$excelPath = Find-Excel -Directory $mailDir -PreferredName ([string]$mail.excelFileName)
$imageNames = @()
if ($mail.imageFileNames) {
  $imageNames = @($mail.imageFileNames) | Where-Object { $_ -and "$_".Trim().Length -gt 0 }
}
if ($imageNames.Count -eq 0) {
  $imageNames = @(Get-ChildItem -LiteralPath $mailDir -Filter "납품일정사진_*.png" -File -ErrorAction SilentlyContinue |
    Sort-Object Name |
    ForEach-Object { $_.Name })
}
$imagePaths = @()
foreach ($name in $imageNames) {
  $path = Join-Path $mailDir ([string]$name)
  if (-not (Test-Path -LiteralPath $path)) {
    Fail "일정표 사진을 찾지 못했습니다: $name"
  }
  $imagePaths += (Get-Item -LiteralPath $path).FullName
}

$displayOnly = $true
if ($null -ne $mail.displayOnly) {
  $displayOnly = [bool]$mail.displayOnly
}

Write-Info "Outlook 초안 작성 중… (엑셀 1 · 사진 $($imagePaths.Count))"
try {
  $outlook = New-Object -ComObject Outlook.Application
} catch {
  Fail "Outlook 데스크톱을 열 수 없습니다. 클래식 Outlook이 설치·로그인돼 있는지 확인하세요.`n$($_.Exception.Message)"
}

function ConvertTo-HtmlParagraphs([string]$Text) {
  $lines = $Text -split "`r?`n"
  $blocks = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    if ([string]::IsNullOrWhiteSpace($line)) {
      [void]$blocks.Add('<div style="height:8px;line-height:8px;">&nbsp;</div>')
    } else {
      $safe = [System.Security.SecurityElement]::Escape($line)
      [void]$blocks.Add("<p style=`"margin:0 0 6px;font-size:14px;line-height:1.5;color:#111;`">$safe</p>")
    }
  }
  return ($blocks -join "")
}

try {
  $draft = $outlook.CreateItem(0) # olMailItem
  $draft.To = (@($mail.to) -join "; ")
  if ($mail.cc -and @($mail.cc).Count -gt 0) {
    $draft.CC = (@($mail.cc) -join "; ")
  }
  $draft.Subject = [string]$mail.subject

  # mail.json 의 from 과 같은 Outlook 계정이 있으면 그 계정으로 송신
  $fromWanted = $null
  $accountStatus = "unspecified"
  if ($mail.from) { $fromWanted = ([string]$mail.from).Trim().ToLowerInvariant() }
  if ($fromWanted) {
    $matched = $false
    $accountStatus = "unmatched"
    try {
      foreach ($account in @($outlook.Session.Accounts)) {
        $smtp = $null
        try { $smtp = [string]$account.SmtpAddress } catch { $smtp = $null }
        if (-not $smtp) {
          try { $smtp = [string]$account.DisplayName } catch { $smtp = $null }
        }
        if ($smtp -and $smtp.Trim().ToLowerInvariant() -eq $fromWanted) {
          $draft.SendUsingAccount = $account
          $matched = $true
          $accountStatus = "matched"
          Write-Info "송신 계정: $smtp"
          break
        }
      }
    } catch {
      $matched = $false
      $accountStatus = "unmatched"
    }
    if (-not $matched) {
      Write-Info "보내는 사람($fromWanted)과 같은 Outlook 계정을 못 찾았습니다. 초안에서 From을 직접 고르세요."
    }
  }

  # 엑셀은 일반 첨부. 본문 순서: 인사 → 일정표 사진 → 감사합니다·서명
  [void]$draft.Attachments.Add($excelPath)
  $before = if ($mail.bodyBeforeImage) { [string]$mail.bodyBeforeImage } else { [string]$mail.body }
  $after = if ($mail.bodyAfterImage) { [string]$mail.bodyAfterImage } else { "" }
  $html = ConvertTo-HtmlParagraphs $before
  $cidProp = "http://schemas.microsoft.com/mapi/proptag/0x3712001F"
  for ($i = 0; $i -lt $imagePaths.Count; $i++) {
    $cid = if ($i -eq 0) { "schedule-table" } else { "schedule-table-$($i + 1)" }
    $attach = $draft.Attachments.Add($imagePaths[$i])
    $attach.PropertyAccessor.SetProperty($cidProp, $cid)
    $html += "<p style=`"margin:12px 0 0;`"><img src=`"cid:$cid`" alt=`"납품 일정표`" style=`"max-width:1100px;width:100%;height:auto;border:0;display:block;`" /></p>"
  }
  if ($after) {
    $html += ConvertTo-HtmlParagraphs ("`n" + $after)
  }
  $draft.HTMLBody = "<div style=`"font-family:'Malgun Gothic',sans-serif;`">$html</div>"

  if ($displayOnly) {
    $draft.Display($false)
    [Console]::Out.WriteLine("DISPATCH_ACCOUNT_STATUS=$accountStatus")
    Write-Info "초안을 열었습니다. Outlook에서 확인 후 보내세요."
  } else {
    [void]$draft.Send()
    Write-Info "메일 전송을 요청했습니다."
  }
} catch {
  Fail "메일 초안 작성에 실패했습니다.`n$($_.Exception.Message)"
} finally {
  if ($source.Kind -eq "zip" -and $mailDir -and (Test-Path -LiteralPath $mailDir)) {
    Remove-Item -LiteralPath $mailDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Info "완료. 이 창은 곧 닫힙니다."
Start-Sleep -Seconds 1
