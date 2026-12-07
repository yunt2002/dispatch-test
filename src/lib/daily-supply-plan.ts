import type ExcelJS from "exceljs";
import { cellText } from "@/lib/delivery-excel";
import {
  matchDeliveryCustomer,
  resolveLocationFromCustomer,
  type DeliveryVehicleHint,
} from "@/lib/delivery-customers";
import {
  dateInRange,
  isIsoDate,
  logisticsVehicleHint,
  type ExcelDateRange,
  type ExcelDayRegisterRow,
  type LogisticsVehicleHint,
} from "@/lib/excel-day-register";
import { matchProductLoading } from "@/lib/product-loading";
import {
  isPlausibleSupplyPlanDate,
  resolveSupplyRowIdentity,
  sectionHintFromTitle,
  type SupplyPlanDisplayCell,
  type SupplyPlanDisplaySnapshot,
} from "@/lib/supply-plan-display";

const SKIP_SHEET = /예상\s*재고|재고\s*\(/i;

export type DailySupplyPlanRow = {
  sheetName: string;
  rowNumber: number;
  deliveryDate: string;
  customerName: string;
  locationName: string;
  productName: string;
  productCode: string;
  quantityEa: number;
  boxCount: number | null;
  palletCount: number | null;
  vehicleHint: LogisticsVehicleHint;
  warning: string | null;
};

export type DailySupplyPlanParseResult = {
  /** 단일 일자 모드일 때만 채워진다. 전체/기간은 null */
  date: string | null;
  range: ExcelDateRange;
  rows: DailySupplyPlanRow[];
  sheetReports: { sheetName: string; supplyRows: number; skipped: boolean; note?: string }[];
};

function asDateIso(
  value: ExcelJS.CellValue,
  options?: { allowSerialNumber?: boolean },
): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // ExcelJS는 달력 날짜를 UTC 자정으로 주는 경우가 많다.
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    const iso = `${y}-${m}-${d}`;
    return isPlausibleSupplyPlanDate(iso) ? iso : null;
  }
  // 숫자 시리얼은 「날짜」 행에서만. 그 외는 EA 수량과 구분 불가.
  if (options?.allowSerialNumber && typeof value === "number" && Number.isFinite(value)) {
    const serial = Math.round(value);
    if (serial < 43_800 || serial > 50_000) return null; // 대략 2020~2036
    const utc = Date.UTC(1899, 11, 30) + serial * 86_400_000;
    const dt = new Date(utc);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    const iso = `${y}-${m}-${d}`;
    return isPlausibleSupplyPlanDate(iso) ? iso : null;
  }
  const text = cellText(value).trim();
  const m = text.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    return isPlausibleSupplyPlanDate(iso) ? iso : null;
  }
  return null;
}

function asNumber(value: ExcelJS.CellValue): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "object" && value && "result" in value) {
    const result = (value as { result?: unknown }).result;
    if (typeof result === "number" && Number.isFinite(result)) return result;
  }
  const text = cellText(value).replace(/,/g, "").trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** 파일명 `일일 공급 계획_261130.xlsx` → 2026-11-30 */
export function parseSupplyPlanDateFromFilename(name: string): string | null {
  const match = name.match(/(?:^|[_\s-])(\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if (!match) return null;
  const yy = Number(match[1]);
  const mm = Number(match[2]);
  const dd = Number(match[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function sheetCustomerHint(sheetName: string): string {
  return sheetName.replace(/\([^)]*\)\s*$/, "").replace(/,/g, " ").trim();
}

function vehicleHintFromDelivery(hint: DeliveryVehicleHint | undefined): LogisticsVehicleHint {
  if (hint === "1HO") return "1호차";
  if (hint === "2HO") return "2호차";
  return null;
}

function inferCustomer(sheetName: string, blockLabel: string): string {
  const candidates = [blockLabel, sheetCustomerHint(sheetName)];
  for (const raw of candidates) {
    const hit = matchDeliveryCustomer(raw);
    if (hit) return hit.name;
  }
  // 블록 첫 줄이 고객명인 경우 (디아이씨 / 지엠비 / 삼현 / 씨앤엠 김해)
  const firstLine = blockLabel.split(/\n/)[0]?.trim() || "";
  if (firstLine && !/^\d/.test(firstLine) && firstLine.length <= 40) {
    const hit = matchDeliveryCustomer(firstLine);
    if (hit) return hit.name;
    if (!/로터|rotor|magnet|shaft|pump|core|공급|계획|네오/i.test(firstLine)) {
      return firstLine;
    }
  }
  return sheetCustomerHint(sheetName) || "미확인";
}

const PRODUCT_CODE_TOKEN = /^[A-Z0-9][A-Z0-9._-]{4,}$/i;

function splitProductLabel(label: string): { productName: string; productCode: string } {
  const lines = label
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return { productName: "", productCode: "" };

  // 1) 단독 줄 품번 (LG형)
  let codeLike = [...lines].reverse().find((line) => PRODUCT_CODE_TOKEN.test(line)) ?? "";

  // 2) 품명 괄호 품번 — MAIN MAGNET (MS131-0241004M-01)
  if (!codeLike) {
    const joined = lines.join(" ");
    const paren = joined.match(/\(([A-Z0-9][A-Z0-9._-]{4,})\)\s*$/i);
    if (paren) codeLike = paren[1]!;
  }

  let productName = lines.filter((line) => line !== codeLike).join(" ").trim() || lines[0]!;
  if (codeLike) {
    productName = productName
      .replace(new RegExp(`\\(\\s*${codeLike.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)\\s*$`, "i"), "")
      .trim();
  }
  return { productName: productName || lines[0]!, productCode: codeLike };
}

function convertEa(
  quantityEa: number,
  productCode: string,
  productName: string,
): { boxCount: number | null; palletCount: number | null; warning: string | null } {
  const family = matchProductLoading(productCode || null, productName || null);
  if (!family?.piecesPerBox || family.piecesPerBox <= 0) {
    return {
      boxCount: null,
      palletCount: null,
      warning: "입수(박스당 개수)를 찾지 못해 EA만 저장합니다. 박스·PLT를 확인하세요.",
    };
  }
  // 원본 일정표와 같이 박스·PLT는 정수(올림). 40/60 → 0.67이 아니라 1.
  const boxCount = Math.ceil(quantityEa / family.piecesPerBox);
  if (family.boxesPerPallet && family.boxesPerPallet > 0) {
    const palletCount = Math.ceil(boxCount / family.boxesPerPallet);
    return { boxCount, palletCount, warning: null };
  }
  return {
    boxCount,
    palletCount: null,
    warning: "낱개 품목 · PLT 환산 없음",
  };
}

type DateMap = Map<string, number>; // iso -> col

function findDateMaps(sheet: ExcelJS.Worksheet): { row: number; cols: DateMap }[] {
  const maps: { row: number; cols: DateMap }[] = [];
  const maxRow = Math.min(sheet.rowCount || 0, 200);
  const maxCol = Math.min(sheet.columnCount || 0, 120);
  for (let r = 1; r <= maxRow; r++) {
    const row = sheet.getRow(r);
    let hasDateLabel = false;
    for (let c = 1; c <= maxCol; c++) {
      const text = cellText(row.getCell(c).value).replace(/\s+/g, "");
      if (text === "날짜") {
        hasDateLabel = true;
        break;
      }
    }
    const cols: DateMap = new Map();
    for (let c = 1; c <= maxCol; c++) {
      const iso = asDateIso(row.getCell(c).value, { allowSerialNumber: hasDateLabel });
      if (iso) cols.set(iso, c);
    }
    if (cols.size >= 3 || (hasDateLabel && cols.size >= 1)) {
      maps.push({ row: r, cols });
    }
  }
  return maps;
}

function metricLabel(row: ExcelJS.Row, maxCol: number): string {
  for (let c = 1; c <= Math.min(8, maxCol); c++) {
    const text = cellText(row.getCell(c).value).replace(/\s+/g, "");
    if (/^(소요량|공급|업체재고|계획|재고|과부족)$/.test(text)) return text;
  }
  return "";
}

function blockLabelNear(sheet: ExcelJS.Worksheet, rowNumber: number, maxCol: number): string {
  for (let r = rowNumber; r >= Math.max(1, rowNumber - 8); r--) {
    const row = sheet.getRow(r);
    for (const c of [2, 3, 1, 4]) {
      if (c > maxCol) continue;
      const text = cellText(row.getCell(c).value).trim();
      if (!text) continue;
      if (/^(소요량|공급|업체재고|날짜|계획|재고|과부족|업체명|품명|품번)$/.test(text.replace(/\s+/g, ""))) {
        continue;
      }
      if (/네오\s*마그네틱|공급계획|공급수량/.test(text)) continue;
      return text;
    }
  }
  return "";
}

/** 「○○ 공급계획」 블록 제목에서 거래처를 찾는다. */
function sectionCustomerNear(sheet: ExcelJS.Worksheet, rowNumber: number, maxCol: number): string {
  for (let r = rowNumber; r >= 1; r--) {
    const row = sheet.getRow(r);
    for (let c = 1; c <= Math.min(maxCol, 12); c++) {
      const text = cellText(row.getCell(c).value).trim();
      if (!text) continue;
      const hint = sectionHintFromTitle(text);
      if (hint?.kind === "customer") return hint.name;
    }
  }
  return "";
}

function lgCustomerAndProduct(row: ExcelJS.Row): { customer: string; product: string; code: string } | null {
  const customer = cellText(row.getCell(2).value).trim();
  const productRaw = cellText(row.getCell(3).value).trim();
  const code = cellText(row.getCell(4).value).trim();
  const metric = cellText(row.getCell(5).value).replace(/\s+/g, "");
  if (metric !== "공급") return null;
  if (!customer && !productRaw) return null;
  const { productName, productCode } = splitProductLabel(productRaw);
  return {
    customer: customer || "미확인",
    product: productName,
    code: code || productCode,
  };
}

/**
 * 일일 공급 계획에서 「공급」 수량을 뽑는다.
 * - date 문자열: 해당 일자만
 * - range 객체(빈 객체 포함): 기간 필터. start/end 없으면 파일의 모든 공급일
 */
export function parseDailySupplyPlan(
  workbook: ExcelJS.Workbook,
  dateOrRange: string | ExcelDateRange = {},
): DailySupplyPlanParseResult {
  const range: ExcelDateRange =
    typeof dateOrRange === "string" ? { start: dateOrRange, end: dateOrRange } : dateOrRange;
  if (typeof dateOrRange === "string" && !isIsoDate(dateOrRange)) {
    throw new Error("납품일 형식을 확인하세요. (YYYY-MM-DD)");
  }
  if (range.start && !isIsoDate(range.start)) throw new Error("시작일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.end && !isIsoDate(range.end)) throw new Error("종료일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.start && range.end && range.start > range.end) {
    throw new Error("기간 시작일이 종료일보다 늦습니다.");
  }

  const singleDate = typeof dateOrRange === "string" ? dateOrRange : null;
  const rows: DailySupplyPlanRow[] = [];
  const sheetReports: DailySupplyPlanParseResult["sheetReports"] = [];

  for (const sheet of workbook.worksheets) {
    const sheetName = sheet.name?.trim() || "Sheet";
    if (SKIP_SHEET.test(sheetName)) {
      sheetReports.push({ sheetName, supplyRows: 0, skipped: true, note: "재고 요약 시트" });
      continue;
    }

    const maxCol = Math.min(sheet.columnCount || 0, 120);
    const dateMaps = findDateMaps(sheet);
    if (!dateMaps.length) {
      sheetReports.push({ sheetName, supplyRows: 0, skipped: true, note: "날짜 열 없음" });
      continue;
    }

    const beforeCount = rows.length;
    const maxRow = Math.min(sheet.rowCount || 0, 400);

    for (let r = 1; r <= maxRow; r++) {
      const row = sheet.getRow(r);
      const metric = metricLabel(row, maxCol);
      if (metric !== "공급") continue;

      const dateMap =
        [...dateMaps].reverse().find((map) => map.row < r) ?? dateMaps[dateMaps.length - 1];

      for (const [isoDate, col] of dateMap.cols) {
        if (!dateInRange(isoDate, range)) continue;
        const qty = asNumber(row.getCell(col).value);
        if (qty == null || qty <= 0) continue;

        const lg = lgCustomerAndProduct(row);
        const label = blockLabelNear(sheet, r, maxCol);
        const sectionCustomer = sectionCustomerNear(sheet, r, maxCol);
        const rawCustomer = lg
          ? lg.customer
          : sectionCustomer || inferCustomer(sheetName, label);
        const delivery = matchDeliveryCustomer(rawCustomer);
        const customerName = delivery?.name ?? rawCustomer;
        const productParts = lg
          ? {
              productName: splitProductLabel(lg.product).productName || lg.product,
              productCode: lg.code || splitProductLabel(lg.product).productCode,
            }
          : splitProductLabel(label);
        if (!productParts.productName || productParts.productName === customerName) {
          if (!lg) continue;
        }

        const locationName =
          resolveLocationFromCustomer(customerName) || delivery?.locationHint || "미확인";
        const converted = convertEa(qty, productParts.productCode, productParts.productName);
        const vehicleHint =
          vehicleHintFromDelivery(delivery?.vehicleHint) ??
          logisticsVehicleHint(delivery?.vehicleHint === "FLEX" ? "" : "");

        rows.push({
          sheetName,
          rowNumber: r,
          deliveryDate: isoDate,
          customerName,
          locationName,
          productName: productParts.productName || label || "품명 미확인",
          productCode: productParts.productCode,
          quantityEa: qty,
          boxCount: converted.boxCount,
          palletCount: converted.palletCount,
          vehicleHint,
          warning: converted.warning,
        });
      }
    }

    sheetReports.push({
      sheetName,
      supplyRows: rows.length - beforeCount,
      skipped: false,
      note:
        singleDate && !dateMaps.some((m) => m.cols.has(singleDate))
          ? "해당 일자 열 없음"
          : undefined,
    });
  }

  rows.sort(
    (a, b) =>
      a.deliveryDate.localeCompare(b.deliveryDate) ||
      a.sheetName.localeCompare(b.sheetName, "ko") ||
      a.rowNumber - b.rowNumber,
  );

  return { date: singleDate, range, rows, sheetReports };
}

export function supplyPlanRowsToExcelDayRows(
  parsed: DailySupplyPlanParseResult,
): ExcelDayRegisterRow[] {
  return parsed.rows.map((row) => {
    const logistics =
      row.vehicleHint === "1호차"
        ? "1호 차량"
        : row.vehicleHint === "2호차"
          ? "2호 차량"
          : row.vehicleHint === "용차"
            ? "용차"
            : "";
    return {
      rowNumber: row.rowNumber,
      deliveryDate: row.deliveryDate,
      customerName: row.customerName,
      locationName: row.locationName,
      productName: row.productName,
      productCode: row.productCode,
      quantity: row.quantityEa,
      boxCount: row.boxCount,
      palletCount: row.palletCount,
      logistics,
      staff: null,
      address: matchDeliveryCustomer(row.customerName)?.address ?? null,
      vehicleHint: row.vehicleHint,
    };
  });
}

export function summarizeSupplyPlan(parsed: DailySupplyPlanParseResult) {
  const byCustomer: Record<string, number> = {};
  const byDate: Record<string, number> = {};
  for (const row of parsed.rows) {
    byCustomer[row.customerName] = (byCustomer[row.customerName] ?? 0) + 1;
    byDate[row.deliveryDate] = (byDate[row.deliveryDate] ?? 0) + 1;
  }
  return {
    count: parsed.rows.length,
    byCustomer,
    byDate,
    dateCount: Object.keys(byDate).length,
    warnings: parsed.rows.filter((row) => row.warning).length,
    activeSheets: parsed.sheetReports.filter((s) => !s.skipped && s.supplyRows > 0).length,
  };
}

function displayMetric(row: SupplyPlanDisplayCell[]): string {
  for (const cell of row.slice(0, 8)) {
    const text = cell.text.replace(/\s+/g, "");
    if (/^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text)) return text;
  }
  return "";
}

function displayNumber(text: string): number | null {
  const cleaned = text.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}


/**
 * 화면에 올린 공급 계획 스냅샷에서 「공급」 수량을 뽑아 납품예상 등록 행으로 만든다.
 */
export function parseSupplyPlanFromDisplay(
  snapshot: SupplyPlanDisplaySnapshot,
  dateOrRange: string | ExcelDateRange = {},
): DailySupplyPlanParseResult {
  const range: ExcelDateRange =
    typeof dateOrRange === "string" ? { start: dateOrRange, end: dateOrRange } : dateOrRange;
  if (typeof dateOrRange === "string" && !isIsoDate(dateOrRange)) {
    throw new Error("납품일 형식을 확인하세요. (YYYY-MM-DD)");
  }
  if (range.start && !isIsoDate(range.start)) throw new Error("시작일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.end && !isIsoDate(range.end)) throw new Error("종료일 형식을 확인하세요. (YYYY-MM-DD)");
  if (range.start && range.end && range.start > range.end) {
    throw new Error("기간 시작일이 종료일보다 늦습니다.");
  }

  const singleDate = typeof dateOrRange === "string" ? dateOrRange : null;
  const rows: DailySupplyPlanRow[] = [];
  const sheetReports: DailySupplyPlanParseResult["sheetReports"] = [];

  for (const sheet of snapshot.sheets) {
    if (sheet.skipped || !sheet.rows.length) {
      sheetReports.push({
        sheetName: sheet.name,
        supplyRows: 0,
        skipped: true,
        note: sheet.note || "스킵",
      });
      continue;
    }

    const dateMaps: { row: number; cols: Map<string, number> }[] = [];
    sheet.rows.forEach((row, rowIndex) => {
      const cols = new Map<string, number>();
      row.forEach((cell, colIndex) => {
        if (cell.isoDate) cols.set(cell.isoDate, colIndex);
      });
      if (cols.size >= 1 && row.some((cell) => cell.role === "date" || cell.isoDate)) {
        dateMaps.push({ row: rowIndex, cols });
      }
    });

    if (!dateMaps.length) {
      sheetReports.push({ sheetName: sheet.name, supplyRows: 0, skipped: true, note: "날짜 열 없음" });
      continue;
    }

    const before = rows.length;
    sheet.rows.forEach((row, rowIndex) => {
      if (displayMetric(row) !== "공급") return;
      const dateMap =
        [...dateMaps].reverse().find((map) => map.row < rowIndex) ?? dateMaps[dateMaps.length - 1];

      for (const [isoDate, col] of dateMap.cols) {
        if (!isPlausibleSupplyPlanDate(isoDate)) continue;
        if (!dateInRange(isoDate, range)) continue;
        const qty = displayNumber(row[col]?.text ?? "");
        if (qty == null || qty <= 0) continue;

        const identity = resolveSupplyRowIdentity(sheet.rows, rowIndex);
        const customerName =
          matchDeliveryCustomer(identity.customer)?.name ??
          matchDeliveryCustomer(inferCustomer(sheet.name, identity.product))?.name ??
          (identity.customer || inferCustomer(sheet.name, identity.product));
        const productParts = splitProductLabel(identity.product);
        const productCode = (identity.code || productParts.productCode).trim();
        const productName = productParts.productName || identity.product;
        if (!productName) continue;

        const delivery = matchDeliveryCustomer(customerName);
        const locationName =
          resolveLocationFromCustomer(customerName) || delivery?.locationHint || "미확인";
        const converted = convertEa(qty, productCode, productName);
        const vehicleHint =
          vehicleHintFromDelivery(delivery?.vehicleHint) ??
          logisticsVehicleHint(delivery?.vehicleHint === "FLEX" ? "" : "");

        rows.push({
          sheetName: sheet.name,
          rowNumber: rowIndex + 1,
          deliveryDate: isoDate,
          customerName: delivery?.name ?? customerName,
          locationName,
          productName: productName || "품명 미확인",
          productCode,
          quantityEa: qty,
          boxCount: converted.boxCount,
          palletCount: converted.palletCount,
          vehicleHint,
          warning: converted.warning,
        });
      }
    });

    sheetReports.push({
      sheetName: sheet.name,
      supplyRows: rows.length - before,
      skipped: false,
      note:
        singleDate && !dateMaps.some((map) => map.cols.has(singleDate))
          ? "해당 일자 열 없음"
          : undefined,
    });
  }

  rows.sort(
    (a, b) =>
      a.deliveryDate.localeCompare(b.deliveryDate) ||
      a.sheetName.localeCompare(b.sheetName, "ko") ||
      a.rowNumber - b.rowNumber,
  );

  return { date: singleDate, range, rows, sheetReports };
}
