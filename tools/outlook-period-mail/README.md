# 배차 기간 공유 — Outlook PC 헬퍼

회사 PC의 **Outlook 데스크톱**으로 기간 납품 엑셀 메일을 초안 작성합니다.  
Resend/도메인 DNS 없이, 성적서 자동화와 같은 방식입니다.

## 준비

1. Windows + **Outlook 데스크톱**(클래식) 로그인
2. 이 폴더를 회사 PC에 복사  
   예: `C:\Tools\dispatch-outlook-mail\`

## 쓰는 법 (권장)

1. 배차 웹 → **기간 공유** → 수신·제목 입력
2. **Outlook용 패키지 받기** → ZIP 다운로드
3. ZIP을 이 폴더의 `inbox\` 에 넣기 (또는 ZIP을 `메일초안열기.bat`에 끌어다 놓기)
4. **`메일초안열기.bat`** 더블클릭
5. Outlook 초안이 열리면 확인 후 보내기

스크립트는 초안만 띄우고 **바로 종료**합니다. PC를 붙잡지 않습니다.

## 폴더

| 경로 | 용도 |
|------|------|
| `inbox\` | 받은 ZIP 또는 `mail.json`+`.xlsx` 두는 곳 |
| `메일초안열기.bat` | 실행 |
| `Open-OutlookDraft.ps1` | 본 스크립트 |
| `.work\` | ZIP 임시 해제 (자동 삭제) |

## mail.json 예시

```json
{
  "version": 1,
  "provider": "outlook-desktop",
  "start": "2026-12-01",
  "end": "2026-12-07",
  "to": ["ops@company.com"],
  "subject": "납품예상 일정표 12/01~12/07",
  "body": "수신자 제위,\n\n유첨과 같이 ...",
  "excelFileName": "납품예상 일정표 12/01~12/07.xlsx",
  "displayOnly": true,
  "createdAt": "2026-12-03T00:00:00.000Z"
}
```

`displayOnly: false` 이면 초안 없이 `Send`를 시도합니다. 현장에서는 **true(초안)** 권장.

## 안 될 때

- **새 Outlook(스토어 앱)만** 있으면 COM 자동화가 안 될 수 있습니다 → 클래식 Outlook
- 실행 정책 차단 시: bat가 `Bypass`로 이 스크립트만 실행합니다
- `inbox`에 파일이 여러 개면 **가장 최근 ZIP**을 씁니다
