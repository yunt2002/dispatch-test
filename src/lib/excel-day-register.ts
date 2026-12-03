import type ExcelJS from "exceljs";
import {
  extractComparisonShipments,
  findComparisonSheet,
  type ComparisonShipment,
} from "@/lib/comparison-workbook";
import {
  resolveCustomerAddress,
  resolveLocationFromCustomer,
} from "@/lib/delivery-customers";
import { recommendForQuantity } from "@/lib/dispatch-group";
import { confirmedSimulationAddress } from "@/lib/simulation-address";
import { simulationVehicleName } from "@/lib/simulation-vehicles";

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
  /** 물류 열에 사람 이름이 들어와 납품직원으로 옮긴 경우 */
  logisticsMovedToStaff?: boolean;
};

export type ExcelDayRegisterSummary = {
  count: number;
  byLogistics: Record<string, number>;
  productNames: string[];
  locationNames: string[];
  addressCount: number;
  /** 엑셀·마스터·확인 주소로도 채우지 못한 건수 */
  missingAddressCount: number;
  unrecognizedLogistics: number;
  unrecognizedLogisticsSamples: string[];
  /** 물류 열 → 납품직원으로 옮긴 사람 이름 건수 */
  personLogisticsCount: number;
  personLogisticsSamples: string[];
  staffCount: number;
  staffNames: string[];
};

/** 엑셀 물류 열 → 차량/외부운송 힌트. AI 없이 문자열만 본다. */
export function logisticsVehicleHint(logistics: string): LogisticsVehicleHint {
  const raw = logistics.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const own = simulationVehicleName(raw);
  if (own) return own;
  if (/용차|용\s*차|외부\s*차|차\s*대/.test(raw)) return "용차";
  if (/택배|경동|로젠|한진|cj\s*대한통운|쿠팡/i.test(raw)) return "택배";
  // 「1호 차량」「2호차량」「1호(지방)」 외 표기
  if (/1\s*호/.test(raw)) return "1호차";
  if (/2\s*호/.test(raw)) return "2호차";
  if (/스타리|staria|스타리아/i.test(raw)) return "스타리아";
  if (/3\s*호/.test(raw)) return null; // 보드에 3호가 있어도 물류 표기가 드묾 → 서버에서 이름 매칭
  return null;
}

/** 직함(+선택 호칭 님). `장님$`로 먼저 자르면 「본부장님」→「본부」가 되므로 직함을 한 덩어리로 본다. */
const LOGISTICS_TITLE_CORE =
  "(본부장|팀장|과장|대리|주임|사원|부장|이사|실장|사장|대표|매니저|계장)";

/**
 * 물류 칸에 직함·호칭(또는 이름+직함)이 들어온 경우.
 * 차량 힌트가 잡히면 사람 이름으로 보지 않는다.
 */
export function logisticsLooksLikePersonName(logistics: string): boolean {
  const raw = logistics.replace(/\s+/g, " ").trim();
  if (!raw || logisticsVehicleHint(raw)) return false;
  if (/미정|미지정|확인중|추후|배정|없음/.test(raw)) return false;
  return new RegExp(`${LOGISTICS_TITLE_CORE}님?$`).test(raw) || new RegExp(LOGISTICS_TITLE_CORE).test(raw);
}

/**
 * 직함·호칭만 있고 사람 이름이 없는 경우(예: 본부장님, 팀장).
 * 「홍길동 과장」처럼 이름+직함은 false.
 */
export function logisticsIsTitleOnly(logistics: string): boolean {
  const raw = logistics.replace(/\s+/g, " ").trim();
  if (!raw || !logisticsLooksLikePersonName(raw)) return false;
  const rest = raw
    .replace(new RegExp(`${LOGISTICS_TITLE_CORE}님?`, "g"), "")
    .replace(/\s+/g, "")
    .trim();
  return rest.length === 0;
}

/**
 * 물류 칸 사람 표기 정리.
 * - 이름(+직함) → 납품직원으로 옮기고 물류 비움
 * - 직함만(본부장님 등) → 물류만 비움(직원 칸에 올리지 않음). 납품예상 표에서 직원이 직접 고친다.
 */
export function normalizeExcelDayLogisticsRow(row: ExcelDayRegisterRow): ExcelDayRegisterRow {
  const logistics = row.logistics.replace(/\s+/g, " ").trim();
  const hint = logisticsVehicleHint(logistics);
  if (!logistics) {
    return { ...row, logistics: "", vehicleHint: null, logisticsMovedToStaff: false };
  }
  if (hint) {
    return { ...row, logistics, vehicleHint: hint, logisticsMovedToStaff: false };
  }
  if (logisticsIsTitleOnly(logistics)) {
    return {
      ...row,
      logistics: "",
      vehicleHint: null,
      logisticsMovedToStaff: false,
    };
  }
  if (logisticsLooksLikePersonName(logistics)) {
    return {
      ...row,
      logistics: "",
      vehicleHint: null,
      staff: row.staff?.trim() || logistics,
      logisticsMovedToStaff: true,
    };
  }
  return { ...row, logistics, vehicleHint: null, logisticsMovedToStaff: false };
}

export function excelDayRowHasResolvableAddress(row: ExcelDayRegisterRow): boolean {
  if (row.address?.trim()) return true;
  if (resolveCustomerAddress(row.customerName)) return true;
  const location = resolveExcelDayLocationName(row);
  return Boolean(confirmedSimulationAddress(row.customerName, location));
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
    return dedupeExcelDayRegisterRows(
      hydrateExcelDayLocations(
        extractComparisonShipments(sheet, dateOrRange)
          .filter((row) => row.customer.trim() || row.product.trim())
          .map(fromComparison)
          .map(normalizeExcelDayLogisticsRow),
      ),
    );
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
      rows.push(normalizeExcelDayLogisticsRow(fromComparison(row)));
    }
  }
  return dedupeExcelDayRegisterRows(
    hydrateExcelDayLocations(
      rows.sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.rowNumber - b.rowNumber),
    ),
  );
}

/** 취소·조정(음수) 행은 적재 합산에 넣지 않는다. */
export function isExcelDayAdjustmentRow(row: Pick<ExcelDayRegisterRow, "quantity" | "boxCount">) {
  return (row.quantity != null && row.quantity < 0) || (row.boxCount != null && row.boxCount < 0);
}

/** 등록용 동일 납품 키. 위치는 거래처 폴백 후 키로 잡아 빈칸·광주 중복을 합친다. */
function excelDayIdentityKey(row: ExcelDayRegisterRow): string {
  const product = (row.productCode || row.productName || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("ko-KR");
  const customer = row.customerName.replace(/\s+/g, " ").trim().toLocaleLowerCase("ko-KR");
  const location = resolveExcelDayLocationName(row).replace(/\s+/g, " ").trim().toLocaleLowerCase("ko-KR");
  return `${row.deliveryDate}|${customer}|${location}|${product}`;
}

function excelDayRowCompleteness(row: ExcelDayRegisterRow): number {
  let score = 0;
  if (row.palletCount != null && row.palletCount > 0) score += 100;
  if (row.palletCount != null) score += 10;
  if (row.boxCount != null) score += 5;
  if (row.quantity != null) score += 3;
  if (row.address) score += 2;
  if (row.staff) score += 1;
  if (row.logistics) score += 1;
  if (row.productCode) score += 1;
  return score;
}

function pickPreferredExcelDayRow(a: ExcelDayRegisterRow, b: ExcelDayRegisterRow): ExcelDayRegisterRow {
  const preferB = excelDayRowCompleteness(b) > excelDayRowCompleteness(a);
  const primary = preferB ? b : a;
  const secondary = preferB ? a : b;
  return {
    ...primary,
    rowNumber: Math.min(primary.rowNumber, secondary.rowNumber),
    locationName: primary.locationName || secondary.locationName,
    productCode: primary.productCode || secondary.productCode,
    productName: primary.productName || secondary.productName,
    quantity: primary.quantity ?? secondary.quantity,
    boxCount: primary.boxCount ?? secondary.boxCount,
    palletCount: primary.palletCount ?? secondary.palletCount,
    charterFare: primary.charterFare ?? secondary.charterFare,
    logistics: primary.logistics || secondary.logistics,
    staff: primary.staff || secondary.staff,
    address: primary.address || secondary.address,
    vehicleHint: primary.vehicleHint ?? secondary.vehicleHint,
    logisticsMovedToStaff: Boolean(primary.logisticsMovedToStaff || secondary.logisticsMovedToStaff),
  };
}

/**
 * 같은 날·거래처·위치·품목의 중복 행을 하나로 합친다.
 * PLT·박스·주소가 더 채워진 행을 우선하고, 음수 조정행은 그대로 둔다.
 */
export function dedupeExcelDayRegisterRows(rows: ExcelDayRegisterRow[]): ExcelDayRegisterRow[] {
  const preferred = new Map<string, ExcelDayRegisterRow>();
  for (const row of rows) {
    if (isExcelDayAdjustmentRow(row)) continue;
    const key = excelDayIdentityKey(row);
    const prev = preferred.get(key);
    preferred.set(key, prev ? pickPreferredExcelDayRow(prev, row) : row);
  }

  const seen = new Set<string>();
  const out: ExcelDayRegisterRow[] = [];
  for (const row of rows) {
    if (isExcelDayAdjustmentRow(row)) {
      out.push(row);
      continue;
    }
    const key = excelDayIdentityKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(preferred.get(key)!);
  }
  return out;
}

export function summarizeExcelDayRegisterRows(
  rows: ExcelDayRegisterRow[],
): ExcelDayRegisterSummary {
  const byLogistics: Record<string, number> = {};
  const products = new Set<string>();
  const locations = new Set<string>();
  const staffNames = new Set<string>();
  const unrecognizedSamples = new Set<string>();
  const personSamples = new Set<string>();
  let addressCount = 0;
  let missingAddressCount = 0;
  let unrecognizedLogistics = 0;
  let personLogisticsCount = 0;
  let staffCount = 0;
  for (const row of rows) {
    const key = row.logisticsMovedToStaff
      ? `(직원으로 이동) ${row.staff || "이름"}`
      : row.logistics || "(물류 미입력)";
    byLogistics[key] = (byLogistics[key] ?? 0) + 1;
    if (row.productName) products.add(row.productName);
    if (row.locationName) locations.add(row.locationName);
    if (row.address) addressCount += 1;
    if (!excelDayRowHasResolvableAddress(row)) missingAddressCount += 1;
    if (row.logisticsMovedToStaff) {
      personLogisticsCount += 1;
      if (row.staff) personSamples.add(row.staff);
    } else if (!row.vehicleHint && row.logistics) {
      unrecognizedLogistics += 1;
      unrecognizedSamples.add(row.logistics);
    }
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
    missingAddressCount,
    unrecognizedLogistics,
    unrecognizedLogisticsSamples: [...unrecognizedSamples]
      .sort((a, b) => a.localeCompare(b, "ko"))
      .slice(0, 8),
    personLogisticsCount,
    personLogisticsSamples: [...personSamples]
      .sort((a, b) => a.localeCompare(b, "ko"))
      .slice(0, 8),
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

export function resolveExcelDayLocationName(row: Pick<ExcelDayRegisterRow, "locationName" | "customerName">) {
  return (
    row.locationName.trim() ||
    resolveLocationFromCustomer(row.customerName) ||
    "미확인"
  );
}

/** dedupe 전에 빈 위치를 거래처 마스터로 채운다. */
export function hydrateExcelDayLocations(rows: ExcelDayRegisterRow[]): ExcelDayRegisterRow[] {
  return rows.map((row) => {
    const locationName = resolveExcelDayLocationName(row);
    return locationName === row.locationName ? row : { ...row, locationName };
  });
}

/** 품명에 적힌 `(3 PLTS)` · `3 PLT` 표기를 읽는다. 임의 환산이 아니라 표기값. */
export function palletCountFromProductLabel(productName: string | null | undefined): number | null {
  const raw = productName?.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const match =
    raw.match(/\((\d+)\s*PLTS?\)/i) ||
    raw.match(/(?:^|[^\d])(\d+)\s*PLTS?\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isInteger(amount) && amount > 0 ? amount : null;
}

export function recommendExcelDayRow(
  row: ExcelDayRegisterRow,
  options: Pick<Parameters<typeof recommendForQuantity>[0], "customProduct" | "vehicles" | "regions" | "kgPerPallet">,
) {
  const adjustment = isExcelDayAdjustmentRow(row);
  const rawBox = !adjustment && row.boxCount != null && row.boxCount >= 0 ? row.boxCount : null;
  const boxCount = rawBox == null ? null : rawBox === 0 ? 0 : Math.ceil(rawBox);
  // null=PLT열 빈칸 유지, undefined=PLT열 없음(기존처럼 추천값), 음수·조정행은 합산 제외
  let excelPallet: number | null | undefined =
    adjustment || (row.palletCount != null && row.palletCount < 0) ? null : row.palletCount;
  // 엑셀 PLT가 비어 있거나 열이 없어도 품명 `(3 PLTS)` 표기가 있으면 그 값을 쓴다.
  if (!adjustment && excelPallet == null) {
    const labeled = palletCountFromProductLabel(row.productName);
    if (labeled != null) excelPallet = labeled;
  }
  if (excelPallet != null && excelPallet > 0) excelPallet = Math.ceil(excelPallet);
  const result = recommendForQuantity({
    ...options,
    locationName: resolveExcelDayLocationName(row),
    customerName: row.customerName || null,
    productCode: row.productCode || null,
    productName: row.productName || null,
    boxCount,
    palletCount: excelPallet,
  });
  const resolvedPallet = excelPallet === null ? null : (excelPallet ?? result.palletCount);
  return {
    quantity: row.quantity,
    boxCount,
    palletCount:
      resolvedPallet == null ? null : resolvedPallet === 0 ? 0 : Math.ceil(resolvedPallet),
    result,
  };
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

/** 목록에 없는 지역명. 거래처 폴백 위치도 포함한다. */
export function missingLocationNames(
  rows: ExcelDayRegisterRow[],
  knownLocations: string[],
): string[] {
  const known = new Set(knownLocations.map((name) => name.trim()).filter(Boolean));
  const missing = new Set<string>();
  for (const row of rows) {
    const locationName = resolveExcelDayLocationName(row);
    if (!locationName || locationName === "미확인") continue;
    if (!known.has(locationName)) missing.add(locationName);
  }
  return [...missing].sort((a, b) => a.localeCompare(b, "ko"));
}

