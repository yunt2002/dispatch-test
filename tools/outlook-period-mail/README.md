# 배차 기간 공유 — Outlook PC 헬퍼

회사 PC의 **Outlook 데스크톱**으로 기간 납품 엑셀 메일 초안을 엽니다.

## PC 도우미 설치 후 쓰기

클래식 Outlook과 Python 3 (`pythonw.exe`)이 필요합니다. 설치기는 PATH와
사용자별 기본 Python 설치 경로를 확인합니다.
배차 웹의 **PC 메일 도우미 설치 파일 받기**에서 ZIP을 받아 압축을 풀고
`도우미설치.bat`을 한 번 실행합니다. 도우미가 사용자 로그인 시 자동 실행되도록 등록됩니다.
이후 웹에서 **Outlook 초안 열기**를 누르면 브라우저가 일정표와 엑셀을
PC 도우미에 전달하고 Outlook 초안을 엽니다. 브라우저가 로컬 네트워크 접근을
묻는 경우 허용해야 할 수 있습니다. 메일 내용과 보내는 계정을 확인하고 직접 발송합니다.

도우미를 업데이트한 경우 Windows에 다시 로그인해 이전 실행을 종료하고 새 버전을 사용하세요.
제거하려면 Windows 시작프로그램 폴더의 `Dispatch Outlook Helper` 바로가기와
`%LOCALAPPDATA%\DispatchOutlookHelper` 폴더를 삭제합니다.

## ZIP 방식 (대안)

1. 배차 웹 → **기간 공유** → 수신·제목 입력
2. **Outlook용 패키지 받기** → ZIP 다운로드  
   (ZIP 안에 `사용법.txt`, `메일초안열기.bat`, `mail.json`, 엑셀이 **함께** 들어 있습니다)
3. ZIP을 **아무 폴더**에 압축 해제 (바탕화면 등)
4. 풀린 폴더에서 **`메일초안열기.bat`** 더블클릭
5. Outlook 초안 확인 후 보내기

`tools/outlook-period-mail` 경로를 찾을 필요 없습니다. ZIP을 풀면 그 폴더가 전부입니다.

## 개발용 폴더

이 저장소의 `tools/outlook-period-mail` 은 ZIP에 넣을 bat/ps1 원본입니다.  
현장 사용자는 설치용 ZIP을 한 번 받거나, 필요한 경우 메일용 ZIP 방식을 이용할 수 있습니다.

## 안 될 때

- **새 Outlook(스토어 앱)만** 있으면 COM 자동화가 안 될 수 있습니다 → 클래식 Outlook
- 실행 정책 차단 시: bat가 이 스크립트만 Bypass로 실행합니다
