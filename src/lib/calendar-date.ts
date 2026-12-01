/** 달력일(YYYY-MM-DD) 유틸. 타임존으로 하루가 밀리지 않게 경로별로 UTC/로컬을 고정한다. */

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatCalendarDate(year: number, monthIndex0: number, day: number): string {
  return `${year}-${pad2(monthIndex0 + 1)}-${pad2(day)}`;
}

/** ExcelJS Date·엑셀 시리얼처럼 UTC 자정으로 오는 값. */
export function calendarDateFromUtcDate(value: Date): string {
  return formatCalendarDate(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
}

/** `YYYY-MM-DDTHH:mm:ss` 로컬 생성 Date, 주간 계산용. */
export function calendarDateFromLocalDate(value: Date): string {
  return formatCalendarDate(value.getFullYear(), value.getMonth(), value.getDate());
}

export function parseIsoCalendarDate(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

/** 보드 날짜 기준 그 주 월~일 (로컬 달력). */
export function weekRangeMonSun(isoDate: string): { start: string; end: string } {
  const parts = parseIsoCalendarDate(isoDate);
  if (!parts) return { start: isoDate, end: isoDate };
  // 정오 고정으로 DST/자정 경계 회피
  const base = new Date(parts.y, parts.m - 1, parts.d, 12, 0, 0, 0);
  if (Number.isNaN(base.getTime())) return { start: isoDate, end: isoDate };
  const day = base.getDay(); // 0 Sun
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(base);
  monday.setDate(base.getDate() + mondayOffset);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    start: calendarDateFromLocalDate(monday),
    end: calendarDateFromLocalDate(sunday),
  };
}
