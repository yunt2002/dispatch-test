import { readFileSync } from "node:fs";
import { join } from "node:path";

const HELPER_DIR = join(process.cwd(), "tools", "outlook-period-mail");

/** Windows cmd.exe requires CRLF even when deployed from an LF-only Git checkout. */
export function windowsBatchBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text.replace(/\r\n|\r|\n/g, "\r\n"));
}

export const OUTLOOK_HELPER_BAT_NAME = "메일초안열기.bat";
export const OUTLOOK_HELPER_PS1_NAME = "Open-OutlookDraft.ps1";
export const OUTLOOK_HELPER_README_NAME = "사용법.txt";

export const OUTLOOK_HELPER_HOWTO = [
  "배차 Outlook 메일 초안 — 사용법",
  "",
  "1) 이 ZIP을 바탕화면 등 아무 폴더에 압축 해제하세요.",
  "2) 풀린 폴더에서 「메일초안열기.bat」를 더블클릭하세요.",
  "3) Outlook 초안 본문에 기간 전체 일정표 사진이 들어가고, 엑셀이 첨부됩니다. 확인 후 보내세요.",
  "",
  "※ 별도 설치 폴더는 없습니다. ZIP을 푼 곳이 작업 폴더입니다.",
  "※ 클래식 Outlook(데스크톱)이 설치·로그인되어 있어야 합니다.",
  "※ 초안만 열고 바로 종료합니다. (보낼 때마다 웹에서 ZIP을 새로 받습니다)",
  "",
].join("\r\n");

function readHelperText(fileName: string): string {
  return readFileSync(join(HELPER_DIR, fileName), "utf8");
}

/** ZIP에 넣을 헬퍼 파일들 (Vercel에서는 tools 폴더 트레이싱 필요) */
export function loadOutlookHelperZipFiles(): { name: string; data: Uint8Array }[] {
  const enc = new TextEncoder();
  return [
    { name: OUTLOOK_HELPER_README_NAME, data: enc.encode(OUTLOOK_HELPER_HOWTO) },
    { name: OUTLOOK_HELPER_BAT_NAME, data: windowsBatchBytes(readHelperText(OUTLOOK_HELPER_BAT_NAME)) },
    { name: OUTLOOK_HELPER_PS1_NAME, data: enc.encode(readHelperText(OUTLOOK_HELPER_PS1_NAME)) },
  ];
}
