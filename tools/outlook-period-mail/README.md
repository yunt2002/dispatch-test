# 배차 기간 공유 — Outlook PC 헬퍼

회사 PC의 **Outlook 데스크톱**으로 기간 납품 엑셀 메일 초안을 엽니다.

## 쓰는 법 (권장)

1. 배차 웹 → **기간 공유** → 수신·제목 입력
2. **Outlook용 패키지 받기** → ZIP 다운로드  
   (ZIP 안에 `사용법.txt`, `메일초안열기.bat`, `mail.json`, 엑셀이 **함께** 들어 있습니다)
3. ZIP을 **아무 폴더**에 압축 해제 (바탕화면 등)
4. 풀린 폴더에서 **`메일초안열기.bat`** 더블클릭
5. Outlook 초안 확인 후 보내기

`tools/outlook-period-mail` 경로를 찾을 필요 없습니다. ZIP을 풀면 그 폴더가 전부입니다.

## 개발용 폴더

이 저장소의 `tools/outlook-period-mail` 은 ZIP에 넣을 bat/ps1 원본입니다.  
현장 사용자는 웹에서 받은 ZIP만 쓰면 됩니다.

## 안 될 때

- **새 Outlook(스토어 앱)만** 있으면 COM 자동화가 안 될 수 있습니다 → 클래식 Outlook
- 실행 정책 차단 시: bat가 이 스크립트만 Bypass로 실행합니다
