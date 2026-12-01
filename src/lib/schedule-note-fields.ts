/** 일정 notes 안의 용차비·용차업체 줄. ExcelJS/엑셀 파서와 무관하게 클라이언트에서도 안전. */

export function extractNoteCharterFare(notes: string | null | undefined): number | null {
  if (!notes?.trim()) return null;
  const match = notes.match(/용차비\s*:\s*([\d,]+)/);
  if (!match) return null;
  const amount = Number(match[1]!.replace(/,/g, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/** 수정 시 용차비를 바꾸거나 비운다. 주소 등 다른 메모는 유지한다. */
export function setNoteCharterFare(notes: string | null | undefined, fare: number | null) {
  const cleaned = (notes ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^용차비\s*:/.test(line))
    .join("\n");
  if (fare == null || !Number.isFinite(fare) || fare < 0) return cleaned || null;
  const line = `용차비: ${Math.round(fare)}`;
  return cleaned ? `${cleaned}\n${line}` : line;
}

export function extractNoteCharterCompany(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const match = notes.match(/용차업체\s*:\s*([^\n\r]+)/);
  const value = match?.[1]?.trim();
  return value || null;
}

export function setNoteCharterCompany(notes: string | null | undefined, company: string | null) {
  const cleaned = (notes ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^용차업체\s*:/.test(line))
    .join("\n");
  const name = company?.trim();
  if (!name) return cleaned || null;
  const line = `용차업체: ${name}`;
  return cleaned ? `${cleaned}\n${line}` : line;
}
