const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 메일 본문용 `12/02(수)` (일자 0채움) */
export function formatMailSheetDate(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const weekday = WEEKDAY_KO[new Date(year, month - 1, day).getDay()] ?? "";
  return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}(${weekday})`;
}

/** 메일 기간 `12/02(수)~12/09(수)` */
export function periodMailRangeLabel(start: string, end: string): string {
  if (start === end) return formatMailSheetDate(start);
  return `${formatMailSheetDate(start)}~${formatMailSheetDate(end)}`;
}

/** 기간 공유 메일 본문 (실무 고정 문구) */
export function buildPeriodMailBody(start: string, end: string, note?: string): string {
  const range = periodMailRangeLabel(start, end);
  const lines = [
    "수신자 제위,",
    "",
    `유첨과 같이 ${range} 납품 일정표 송부 드리오니, 업무에 참고 부탁드립니다.`,
    "변경사항 주기적으로 업데이트하여 공유 드리겠습니다",
  ];
  const trimmedNote = note?.trim();
  if (trimmedNote) {
    lines.push("", trimmedNote);
  }
  return lines.join("\n");
}
