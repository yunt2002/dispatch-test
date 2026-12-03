/**
 * 예전 notes에 남아 있던 `용차비:` / `용차업체:` 줄 이관용.
 * 신규 저장은 ScheduleEntry.charterFare / charterCompany 컬럼을 쓴다.
 */

function noteLines(notes: string | null | undefined): string[] {
  return (notes ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function extractNoteCharterFare(notes: string | null | undefined): number | null {
  if (!notes?.trim()) return null;
  const match = notes.match(/용차비\s*:\s*([\d,]+)/);
  if (!match) return null;
  const amount = Number(match[1]!.replace(/,/g, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function extractNoteCharterCompany(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const match = notes.match(/용차업체\s*:\s*([^\n\r]+)/);
  const value = match?.[1]?.trim();
  return value || null;
}

/** notes에서 용차비·용차업체 구조화 줄만 제거한다. */
export function stripNoteCharterLines(notes: string | null | undefined): string | null {
  const cleaned = noteLines(notes)
    .filter((line) => !/^용차비\s*:/.test(line) && !/^용차업체\s*:/.test(line))
    .join("\n");
  return cleaned.trim() ? cleaned : null;
}
