/** 기간 메일 PNG 검증 (클라이언트·서버 공용, server-only 금지) */

export const PERIOD_MAIL_PNG_MAX_BYTES = 6 * 1024 * 1024;

export type PeriodMailPngParseResult =
  | { ok: true; buffer: Buffer; byteLength: number }
  | { ok: false; error: string };

function isPngBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  );
}

/** data URL 또는 raw base64 PNG를 Buffer로 바꾼다. */
export function parsePeriodMailPngBase64(raw: string): PeriodMailPngParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "일정표 이미지가 없습니다. 다시 보내 주세요." };

  let base64 = trimmed;
  const dataUrl = trimmed.match(/^data:image\/png;base64,(.+)$/i);
  if (dataUrl) {
    base64 = dataUrl[1] ?? "";
  } else if (/^data:/i.test(trimmed)) {
    return { ok: false, error: "일정표는 PNG 이미지만 보낼 수 있습니다." };
  }

  base64 = base64.replace(/\s+/g, "");
  if (!base64 || /[^A-Za-z0-9+/=]/.test(base64)) {
    return { ok: false, error: "일정표 이미지 형식이 올바르지 않습니다." };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64, "base64");
  } catch {
    return { ok: false, error: "일정표 이미지를 읽지 못했습니다." };
  }

  if (!isPngBuffer(buffer)) {
    return { ok: false, error: "일정표는 PNG 이미지만 보낼 수 있습니다." };
  }
  if (buffer.length > PERIOD_MAIL_PNG_MAX_BYTES) {
    return {
      ok: false,
      error: `일정표 이미지가 너무 큽니다. (${Math.ceil(buffer.length / (1024 * 1024))}MB · 최대 ${PERIOD_MAIL_PNG_MAX_BYTES / (1024 * 1024)}MB)`,
    };
  }
  return { ok: true, buffer, byteLength: buffer.length };
}
