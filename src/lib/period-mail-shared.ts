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

/** 메일 본문 인라인 사진 표시 폭 (Outlook·웹메일 공통). */
export const PERIOD_MAIL_IMAGE_DISPLAY_MAX_PX = 680;

/** 캡처 후 다운스케일 목표 폭 — 레티나 과대 PNG 방지. */
export const PERIOD_MAIL_CAPTURE_MAX_WIDTH_PX = 720;

export function periodMailInlineImageStyle(maxWidthPx = PERIOD_MAIL_IMAGE_DISPLAY_MAX_PX): string {
  return `max-width:${maxWidthPx}px;width:100%;height:auto;border:0;display:block;`;
}
