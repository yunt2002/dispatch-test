/** 기간 메일 API·본문에서 공유하는 순수 헬퍼 (server-only 아님). */

export function collectPeriodMailImagePayloads(body: {
  imageBase64?: string;
  imageBase64List?: unknown;
}): string[] {
  if (Array.isArray(body.imageBase64List)) {
    return body.imageBase64List.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  }
  if (typeof body.imageBase64 === "string" && body.imageBase64.trim()) {
    return [body.imageBase64];
  }
  return [];
}

/**
 * 메일 본문 인라인 사진 표시 폭 (Outlook·웹메일 공통).
 * 표를 720처럼 좁히면 열이 깨져 세로로 길쭉해지므로, 가로형(~980+) 비율을 유지한다.
 */
export const PERIOD_MAIL_IMAGE_DISPLAY_MAX_PX = 1100;

/** 캡처 후 다운스케일 상한 — 레티나 과대 PNG만 막고, 표 가로 비율은 유지. */
export const PERIOD_MAIL_CAPTURE_MAX_WIDTH_PX = 1400;

export function periodMailInlineImageStyle(maxWidthPx = PERIOD_MAIL_IMAGE_DISPLAY_MAX_PX): string {
  return `max-width:${maxWidthPx}px;width:100%;height:auto;border:0;display:block;`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/** `'이름' <a@b.com>` / `"이름" <a@b.com>` / `a@b.com` → 메일만 */
export function extractEmailAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const angled = trimmed.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angled?.[1] && EMAIL_RE.test(angled[1])) return angled[1].toLowerCase();
  if (EMAIL_RE.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

/** textarea 명단 → 줄(또는 한 줄 CSV) 단위 토큰 */
export function parseRecipientList(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // textarea(줄바꿈)면 줄 단위만 쪼갠다. 한 줄 CSV만 쉼표/세미콜론 허용.
  // (`"Kim, Jun" <a@b.com>` 처럼 이름 안 쉼표를 깨지 않기 위함)
  const parts = /\r?\n/.test(trimmed) ? trimmed.split(/\r?\n/) : trimmed.split(/[,;]+/);
  return [...new Set(parts.map((item) => item.trim()).filter(Boolean))];
}

/**
 * 현장 Outlook 기본 수신·참조 명단 (처음 열 때·설정 비어 있을 때).
 * 표시는 이름 포함, 발송·저장은 extractEmailAddress 로 메일만 씀.
 */
export const DEFAULT_PERIOD_MAIL_TO_LINES = [
  "'영업관리팀' <sales@neomagnetic.com>",
  "'품질팀 전체메일' <neoquality@neomagnetic.com>",
  "'김준환 부장님' <kimjjh71@neomagnetic.com>",
  "'NEO관리팀' <neo@neomagnetic.com>",
  "dwkim@neomagnetic.com",
  "khj@neomagnetic.com",
  "hdh@neomagnetic.com",
  "kyd@neomagnetic.com",
  "sjlee@neomagnetic.com",
  "yoosjin@neomagnetic.com",
  "produce@neomagnetic.com",
  "sesoko@neomagnetic.com",
  "'자재출하 이현승 사원' <leehs@neomagnetic.com>",
  "'네오마그네틱 이준범팀장' <ljb@neomagnetic.com>",
  "'purchasing' <purchasing@neomagnetic.com>",
] as const;

export const DEFAULT_PERIOD_MAIL_CC_LINES = [
  "ghkim@neomagnetic.com",
  "jykim@neomagnetic.com",
  "sypyo@neomagnetic.com",
  "'이연숙 부장님' <lee@neomagnetic.com>",
] as const;

export function defaultPeriodMailToEmails(): string[] {
  return [
    ...new Set(
      DEFAULT_PERIOD_MAIL_TO_LINES.map((line) => extractEmailAddress(line)).filter(
        (email): email is string => Boolean(email),
      ),
    ),
  ];
}

export function defaultPeriodMailCcEmails(): string[] {
  return [
    ...new Set(
      DEFAULT_PERIOD_MAIL_CC_LINES.map((line) => extractEmailAddress(line)).filter(
        (email): email is string => Boolean(email),
      ),
    ),
  ];
}

function sameEmailSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].map((item) => item.toLowerCase()).sort();
  const right = [...b].map((item) => item.toLowerCase()).sort();
  return left.every((email, index) => email === right[index]);
}

/**
 * 비어 있거나, 참조 명단이 To에 잘못 들어간 경우만 공장 기본 To로 복구.
 * (임의 축소·테스트 수신 목록은 덮어쓰지 않는다.)
 */
export function shouldUseFactoryPeriodMailTo(emails: string[]): boolean {
  if (!emails.length) return true;
  return sameEmailSet(emails, defaultPeriodMailCcEmails());
}

export function shouldUseFactoryPeriodMailCc(emails: string[]): boolean {
  return sameEmailSet(emails, defaultPeriodMailCcEmails());
}

/** 기존 설정에 CC 항목이 없을 때만 기본값을 사용한다. 명시적인 빈 배열은 유지한다. */
export function resolveSavedPeriodMailCc(value: unknown): string[] {
  if (!Array.isArray(value)) return defaultPeriodMailCcEmails();
  return [...new Set(value.filter((item): item is string => typeof item === "string")
    .map(extractEmailAddress).filter((email): email is string => Boolean(email)))];
}

/** UI 명단: 공장 기본 목록이면 이름 포함 줄, 아니면 메일 한 줄씩 */
export function periodMailRecipientLinesForUi(emails: string[], kind: "to" | "cc"): string {
  const lines = kind === "to" ? DEFAULT_PERIOD_MAIL_TO_LINES : DEFAULT_PERIOD_MAIL_CC_LINES;
  if (kind === "to") {
    if (shouldUseFactoryPeriodMailTo(emails) || sameEmailSet(emails, defaultPeriodMailToEmails())) {
      return lines.join("\n");
    }
    return emails.join("\n");
  }
  if (shouldUseFactoryPeriodMailCc(emails)) return lines.join("\n");
  return emails.join("\n");
}

/** Outlook To/CC 용 — 기본 명단이면 `"이름" <mail>` 유지 */
export function outlookAddressLinesForEmails(emails: string[], kind: "to" | "cc"): string[] {
  const defaults = kind === "to" ? DEFAULT_PERIOD_MAIL_TO_LINES : DEFAULT_PERIOD_MAIL_CC_LINES;
  const byEmail = new Map<string, string>();
  for (const line of defaults) {
    const email = extractEmailAddress(line);
    if (!email) continue;
    const name = line.match(/^['"](.+?)['"]\s*</)?.[1];
    byEmail.set(email, name ? `"${name}" <${email}>` : email);
  }
  return emails.map((email) => byEmail.get(email.toLowerCase()) ?? email);
}
