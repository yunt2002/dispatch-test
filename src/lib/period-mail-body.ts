import { periodMailInlineImageStyle } from "@/lib/period-mail-shared";

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 인라인 일정표 이미지 CID (Resend content_id / nodemailer cid) */
export const PERIOD_MAIL_IMAGE_CID = "schedule-table";

/** 실무 서명 (개인명·연락처 제외 — 여러 사용자가 공통 사용) */
export const PERIOD_MAIL_SIGNATURE = [
  "[항상 건강하시고 행복하세요]",
  "=====================================",
  "Sales Administration Team 영업관리팀",
  "NEO MAGNETIC. Co., Ltd 네오 마그네틱",
  "99, Manseon-ro, Gonjiam-up, Gwangju -city, Kyunggi-DO, Korea",
  "=======================================",
].join("\n");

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

export type PeriodMailRoster = {
  from?: string | null;
  to?: string[];
  cc?: string[];
};

export type PeriodMailBodyOptions = {
  note?: string;
  roster?: PeriodMailRoster;
};

function cleanAddressList(values: string[] | undefined): string[] {
  if (!values?.length) return [];
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}

/** 본문 상단 명단 — 전달(FW) 시 헤더가 한 줄로 뭉개져도 본문에서 읽히게. */
export function formatPeriodMailRoster(roster?: PeriodMailRoster | null): string {
  if (!roster) return "";
  const from = roster.from?.trim() || "";
  const to = cleanAddressList(roster.to);
  const cc = cleanAddressList(roster.cc);
  if (!from && !to.length && !cc.length) return "";

  const lines: string[] = [];
  lines.push("■ 보내는 사람");
  lines.push(from || "(미확인)");
  lines.push("");
  lines.push("■ 받는 사람");
  if (to.length) lines.push(...to);
  else lines.push("(없음)");
  if (cc.length) {
    lines.push("");
    lines.push("■ 참조");
    lines.push(...cc);
  }
  return lines.join("\n");
}

export type PeriodMailBodyParts = {
  /** 인사·안내 (+선택 메모). 일정표 사진 앞 */
  beforeImage: string;
  /** 감사합니다 + 서명. 일정표 사진 뒤 */
  afterImage: string;
};

/** 일정표 사진 앞/뒤 본문을 나눈다. */
export function buildPeriodMailBodyParts(
  start: string,
  end: string,
  noteOrOptions?: string | PeriodMailBodyOptions,
): PeriodMailBodyParts {
  const options: PeriodMailBodyOptions =
    typeof noteOrOptions === "string" || noteOrOptions == null
      ? { note: noteOrOptions }
      : noteOrOptions;
  const range = periodMailRangeLabel(start, end);
  const rosterBlock = formatPeriodMailRoster(options.roster);
  const beforeLines: string[] = [];
  if (rosterBlock) {
    beforeLines.push(rosterBlock, "");
  }
  beforeLines.push(
    "수신자 제위,",
    "",
    `유첨과 같이 ${range} 납품 일정표 송부 드리오니, 업무에 참고 부탁드립니다.`,
    "변경사항 주기적으로 업데이트하여 공유 드리겠습니다",
  );
  const trimmedNote = options.note?.trim();
  if (trimmedNote) {
    beforeLines.push("", trimmedNote);
  }
  return {
    beforeImage: beforeLines.join("\n"),
    afterImage: ["감사합니다.", "", PERIOD_MAIL_SIGNATURE].join("\n"),
  };
}

/** 기간 공유 메일 본문 (평문 · 사진 위치는 빈 줄로만 구분) */
export function buildPeriodMailBody(
  start: string,
  end: string,
  noteOrOptions?: string | PeriodMailBodyOptions,
): string {
  const { beforeImage, afterImage } = buildPeriodMailBodyParts(start, end, noteOrOptions);
  return `${beforeImage}\n\n${afterImage}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function textToHtmlBlocks(text: string): string[] {
  return text.split("\n").map((line) => {
    if (!line) return "<div style=\"height:8px;line-height:8px;\">&nbsp;</div>";
    return `<p style="margin:0 0 6px;font-size:14px;line-height:1.5;color:#111;white-space:pre-wrap;">${escapeHtml(line)}</p>`;
  });
}

export function periodMailImageContentId(index: number): string {
  if (index <= 0) return PERIOD_MAIL_IMAGE_CID;
  return `${PERIOD_MAIL_IMAGE_CID}-${index + 1}`;
}

/**
 * 문구 + 인라인 일정표 이미지 + 감사/서명 HTML
 * 순서: 인사 → (선택 메모) → 일정표 사진 → 감사합니다 → 서명
 */
export function buildPeriodMailHtml(
  start: string,
  end: string,
  noteOrOptions?: string | PeriodMailBodyOptions,
  contentIds: string[] | string = PERIOD_MAIL_IMAGE_CID,
): string {
  const { beforeImage, afterImage } = buildPeriodMailBodyParts(start, end, noteOrOptions);
  const blocks = textToHtmlBlocks(beforeImage);
  const ids = (Array.isArray(contentIds) ? contentIds : [contentIds])
    .map((id) => id.replace(/[^a-zA-Z0-9._-]/g, ""))
    .filter(Boolean);
  const safeIds = ids.length ? ids : [PERIOD_MAIL_IMAGE_CID];
  const imgStyle = periodMailInlineImageStyle();
  for (const [index, safeCid] of safeIds.entries()) {
    blocks.push(
      `<p style="margin:${index === 0 ? 12 : 8}px 0 0;"><img src="cid:${safeCid}" alt="납품 일정표 ${index + 1}" style="${imgStyle}" /></p>`,
    );
  }
  blocks.push(...textToHtmlBlocks(`\n${afterImage}`));
  return blocks.join("");
}
