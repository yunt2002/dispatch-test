import type ExcelJS from "exceljs";
import {
  extractComparisonShipments,
  extractWorkbookAddress,
  findComparisonSheet,
  type ComparisonShipment,
} from "@/lib/comparison-workbook";
import { simulationVehicleName } from "@/lib/simulation-vehicles";
import { recommendForQuantity } from "@/lib/dispatch-group";

export type LogisticsVehicleHint = "1호차" | "2호차" | "스타리아" | "용차" | "택배" | null;

export type ExcelDayRegisterRow = {
  rowNumber: number;
  deliveryDate: string;
  customerName: string;
  locationName: string;
  productName: string;
  productCode: string;
  quantity: number | null;
  boxCount: number | null;
  palletCount?: number | null;
  /** 엑셀 용차비용(원). 용차 행만 의미가 있다. */
  charterFare?: number | null;
  logistics: string;
  staff?: string | null;
  address: string | null;
  vehicleHint: LogisticsVehicleHint;
};

export type ExcelDayRegisterSummary = {
  count: number;
  byLogistics: Record<string, number>;
  productNames: string[];
  locationNames: string[];
  addressCount: number;
  unrecognizedLogistics: number;
  staffCount: number;
  staffNames: string[];
};

/** 엑셀 물류 열 → 차량/외부운송 힌트. AI 없이 문자열만 본다. */
export function logisticsVehicleHint(logistics: string): LogisticsVehicleHint {
  const raw = logistics.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const own = simulationVehicleName(raw);
  if (own) return own;
  if (/용차/.test(raw)) return "용차";
  if (/택배|경동/.test(raw)) return "택배";
  // 「1호 차량」「2호차량」 외 표기
  if (/1\s*호/.test(raw)) return "1호차";
  if (/2\s*호/.test(raw)) return "2호차";
  if (/스타리|staria/i.test(raw)) return "스타리아";
  if (/3\s*호/.test(raw)) return null; // 보드에 3호가 있어도 물류 표기가 드묾 → 서버에서 이름 매칭
  return null;
}

function fromComparison(row: ComparisonShipment): ExcelDayRegisterRow {
  return {
    rowNumber: row.rowNumber,
    deliveryDate: row.date,
    customerName: row.customer.trim(),
    locationName: row.location.trim(),
    productName: row.product.trim(),
    productCode: row.productCode.trim(),
    quantity: row.quantity,
    boxCount: row.boxes,
    palletCount: row.palletCount,
    charterFare: row.charterFare,
    logistics: row.transport.trim(),
    staff: row.staff?.trim() || null,
    address: row.workbookAddress?.trim() || null,
    vehicleHint: logisticsVehicleHint(row.transport),
  };
}

export type ExcelDateRange = {
  /** 포함 시작일 YYYY-MM-DD. 없으면 하한 없음 */
  start?: string | null;
  /** 포함 종료일 YYYY-MM-DD. 없으면 상한 없음 */
  end?: string | null;
};

export function isIsoDate(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function dateInRange(date: string, range?: ExcelDateRange | null): boolean {
  if (!isIsoDate(date)) return false;
  if (range?.start && isIsoDate(range.start) && date < range.start) return false;
  if (range?.end && isIsoDate(range.end) && date > range.end) return false;
  return true;
}

function formText(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/**
 * 등록 범위:
 * - dateScope=all → 파일 전체
 * - dateScope=range(+dateStart/dateEnd) → 기간
 * - 기본(또는 day) → 보드의 date 하루만
 */
export function readDateRange(formData: FormData): ExcelDateRange {
  const scope = String(formData.get("dateScope") || "").trim();
  const legacyAll =
    formData.get("registerAll") === "on" || formData.get("registerAll") === "true";
  if (scope === "all" || legacyAll) return {};

  const limitRange =
    scope === "range" ||
    formData.get("limitRange") === "on" ||
    formData.get("limitRange") === "true";
  if (limitRange) {
    const start = formText(formData, "dateStart");
    const end = formText(formData, "dateEnd");
    if (start && !isIsoDate(start)) throw new Error("시작일 형식을 확인하세요. (YYYY-MM-DD)");
    if (end && !isIsoDate(end)) throw new Error("종료일 형식을 확인하세요. (YYYY-MM-DD)");
    if (start && end && start > end) throw new Error("기간 시작일이 종료일보다 늦습니다.");
    if (!start && !end) throw new Error("기간을 쓰려면 시작일 또는 종료일을 입력하세요.");
    return { start, end };
  }

  const day = formText(formData, "date");
  if (day && isIsoDate(day)) return { start: day, end: day };
  return {};
}

/** 보드 날짜에 데이터가 없으면 가장 가까운 등록일을 고른다. */
export function pickFocusDate(preferred: string | undefined, dates: string[]): string {
  const sorted = [...new Set(dates.filter(isIsoDate))].sort();
  if (!sorted.length) return preferred && isIsoDate(preferred) ? preferred : "";
  if (preferred && sorted.includes(preferred)) return preferred;
  if (!preferred || !isIsoDate(preferred)) return sorted[0]!;
  const target = Date.parse(`${preferred}T12:00:00Z`);
  let best = sorted[0]!;
  let bestDist = Math.abs(Date.parse(`${best}T12:00:00Z`) - target);
  for (const date of sorted) {
    const dist = Math.abs(Date.parse(`${date}T12:00:00Z`) - target);
    if (dist < bestDist) {
      best = date;
      bestDist = dist;
    }
  }
  return best;
}

function monthSheets(workbook: ExcelJS.Workbook) {
  return workbook.worksheets.filter((sheet) => /^\d{2}년\s*\d{1,2}월$/.test(sheet.name.trim()));
}

/**
 * 납품예상 일정표 행을 읽는다.
 * - date 문자열: 해당 일자만 (기존 동작)
 * - range 객체: 기간 필터. start/end 없으면 파일의 모든 납품일
 */
export function parseExcelDayRegisterRows(
  workbook: ExcelJS.Workbook,
  dateOrRange: string | ExcelDateRange = {},
): ExcelDayRegisterRow[] {
  if (typeof dateOrRange === "string") {
    if (!isIsoDate(dateOrRange)) {
      throw new Error("납품일 형식을 확인하세요. (YYYY-MM-DD)");
    }
    const sheet = findComparisonSheet(workbook, dateOrRange);
    if (!sheet) {
      throw new Error(`${dateOrRange.slice(0, 7)} 월 시트를 일정표에서 찾지 못했습니다.`);
    }
    return extractComparisonShipments(sheet, dateOrRange)
      .filter((row) => row.customer.trim() || row.product.trim())
      .map(fromComparison);
  }

  const range = dateOrRange;
  if (range.start && !isIsoDate(range.start)) throw new Error("시작일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.end && !isIsoDate(range.end)) throw new Error("종료일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.start && range.end && range.start > range.end) {
    throw new Error("기간 시작일이 종료일보다 늦습니다.");
  }

  const sheets = monthSheets(workbook);
  if (!sheets.length) {
    throw new Error("일정표에서 `26년 11월` 형식의 월 시트를 찾지 못했습니다.");
  }

  const rows: ExcelDayRegisterRow[] = [];
  for (const sheet of sheets) {
    for (const row of extractComparisonShipments(sheet, null)) {
      if (!dateInRange(row.date, range)) continue;
      if (!row.customer.trim() && !row.product.trim()) continue;
      rows.push(fromComparison(row));
    }
  }
  return rows.sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.rowNumber - b.rowNumber);
}

export function summarizeExcelDayRegisterRows(
  rows: ExcelDayRegisterRow[],
): ExcelDayRegisterSummary {
  const byLogistics: Record<string, number> = {};
  const products = new Set<string>();
  const locations = new Set<string>();
  const staffNames = new Set<string>();
  let addressCount = 0;
  let unrecognizedLogistics = 0;
  let staffCount = 0;
  for (const row of rows) {
    const key = row.logistics || "(물류 미입력)";
    byLogistics[key] = (byLogistics[key] ?? 0) + 1;
    if (row.productName) products.add(row.productName);
    if (row.locationName) locations.add(row.locationName);
    if (row.address) addressCount += 1;
    if (!row.vehicleHint && row.logistics) unrecognizedLogistics += 1;
    const staff = row.staff?.trim();
    if (staff) {
      staffCount += 1;
      staffNames.add(staff);
    }
  }
  return {
    count: rows.length,
    byLogistics,
    productNames: [...products].sort((a, b) => a.localeCompare(b, "ko")),
    locationNames: [...locations].sort((a, b) => a.localeCompare(b, "ko")),
    addressCount,
    unrecognizedLogistics,
    staffCount,
    staffNames: [...staffNames].sort((a, b) => a.localeCompare(b, "ko")),
  };
}

/**
 * 엑셀/공급계획 재등록 때 절대 지우지 않는 상태.
 * 실제 삭제는 `isExcelDayReplaceableEntry` 기준(엑셀·신청만)으로 한다.
 */
export const EXCEL_DAY_PRESERVED_STATUSES = ["DONE", "CANCELLED", "CONFIRMED"] as const;

/** Prisma deleteMany용: 엑셀에서 올라온 신청 건만 교체. */
export const EXCEL_DAY_REPLACE_WHERE = {
  source: "EXCEL" as const,
  status: "PLANNED" as const,
};

/** 재등록 시 덮어쓸 행인지. 수동(MANUAL)·확정 이상은 유지. */
export function isExcelDayReplaceableEntry(row: {
  source?: string | null;
  status: string;
}): boolean {
  return row.source === "EXCEL" && row.status === "PLANNED";
}

/** 취소·조정(음수) 행은 적재 합산에 넣지 않는다. */
export function isExcelDayAdjustmentRow(row: Pick<ExcelDayRegisterRow, "quantity" | "boxCount">) {
  return (row.quantity != null && row.quantity < 0) || (row.boxCount != null && row.boxCount < 0);
}

export function recommendExcelDayRow(
  row: ExcelDayRegisterRow,
  options: Pick<Parameters<typeof recommendForQuantity>[0], "customProduct" | "vehicles" | "regions" | "kgPerPallet">,
) {
  const adjustment = isExcelDayAdjustmentRow(row);
  const boxCount = !adjustment && row.boxCount != null && row.boxCount >= 0 ? row.boxCount : null;
  // null=PLT열 빈칸 유지, undefined=PLT열 없음(기존처럼 추천값), 음수·조정행은 합산 제외
  const excelPallet = adjustment || (row.palletCount != null && row.palletCount < 0)
    ? null
    : row.palletCount;
  const result = recommendForQuantity({
    ...options,
    locationName: row.locationName || "미확인",
    customerName: row.customerName || null,
    productCode: row.productCode || null,
    productName: row.productName || null,
    boxCount,
    palletCount: excelPallet,
  });
  return {
    quantity: row.quantity,
    boxCount,
    palletCount: excelPallet === null ? null : result.palletCount,
    result,
  };
}

export function notesWithWorkbookAddress(address: string | null, existingNotes?: string | null) {
  const base = existingNotes?.trim() || "";
  if (!address?.trim()) return base || null;
  if (base.includes(address.trim())) return base;
  return base ? `${base}\n주소: ${address.trim()}` : `주소: ${address.trim()}`;
}

/** 용차 행의 엑셀 운임을 메모에 남긴다. 같은 금액이 여러 품목 행에 반복될 수 있다. */
export function notesWithCharterFare(fare: number | null | undefined, existingNotes?: string | null) {
  const base = existingNotes?.trim() || "";
  if (fare == null || !Number.isFinite(fare) || fare < 0) return base || null;
  const line = `용차비: ${Math.round(fare)}`;
  if (/용차비\s*:/.test(base)) return base;
  return base ? `${base}\n${line}` : line;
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

export function notesWithCharterCompany(company: string | null | undefined, existingNotes?: string | null) {
  const base = existingNotes?.trim() || "";
  const name = company?.trim();
  if (!name) return base || null;
  const line = `용차업체: ${name}`;
  if (/용차업체\s*:/.test(base)) return base;
  return base ? `${base}\n${line}` : line;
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

export function notesWithExcelDayMeta(input: {
  address?: string | null;
  charterFare?: number | null;
  charterCompany?: string | null;
  existingNotes?: string | null;
}) {
  const withAddress = notesWithWorkbookAddress(input.address ?? null, input.existingNotes);
  const withFare = notesWithCharterFare(input.charterFare, withAddress);
  return notesWithCharterCompany(input.charterCompany, withFare);
}

/** 메모(비고)에 `주소: ...` 또는 도로명 주소가 있으면 추출한다. */
export function extractNoteAddress(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const road = extractWorkbookAddress(notes);
  if (road) return road;
  const tagged = notes.match(/주소\s*:\s*([^\n\r]+)/);
  const value = tagged?.[1]?.trim();
  return value && value.length >= 5 ? value : null;
}

export function extractNoteCharterFare(notes: string | null | undefined): number | null {
  if (!notes?.trim()) return null;
  const match = notes.match(/용차비\s*:\s*([\d,]+)/);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function normalizeProductKey(name: string) {
  return name.replace(/\s+/g, " ").trim().normalize("NFKC").toLocaleLowerCase("ko-KR");
}

/** 목록에 없는 품명 (신규 보강 대상). */
export function missingProductNames(
  rows: ExcelDayRegisterRow[],
  knownNames: string[],
): string[] {
  const known = new Set(knownNames.map(normalizeProductKey).filter(Boolean));
  const missing = new Set<string>();
  for (const row of rows) {
    if (!row.productName) continue;
    if (!known.has(normalizeProductKey(row.productName))) missing.add(row.productName);
  }
  return [...missing].sort((a, b) => a.localeCompare(b, "ko"));
}

/** 목록에 없는 지역명. */
export function missingLocationNames(
  rows: ExcelDayRegisterRow[],
  knownLocations: string[],
): string[] {
  const known = new Set(knownLocations.map((name) => name.trim()).filter(Boolean));
  const missing = new Set<string>();
  for (const row of rows) {
    if (!row.locationName) continue;
    if (!known.has(row.locationName)) missing.add(row.locationName);
  }
  return [...missing].sort((a, b) => a.localeCompare(b, "ko"));
}

export { extractWorkbookAddress };
