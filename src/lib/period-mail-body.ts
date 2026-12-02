const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 인라인 일정표 이미지 CID (Resend content_id / nodemailer cid) */
export const PERIOD_MAIL_IMAGE_CID = "schedule-table";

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 문구 + 인라인 일정표 이미지 HTML */
export function buildPeriodMailHtml(
  start: string,
  end: string,
  note?: string,
  contentId: string = PERIOD_MAIL_IMAGE_CID,
): string {
  const text = buildPeriodMailBody(start, end, note);
  const blocks = text.split("\n").map((line) => {
    if (!line) return "<div style=\"height:8px;line-height:8px;\">&nbsp;</div>";
    return `<p style="margin:0 0 6px;font-size:14px;line-height:1.5;color:#111;">${escapeHtml(line)}</p>`;
  });
  const safeCid = contentId.replace(/[^a-zA-Z0-9._-]/g, "") || PERIOD_MAIL_IMAGE_CID;
  blocks.push(
    `<p style="margin:12px 0 0;"><img src="cid:${safeCid}" alt="납품 일정표" style="max-width:100%;height:auto;border:0;display:block;" /></p>`,
  );
  return blocks.join("");
}
