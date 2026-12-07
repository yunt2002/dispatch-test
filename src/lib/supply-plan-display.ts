import type ExcelJS from "exceljs";
import { cellText } from "@/lib/delivery-excel";
import { isIsoDate } from "@/lib/excel-day-register";
import { formatSheetDate, formatSheetDateYear } from "@/lib/format";

const SKIP_SHEET = /예상\s*재고|재고\s*\(/i;

/** 넓은 병합 + 「공급계획/공급수량」 문구면 시트·블록 제목으로 본다 (중간 행 포함). */
export function isSupplyPlanSectionTitle(text: string, colSpan?: number): boolean {
  if ((colSpan ?? 1) < 8) return false;
  const compact = text.replace(/\s+/g, "");
  if (!compact) return false;
  return /공급계획|공급수량/.test(compact);
}

export type SupplyPlanSectionHint = { kind: "customer" | "product"; name: string };

/**
 * 블록 제목 해석.
 * - 「○○ 공급계획」→ 거래처
 * - 「○○ 공급수량」→ 품목 계열(거래처 아님)
 */
export function sectionHintFromTitle(text: string): SupplyPlanSectionHint | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (/공급\s*계획\s*$/i.test(normalized)) {
    const name = normalized.replace(/\s*공급\s*계획\s*$/i, "").trim();
    return name ? { kind: "customer", name } : null;
  }
  if (/공급\s*수량\s*$/i.test(normalized)) {
    const name = normalized.replace(/\s*공급\s*수량\s*$/i, "").trim();
    return name ? { kind: "product", name } : null;
  }
  return null;
}

/** 위쪽 가장 가까운 블록 제목 힌트. */
export function nearestSectionHint(
  rows: SupplyPlanDisplayCell[][],
  rowIndex: number,
): SupplyPlanSectionHint | null {
  for (let r = rowIndex; r >= 0; r--) {
    const row = rows[r]!;
    for (const cell of row) {
      if (cell.mergeSlave) continue;
      const text = cell.text.replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (cell.role !== "title" && !isSupplyPlanSectionTitle(text, cell.colSpan)) continue;
      const hint = sectionHintFromTitle(text);
      if (hint) return hint;
    }
  }
  return null;
}

const IDENTITY_NOISE =
  /^(소요량|공급|업체재고|날짜|계획|재고|과부족|업체명|품명|품번|네오\s*마그네틱)$/;

/** LG형 업체명/품명/품번. 공급 행은 세로 병합으로 비어 위 행을 본다. */
export function lgIdentityNear(
  rows: SupplyPlanDisplayCell[][],
  rowIndex: number,
): { customer: string; product: string; code: string } | null {
  for (let r = rowIndex; r >= Math.max(0, rowIndex - 3); r--) {
    const row = rows[r]!;
    const customer = row[1]?.text.trim() ?? "";
    const productRaw = row[2]?.text.trim() ?? "";
    const code = row[3]?.text.trim() ?? "";
    if (
      IDENTITY_NOISE.test(customer.replace(/\s+/g, "")) ||
      IDENTITY_NOISE.test(productRaw.replace(/\s+/g, ""))
    ) {
      continue;
    }
    if (!customer || !productRaw) continue;
    return { customer, product: productRaw.replace(/\s+/g, " "), code };
  }
  return null;
}

function blockLabelNearRows(rows: SupplyPlanDisplayCell[][], rowIndex: number): string {
  for (let r = rowIndex; r >= Math.max(0, rowIndex - 8); r--) {
    const row = rows[r]!;
    for (const cell of row.slice(0, 4)) {
      const text = cell.text.trim();
      if (!text) continue;
      if (IDENTITY_NOISE.test(text.replace(/\s+/g, ""))) continue;
      if (/공급계획|공급수량/.test(text.replace(/\s+/g, ""))) continue;
      return text.replace(/\s+/g, " ");
    }
  }
  return "";
}

const PERSON_NAME = /^[가-힣]{2,4}$/;
const OWNER_PRODUCT_METRIC = /^(날짜|소요량|공급|업체재고)$/;

/**
 * BMC형: A열 담당자 · B열 품목 · C열 지표(날짜/공급…).
 * 담당자 이름이 품목으로 올라가는 것을 막는다.
 */
export function ownerProductNear(
  rows: SupplyPlanDisplayCell[][],
  rowIndex: number,
): { owner: string; product: string } | null {
  for (let r = rowIndex; r >= Math.max(0, rowIndex - 3); r--) {
    const row = rows[r]!;
    const owner = row[0]?.text.trim() ?? "";
    const product = (row[1]?.text || "").replace(/\s+/g, " ").trim();
    const metric = (row[2]?.text || "").replace(/\s+/g, "");
    if (!OWNER_PRODUCT_METRIC.test(metric)) continue;
    if (!product || IDENTITY_NOISE.test(product.replace(/\s+/g, ""))) continue;
    if (PERSON_NAME.test(product)) continue;
    // 담당자(한글 이름) 또는 비어 있는 A열일 때만 BMC형으로 본다.
    if (owner && !PERSON_NAME.test(owner)) continue;
    return { owner, product };
  }
  return null;
}

/** 업무형·지문·파서가 공유하는 공급 행 거래처/품목 키. */
export function resolveSupplyRowIdentity(
  rows: SupplyPlanDisplayCell[][],
  rowIndex: number,
): { customer: string; product: string; code: string } {
  const owned = ownerProductNear(rows, rowIndex);
  const lg = owned ? null : lgIdentityNear(rows, rowIndex);
  const label = blockLabelNearRows(rows, rowIndex);
  const section = nearestSectionHint(rows, rowIndex);

  let customer = lg?.customer || "";
  let product = owned?.product || lg?.product || "";
  const code = lg?.code || "";

  if (!customer && section?.kind === "customer") customer = section.name;
  if (!product && section?.kind === "product") product = section.name;
  if (!product) {
    // 담당자 이름(2~4글자 한글)은 품목 후보에서 제외
    product = label && !PERSON_NAME.test(label) ? label : `row:${rowIndex}`;
  }
  if (!customer && section?.kind === "product" && label && label !== product && !PERSON_NAME.test(label)) {
    customer = label;
  }
  if (customer && product.startsWith(customer)) {
    const stripped = product.slice(customer.length).trim();
    if (stripped) product = stripped;
  }
  return { customer, product, code };
}

/** 공급계획 헤더로 쓸 수 있는 연도. 수량(4만 등)→2009 날짜 오인을 막는다. */
export function isPlausibleSupplyPlanDate(iso: string): boolean {
  const year = Number(iso.slice(0, 4));
  return Number.isFinite(year) && year >= 2020 && year <= 2035;
}

export type SupplyPlanDisplayCell = {
  text: string;
  /** 날짜 헤더 / 공급 수량 / 지표 라벨 / 블록·시트 제목 */
  role?: "date" | "supply" | "metric" | "title";
  /** 날짜 헤더 셀의 ISO (YYYY-MM-DD) */
  isoDate?: string;
  /** 공급 수량 셀 — 화면에서 수정 가능 */
  editable?: boolean;
  /** 엑셀 병합 마스터 */
  rowSpan?: number;
  colSpan?: number;
  /** 병합 슬레이브 — DOM에서 생략, 행렬 인덱스는 유지 */
  mergeSlave?: boolean;
};

export type SupplyPlanDisplaySheet = {
  name: string;
  skipped: boolean;
  note?: string;
  /** 행 × 열. 스킵 시트는 빈 배열 */
  rows: SupplyPlanDisplayCell[][];
  /** 엑셀 열 너비(문자 단위). 1-based 인덱스에 맞춤 length = 열 수 */
  colWidths?: number[];
  /** 왼쪽에서 고정할 열 수(날짜 열 직전까지) */
  stickyCols?: number;
};

export type SupplyPlanDisplaySnapshot = {
  fileName: string;
  savedAt: string;
  dateFrom: string | null;
  dateTo: string | null;
  sheets: SupplyPlanDisplaySheet[];
};

export function supplyPlanMeta(snapshot: SupplyPlanDisplaySnapshot | null): string {
  if (!snapshot) return "엑셀을 등록하면 시트 그대로 표시됩니다.";
  const activeSheets = snapshot.sheets.filter((sheet) => !sheet.skipped);
  const skipped = snapshot.sheets.filter((sheet) => sheet.skipped);
  if (!activeSheets.length) return "불러온 공급 계획 시트가 없습니다.";
  const rangeLabel =
    snapshot.dateFrom && snapshot.dateTo
      ? snapshot.dateFrom === snapshot.dateTo
        ? formatSheetDateYear(snapshot.dateFrom)
        : `${formatSheetDateYear(snapshot.dateFrom)} ~ ${formatSheetDateYear(snapshot.dateTo)}`
      : "기간 미확인";
  return `${snapshot.fileName || "공급 계획"} · ${rangeLabel} · 시트 ${activeSheets.length}${
    skipped.length ? ` · 숨김 ${skipped.length}` : ""
  }`;
}

function asDateIso(
  value: ExcelJS.CellValue,
  options?: { allowSerialNumber?: boolean },
): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    const iso = `${y}-${m}-${d}`;
    return isPlausibleSupplyPlanDate(iso) ? iso : null;
  }
  // 숫자만으로는 EA 수량과 구분 불가 → 「날짜」 행에서만 시리얼 허용
  if (options?.allowSerialNumber && typeof value === "number" && Number.isFinite(value)) {
    const serial = Math.round(value);
    if (serial < 43_800 || serial > 50_000) return null;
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

function formatDisplayValue(value: ExcelJS.CellValue, options?: { dateWithWeekday?: boolean }): string {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const iso = asDateIso(value);
    if (iso) {
      return options?.dateWithWeekday ? formatSheetDate(iso) : shortDateLabel(iso);
    }
  }
  // 숫자는 수량으로만 표시. 시리얼→날짜 변환 금지(4만 EA가 2009년으로 바뀌던 원인).
  if (typeof value === "number" && Number.isFinite(value)) {
    if (Number.isInteger(value)) return value.toLocaleString("en-US");
    return String(Math.round(value * 1000) / 1000);
  }
  if (typeof value === "object" && value && "result" in value) {
    return formatDisplayValue((value as { result?: ExcelJS.CellValue }).result ?? null, options);
  }
  if (typeof value === "object" && value && "richText" in value) {
    return (value as ExcelJS.CellRichTextValue).richText
      .map((part) => part.text)
      .join("")
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
  }
  if (typeof value === "object" && value && "text" in value) {
    return String((value as { text?: string }).text ?? "").replace(/\r\n/g, "\n").trim();
  }
  return cellText(value).trim();
}

function colLettersToNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    if (ch < "A" || ch > "Z") continue;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n;
}

function parseA1(cellRef: string): { row: number; col: number } | null {
  const match = cellRef.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (!match) return null;
  return { col: colLettersToNumber(match[1]), row: Number(match[2]) };
}

/** 엑셀 병합 범위를 마스터/슬레이브 맵으로 만든다. */
function buildMergeLayout(
  sheet: ExcelJS.Worksheet,
  usedRow: number,
  usedCol: number,
): {
  masters: Map<string, { rowSpan: number; colSpan: number }>;
  slaves: Set<string>;
} {
  const masters = new Map<string, { rowSpan: number; colSpan: number }>();
  const slaves = new Set<string>();
  for (const range of sheet.model.merges || []) {
    const [startRef, endRef] = String(range).split(":");
    const start = parseA1(startRef || "");
    const end = parseA1(endRef || startRef || "");
    if (!start || !end) continue;
    if (start.row > usedRow || start.col > usedCol) continue;
    const rowSpan = Math.max(1, end.row - start.row + 1);
    const colSpan = Math.max(1, end.col - start.col + 1);
    if (rowSpan === 1 && colSpan === 1) continue;
    masters.set(`${start.row}:${start.col}`, { rowSpan, colSpan });
    for (let r = start.row; r <= end.row; r++) {
      for (let c = start.col; c <= end.col; c++) {
        if (r === start.row && c === start.col) continue;
        if (r > usedRow || c > usedCol) continue;
        slaves.add(`${r}:${c}`);
      }
    }
  }
  return { masters, slaves };
}

function isMergeSlave(cell: ExcelJS.Cell, row: number, col: number): boolean {
  if (!cell.isMerged) return false;
  const master = cell.master;
  if (!master) return false;
  return Number(master.row) !== row || Number(master.col) !== col;
}

function metricInRow(row: ExcelJS.Row, maxCol: number): string {
  for (let c = 1; c <= Math.min(8, maxCol); c++) {
    const text = cellText(row.getCell(c).value).replace(/\s+/g, "");
    if (/^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text)) return text;
  }
  return "";
}

function shortDateLabel(iso: string): string {
  return formatSheetDate(iso);
}

/** 스냅샷 안 날짜 셀에서 기간을 다시 집계한다. */
export function refreshSupplyPlanDates(snapshot: SupplyPlanDisplaySnapshot): SupplyPlanDisplaySnapshot {
  const dates: string[] = [];
  for (const sheet of snapshot.sheets) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (cell.isoDate) dates.push(cell.isoDate);
      }
    }
  }
  const unique = [...new Set(dates)].sort();
  return {
    ...snapshot,
    dateFrom: unique[0] ?? null,
    dateTo: unique[unique.length - 1] ?? null,
  };
}

export function listSupplyPlanDates(snapshot: SupplyPlanDisplaySnapshot | null): string[] {
  if (!snapshot) return [];
  const hydrated = hydrateSupplyPlanIsoDates(snapshot);
  const dates: string[] = [];
  for (const sheet of hydrated.sheets) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (cell.isoDate) dates.push(cell.isoDate);
      }
    }
  }
  return [...new Set(dates)].sort();
}

/** 「공급」 칸에 양수 수량이 있는 날짜만 (저장 진행 루프용, exceljs 불필요) */
export function listSupplyPlanDatesWithQty(snapshot: SupplyPlanDisplaySnapshot | null): string[] {
  if (!snapshot) return [];
  const hydrated = hydrateSupplyPlanIsoDates(snapshot);
  const dates = new Set<string>();

  for (const sheet of hydrated.sheets) {
    if (sheet.skipped || !sheet.rows.length) continue;
    const dateMaps: { row: number; cols: Map<string, number> }[] = [];
    sheet.rows.forEach((row, rowIndex) => {
      const cols = new Map<string, number>();
      row.forEach((cell, colIndex) => {
        if (cell.isoDate && isPlausibleSupplyPlanDate(cell.isoDate)) cols.set(cell.isoDate, colIndex);
      });
      if (cols.size >= 1 && row.some((cell) => cell.role === "date" || cell.isoDate)) {
        dateMaps.push({ row: rowIndex, cols });
      }
    });
    if (!dateMaps.length) continue;

    sheet.rows.forEach((row, rowIndex) => {
      const metric = row
        .slice(0, 8)
        .map((cell) => cell.text.replace(/\s+/g, ""))
        .find((text) => /^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text));
      if (metric !== "공급") return;
      const dateMap =
        [...dateMaps].reverse().find((map) => map.row < rowIndex) ?? dateMaps[dateMaps.length - 1];
      for (const [isoDate, col] of dateMap.cols) {
        const cleaned = (row[col]?.text ?? "").replace(/,/g, "").trim();
        const qty = cleaned ? Number(cleaned) : NaN;
        if (Number.isFinite(qty) && qty > 0) dates.add(isoDate);
      }
    });
  }

  return [...dates].sort();
}

/**
 * 날짜별 공급 수량 지문. 값이 같으면 납품예상 재반영을 건너뛸 수 있다.
 * 키는 ISO 날짜, 값은 정렬된 `시트|품명|수량` 목록 해시 문자열.
 */
export function supplyPlanDateFingerprints(
  snapshot: SupplyPlanDisplaySnapshot | null,
): Record<string, string> {
  if (!snapshot) return {};
  const hydrated = hydrateSupplyPlanIsoDates(snapshot);
  const linesByDate = new Map<string, string[]>();

  for (const sheet of hydrated.sheets) {
    if (sheet.skipped || !sheet.rows.length) continue;
    const dateMaps: { row: number; cols: Map<string, number> }[] = [];
    sheet.rows.forEach((row, rowIndex) => {
      const cols = new Map<string, number>();
      row.forEach((cell, colIndex) => {
        if (cell.isoDate && isPlausibleSupplyPlanDate(cell.isoDate)) cols.set(cell.isoDate, colIndex);
      });
      if (cols.size >= 1 && row.some((cell) => cell.role === "date" || cell.isoDate)) {
        dateMaps.push({ row: rowIndex, cols });
      }
    });
    if (!dateMaps.length) continue;

    sheet.rows.forEach((row, rowIndex) => {
      const metric = row
        .slice(0, 8)
        .map((cell) => cell.text.replace(/\s+/g, ""))
        .find((text) => /^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text));
      if (metric !== "공급") return;
      const dateMap =
        [...dateMaps].reverse().find((map) => map.row < rowIndex) ?? dateMaps[dateMaps.length - 1];
      const { customer, product, code } = resolveSupplyRowIdentity(sheet.rows, rowIndex);
      const productKey = `${customer}|${product}|${code}`;
      for (const [isoDate, col] of dateMap.cols) {
        const cleaned = (row[col]?.text ?? "").replace(/,/g, "").trim();
        const qty = cleaned ? Number(cleaned) : NaN;
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const line = `${sheet.name}|${productKey}|${qty}`;
        const list = linesByDate.get(isoDate) ?? [];
        list.push(line);
        linesByDate.set(isoDate, list);
      }
    });
  }

  const out: Record<string, string> = {};
  for (const [date, lines] of linesByDate) {
    out[date] = lines.sort().join("\n");
  }
  return out;
}

/** 기준 스냅샷 대비 다시 반영할 날짜 / 공급이 사라져 비울 날짜 */
export function diffSupplyPlanApplyDates(
  baseline: Record<string, string>,
  next: Record<string, string>,
): { toApply: string[]; toClear: string[] } {
  const toApply: string[] = [];
  const toClear: string[] = [];
  for (const date of new Set([...Object.keys(baseline), ...Object.keys(next)])) {
    const before = baseline[date];
    const after = next[date];
    if (after && after !== before) toApply.push(date);
    else if (before && !after) toClear.push(date);
  }
  return { toApply: toApply.sort(), toClear: toClear.sort() };
}

export function supplyPlanFingerprintsEqual(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key, index) => key === keysB[index] && a[key] === b[key]);
}

function yearFromFilename(fileName: string): number | null {
  const file = fileName.match(/(?:^|[_\s-])(\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if (!file) return null;
  const yy = Number(file[1]);
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function yearHintFromSnapshot(snapshot: SupplyPlanDisplaySnapshot): number {
  // 오염된 dateFrom(2009 등)은 쓰지 않는다. 파일명 → 유효 기간 → 올해 순.
  const fromFile = yearFromFilename(snapshot.fileName || "");
  if (fromFile && fromFile >= 2020 && fromFile <= 2035) return fromFile;
  for (const candidate of [snapshot.dateFrom, snapshot.dateTo]) {
    const y = candidate?.slice(0, 4);
    if (y && /^\d{4}$/.test(y) && isPlausibleSupplyPlanDate(`${y}-01-01`)) return Number(y);
  }
  return new Date().getFullYear();
}

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"] as const;

function weekdayKoFromIso(iso: string): string | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return WEEKDAY_KO[new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getDay()] ?? null;
}

function mmDdToIso(text: string, year: number): string | null {
  // `12/3`, `12/3(수)` 모두 허용. 요일이 있으면 연도±1로 맞춰 연말→연초 래핑을 복구한다.
  const m = text.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\(([^)]*)\))?$/);
  if (!m) return null;
  const month = m[1]!.padStart(2, "0");
  const day = m[2]!.padStart(2, "0");
  const markedWeekday = m[3]?.trim() || "";
  const years = markedWeekday
    ? [year, year + 1, year - 1]
    : [year];
  for (const candidateYear of years) {
    const iso = `${candidateYear}-${month}-${day}`;
    if (!isPlausibleSupplyPlanDate(iso)) continue;
    if (markedWeekday) {
      const actual = weekdayKoFromIso(iso);
      if (actual !== markedWeekday) continue;
    }
    return iso;
  }
  // 요일이 안 맞거나 없으면 힌트 연도 그대로(기존 동작)
  const fallback = `${year}-${month}-${day}`;
  return isPlausibleSupplyPlanDate(fallback) ? fallback : null;
}

function rowLooksLikeDateHeader(row: SupplyPlanDisplayCell[]): boolean {
  return row.some((cell) => {
    if (cell.role === "date" || cell.isoDate) return true;
    const compact = cell.text.replace(/\s+/g, "");
    return compact === "날짜" || cell.role === "metric" && compact === "날짜";
  });
}

/** 예전 스냅샷(isoDate 없음·잘못된 2009 등)을 정리하고 MM/DD를 복원한다. */
export function hydrateSupplyPlanIsoDates(snapshot: SupplyPlanDisplaySnapshot): SupplyPlanDisplaySnapshot {
  const year = yearHintFromSnapshot(snapshot);
  let changed = false;
  const sheets = snapshot.sheets.map((sheet) => {
    const rows = sheet.rows.map((row) => {
      const allowPromote = rowLooksLikeDateHeader(row);
      return row.map((cell) => {
        if (cell.isoDate && isPlausibleSupplyPlanDate(cell.isoDate)) {
          // 요일이 파일명 연도와 어긋나면(연말 달력의 1월) 연도를 보정한다.
          const corrected =
            /^\d{1,2}\/\d{1,2}\([^)]+\)$/.test(cell.text.trim())
              ? mmDdToIso(cell.text, year) ?? cell.isoDate
              : cell.isoDate;
          const nextText = formatSheetDate(corrected);
          if (cell.role === "date" && cell.isoDate === corrected && cell.text === nextText) {
            return cell;
          }
          changed = true;
          return {
            ...cell,
            role: "date" as const,
            isoDate: corrected,
            text: nextText,
            editable: true,
          };
        }
        if (cell.isoDate && !isPlausibleSupplyPlanDate(cell.isoDate)) {
          // 수량 오인 날짜 → MM/DD면 파일명 연도로 복구, 아니면 일반 칸
          changed = true;
          const recovered = mmDdToIso(cell.text, year);
          if (recovered) {
            return {
              text: formatSheetDate(recovered),
              role: "date" as const,
              isoDate: recovered,
              editable: true,
            };
          }
          return { text: cell.text, editable: cell.editable };
        }
        // 날짜 헤더가 아닌 행의 `1/8(금)` 같은 표기는 승격하지 않는다.
        // (엑셀 Date가 헤더 밖으로 새어 나온 뒤 파일명 연도로 다시 읽히며 1월이 앞에 붙던 원인)
        if (!allowPromote && cell.role !== "date") return cell;
        if (
          cell.role !== "date" &&
          !/^\d{1,2}\/\d{1,2}(?:\([^)]*\))?$/.test(cell.text.trim())
        ) {
          return cell;
        }
        const iso = mmDdToIso(cell.text, year);
        if (!iso) return cell;
        const nextText = formatSheetDate(iso);
        if (cell.role === "date" && cell.isoDate === iso && cell.text === nextText) return cell;
        changed = true;
        return {
          ...cell,
          role: "date" as const,
          isoDate: iso,
          text: nextText,
          editable: true,
        };
      });
    });
    // 공급 행의 날짜 열을 editable로 복원
    const dateCols = new Set<number>();
    rows.forEach((row) => {
      row.forEach((cell, col) => {
        if (cell.isoDate || cell.role === "date") dateCols.add(col);
      });
    });
    const fixed = rows.map((row) => {
      const isSupply =
        row.some((cell) => cell.role === "metric" && cell.text.replace(/\s+/g, "") === "공급") ||
        row.slice(0, 8).some((cell) => cell.text.replace(/\s+/g, "") === "공급");
      if (!isSupply) return row;
      return row.map((cell, col) => {
        if (!dateCols.has(col)) return cell;
        if (cell.role === "date" || cell.isoDate) return cell;
        if (cell.editable && cell.role === "supply") return cell;
        changed = true;
        return { ...cell, role: "supply" as const, editable: true };
      });
    });
    return { ...sheet, rows: fixed };
  });
  if (!changed) return snapshot;
  return refreshSupplyPlanDates({ ...snapshot, sheets });
}

/** 화면에서 칸 값을 고칠 때 역할·날짜 ISO를 최대한 유지한다. */
export function patchSupplyPlanCell(
  cell: SupplyPlanDisplayCell,
  text: string,
  yearHint?: number,
): SupplyPlanDisplayCell {
  const year = yearHint && yearHint >= 2020 && yearHint <= 2035 ? yearHint : new Date().getFullYear();
  const trimmed = text;
  const asIso =
    (/^\d{4}-\d{2}-\d{2}$/.test(trimmed.trim()) && isPlausibleSupplyPlanDate(trimmed.trim())
      ? trimmed.trim()
      : null) || mmDdToIso(trimmed, year);

  if (cell.role === "date" || cell.isoDate) {
    if (asIso) {
      return {
        ...cell,
        text: formatSheetDate(asIso),
        role: "date",
        isoDate: asIso,
        editable: true,
      };
    }
    // 날짜 형식이 깨지면 iso를 비워 잘못된 납품일로 저장되지 않게 한다.
    return {
      text: trimmed,
      role: "date",
      editable: true,
      ...(cell.rowSpan && cell.rowSpan > 1 ? { rowSpan: cell.rowSpan } : {}),
      ...(cell.colSpan && cell.colSpan > 1 ? { colSpan: cell.colSpan } : {}),
    };
  }

  if (cell.role === "supply") {
    return { ...cell, text: trimmed, role: "supply", editable: true };
  }

  if (cell.role === "metric") {
    return { ...cell, text: trimmed, role: "metric", editable: true };
  }

  return { ...cell, text: trimmed, editable: true };
}

function isSupplyMetricRow(row: SupplyPlanDisplayCell[]): boolean {
  return (
    row.some((cell) => cell.role === "metric" && cell.text.replace(/\s+/g, "") === "공급") ||
    row.slice(0, 8).some((cell) => cell.text.replace(/\s+/g, "") === "공급")
  );
}

/** 날짜 헤더 기준으로 새 날짜가 들어갈 열 인덱스(날짜 순). */
function dateColumnInsertIndex(headerRow: SupplyPlanDisplayCell[], isoDate: string): number {
  const dateCols = headerRow
    .map((cell, col) => (cell.isoDate ? { col, iso: cell.isoDate } : null))
    .filter((item): item is { col: number; iso: string } => Boolean(item));
  const after = dateCols.find((item) => item.iso > isoDate);
  if (after) return after.col;
  if (dateCols.length) return dateCols[dateCols.length - 1]!.col + 1;
  return headerRow.length;
}

function dateHeaderBounds(headerRow: SupplyPlanDisplayCell[]): {
  firstCol: number;
  lastCol: number;
  count: number;
} | null {
  const cols = headerRow
    .map((cell, col) => (cell.isoDate ? col : -1))
    .filter((col) => col >= 0);
  if (!cols.length) return null;
  return { firstCol: cols[0]!, lastCol: cols[cols.length - 1]!, count: cols.length };
}

type DateHeaderBlock = {
  headerIndex: number;
  rowStart: number;
  rowEnd: number;
  bounds: { firstCol: number; lastCol: number; count: number };
  firstDate: string;
  lastDate: string;
};

/** 시트 안 날짜 헤더마다 한 블록(다음 헤더 직전까지)으로 나눈다. */
function dateHeaderBlocks(rows: SupplyPlanDisplayCell[][]): DateHeaderBlock[] {
  const headerIndexes = rows
    .map((row, index) => (row.some((cell) => cell.role === "date" || cell.isoDate) ? index : -1))
    .filter((index) => index >= 0);
  return headerIndexes.flatMap((headerIndex, position) => {
    const header = rows[headerIndex]!;
    const bounds = dateHeaderBounds(header);
    if (!bounds) return [];
    const dates = header
      .map((cell) => cell.isoDate)
      .filter((value): value is string => Boolean(value))
      .sort();
    if (!dates.length) return [];
    return [
      {
        headerIndex,
        rowStart: headerIndex,
        rowEnd: position + 1 < headerIndexes.length ? headerIndexes[position + 1]! : rows.length,
        bounds,
        firstDate: dates[0]!,
        lastDate: dates[dates.length - 1]!,
      },
    ];
  });
}

function insertDateColumnIntoRow(
  row: SupplyPlanDisplayCell[],
  insertCol: number,
  makeCell: (insideMerge: boolean) => SupplyPlanDisplayCell,
): SupplyPlanDisplayCell[] {
  const next = [...row];
  while (next.length < insertCol) next.push({ text: "", editable: true });

  let insideMerge = false;
  for (let c = 0; c < insertCol; c++) {
    const cell = next[c];
    if (!cell || cell.mergeSlave) continue;
    const span = cell.colSpan ?? 1;
    if (c + span > insertCol) {
      next[c] = { ...cell, colSpan: span + 1 };
      insideMerge = true;
    }
  }

  next.splice(insertCol, 0, makeCell(insideMerge));
  return next;
}

/**
 * 날짜 헤더에 열을 날짜 순으로 끼워 넣는다. 이미 있으면 그대로.
 * sheetName을 주면 그 시트만 바꾼다(업무형 화면 범위와 맞춤).
 * 중간 블록 달력은 각 헤더 기준으로 따로 끼워 열이 어긋나지 않게 한다.
 */
export function addSupplyPlanDateColumn(
  snapshot: SupplyPlanDisplaySnapshot,
  isoDate: string,
  sheetName?: string,
): SupplyPlanDisplaySnapshot {
  if (!isIsoDate(isoDate)) throw new Error("날짜 형식을 확인하세요. (YYYY-MM-DD)");
  const label = shortDateLabel(isoDate);
  const sheets = snapshot.sheets.map((sheet) => {
    if (sheetName && sheet.name !== sheetName) return sheet;
    if (sheet.skipped || !sheet.rows.length) return sheet;
    if (sheet.rows.some((row) => row.some((cell) => cell.isoDate === isoDate))) return sheet;

    const allBlocks = dateHeaderBlocks(sheet.rows);
    if (!allBlocks.length) return sheet;

    // 같은 달력 구간에 들어가는 블록만 고른다. 없으면 가장 긴 헤더만 확장.
    let targets = allBlocks.filter(
      (block) => isoDate >= block.firstDate && isoDate <= block.lastDate,
    );
    if (!targets.length) {
      const fallback = [...allBlocks].sort(
        (a, b) => b.bounds.count - a.bounds.count || a.headerIndex - b.headerIndex,
      )[0];
      if (!fallback) return sheet;
      targets = [fallback];
    }

    const planned = targets.map((block) => ({
      ...block,
      insertCol: dateColumnInsertIndex(sheet.rows[block.headerIndex]!, isoDate),
    }));

    const rows = sheet.rows.map((row) => [...row]);
    // 아래쪽 블록부터 끼워 위쪽 splice가 아래 rowIndex를 밀지 않게 한다.
    for (const block of [...planned].sort((a, b) => b.rowStart - a.rowStart)) {
      const { insertCol, headerIndex, rowStart, rowEnd } = block;
      for (let rowIndex = rowStart; rowIndex < rowEnd; rowIndex++) {
        const row = rows[rowIndex]!;
        const isDateHeader = rowIndex === headerIndex;
        rows[rowIndex] = insertDateColumnIntoRow(row, insertCol, (insideMerge) => {
          if (insideMerge && !isDateHeader) return { text: "", mergeSlave: true };
          if (isDateHeader) return { text: label, role: "date", isoDate, editable: true };
          if (isSupplyMetricRow(row)) return { text: "", role: "supply", editable: true };
          return { text: "", editable: true };
        });
      }
    }

    const colWidths = sheet.colWidths ? [...sheet.colWidths] : undefined;
    if (colWidths) {
      // 동일 열 구조면 insertCol이 같고, 다르면 가장 넓은 쪽 기준으로 한 칸만 확보.
      const widthAt = Math.max(...planned.map((block) => block.insertCol));
      while (colWidths.length < widthAt) colWidths.push(8.7);
      colWidths.splice(widthAt, 0, 8.7);
    }
    return { ...sheet, rows, colWidths };
  });

  return refreshSupplyPlanDates({
    ...snapshot,
    sheets,
    savedAt: new Date().toISOString(),
  });
}

/** 해당 날짜 열을 제거한다. sheetName을 주면 그 시트만. */
export function removeSupplyPlanDateColumn(
  snapshot: SupplyPlanDisplaySnapshot,
  isoDate: string,
  sheetName?: string,
): SupplyPlanDisplaySnapshot {
  if (!isIsoDate(isoDate)) throw new Error("날짜 형식을 확인하세요. (YYYY-MM-DD)");

  let found = false;
  const sheets = snapshot.sheets.map((sheet) => {
    if (sheetName && sheet.name !== sheetName) return sheet;
    if (sheet.skipped || !sheet.rows.length) return sheet;

    let removeCol = -1;
    for (const row of sheet.rows) {
      const index = row.findIndex((cell) => cell.isoDate === isoDate);
      if (index >= 0) {
        removeCol = index;
        break;
      }
    }
    if (removeCol < 0) return sheet;
    found = true;

    const rows = sheet.rows.map((row) => {
      if (removeCol >= row.length) return row;
      const next = [...row];

      for (let c = 0; c < removeCol; c++) {
        const cell = next[c];
        if (!cell || cell.mergeSlave) continue;
        const span = cell.colSpan ?? 1;
        if (c + span > removeCol) {
          const nextSpan = span - 1;
          if (nextSpan > 1) next[c] = { ...cell, colSpan: nextSpan };
          else {
            const rest = { ...cell };
            delete rest.colSpan;
            next[c] = rest;
          }
        }
      }

      const removed = next[removeCol]!;
      const removedSpan = removed.colSpan ?? 1;
      if (!removed.mergeSlave && removedSpan > 1 && removeCol + 1 < next.length) {
        const remain = removedSpan - 1;
        next[removeCol + 1] = {
          text: removed.text,
          role: removed.role,
          editable: removed.editable,
          ...(remain > 1 ? { colSpan: remain } : {}),
        };
      }

      next.splice(removeCol, 1);
      return next;
    });

    const colWidths = sheet.colWidths ? [...sheet.colWidths] : undefined;
    if (colWidths && removeCol < colWidths.length) colWidths.splice(removeCol, 1);
    return { ...sheet, rows, colWidths };
  });

  if (!found) throw new Error("그 날짜 열이 없습니다. 표의 날짜를 확인하세요.");

  return refreshSupplyPlanDates({
    ...snapshot,
    sheets,
    savedAt: new Date().toISOString(),
  });
}

/** 워크북을 화면용 시트 표로 추출한다. 예상재고 시트는 스킵 표시만. */
export function extractSupplyPlanDisplay(
  workbook: ExcelJS.Workbook,
  fileName = "",
): SupplyPlanDisplaySnapshot {
  const sheets: SupplyPlanDisplaySheet[] = [];
  const allDates: string[] = [];

  for (const sheet of workbook.worksheets) {
    const name = sheet.name?.trim() || "Sheet";
    if (SKIP_SHEET.test(name)) {
      sheets.push({ name, skipped: true, note: "재고 요약 시트", rows: [] });
      continue;
    }

    // parseDailySupplyPlan과 맞춤 — 화면 저장 후 재파싱 시 행이 잘리지 않게
    const maxRow = Math.min(sheet.rowCount || 0, 400);
    const maxCol = Math.min(sheet.columnCount || 0, 120);
    if (maxRow < 1 || maxCol < 1) {
      sheets.push({ name, skipped: true, note: "빈 시트", rows: [] });
      continue;
    }

    let usedRow = 1;
    let usedCol = 1;
    for (let r = 1; r <= maxRow; r++) {
      const row = sheet.getRow(r);
      for (let c = 1; c <= maxCol; c++) {
        const cell = row.getCell(c);
        if (isMergeSlave(cell, r, c)) continue;
        if (formatDisplayValue(cell.value)) {
          usedRow = Math.max(usedRow, r);
          usedCol = Math.max(usedCol, c);
        }
      }
    }

    const dateCols = new Set<number>();
    const dateHeaderRows = new Set<number>();
    const isoByColRow = new Map<string, string>();
    for (let r = 1; r <= usedRow; r++) {
      const row = sheet.getRow(r);
      let hasDateLabel = false;
      for (let c = 1; c <= usedCol; c++) {
        if (cellText(row.getCell(c).value).replace(/\s+/g, "") === "날짜") {
          hasDateLabel = true;
          break;
        }
      }
      let datesOnRow = 0;
      for (let c = 1; c <= usedCol; c++) {
        const iso = asDateIso(row.getCell(c).value, { allowSerialNumber: hasDateLabel });
        if (iso) {
          datesOnRow += 1;
          dateCols.add(c);
          allDates.push(iso);
          isoByColRow.set(`${r}:${c}`, iso);
        }
      }
      // 「날짜」 라벨이 있거나, Date/텍스트 날짜가 충분히 연속일 때만 헤더로 본다.
      if ((hasDateLabel && datesOnRow >= 1) || datesOnRow >= 5) dateHeaderRows.add(r);
    }

    const { masters, slaves } = buildMergeLayout(sheet, usedRow, usedCol);
    const colWidths: number[] = [];
    for (let c = 1; c <= usedCol; c++) {
      const width = sheet.getColumn(c).width;
      colWidths.push(typeof width === "number" && width > 0 ? width : 8.7);
    }
    const firstDateCol = dateCols.size ? Math.min(...dateCols) : usedCol + 1;
    const stickyCols = Math.max(0, Math.min(firstDateCol - 1, 8));

    const rows: SupplyPlanDisplayCell[][] = [];
    for (let r = 1; r <= usedRow; r++) {
      const excelRow = sheet.getRow(r);
      const metric = metricInRow(excelRow, usedCol);
      const line: SupplyPlanDisplayCell[] = [];
      for (let c = 1; c <= usedCol; c++) {
        const key = `${r}:${c}`;
        if (slaves.has(key) || isMergeSlave(excelRow.getCell(c), r, c)) {
          line.push({ text: "", mergeSlave: true });
          continue;
        }
        const cell = excelRow.getCell(c);
        const iso = isoByColRow.get(key);
        const rawText = formatDisplayValue(cell.value, { dateWithWeekday: false });
        const text = dateHeaderRows.has(r) && iso ? formatSheetDate(iso) : rawText;
        const merge = masters.get(key);
        const base: SupplyPlanDisplayCell = {
          text,
          editable: true,
          ...(merge && merge.rowSpan > 1 ? { rowSpan: merge.rowSpan } : {}),
          ...(merge && merge.colSpan > 1 ? { colSpan: merge.colSpan } : {}),
        };

        if (dateHeaderRows.has(r) && dateCols.has(c) && (text || iso)) {
          line.push({
            ...base,
            text: iso ? formatSheetDate(iso) : text,
            role: "date",
            isoDate: iso,
          });
          continue;
        }
        if (metric === "공급" && dateCols.has(c)) {
          line.push({ ...base, role: "supply", editable: true });
          continue;
        }
        if (metric && c <= 8 && text.replace(/\s+/g, "") === metric) {
          line.push({ ...base, role: "metric" });
          continue;
        }
        if (isSupplyPlanSectionTitle(text, merge?.colSpan)) {
          line.push({ ...base, role: "title" });
          continue;
        }
        line.push(base);
      }
      rows.push(line);
    }

    sheets.push({ name, skipped: false, rows, colWidths, stickyCols });
  }

  const uniqueDates = [...new Set(allDates)].sort();
  return {
    fileName,
    savedAt: new Date().toISOString(),
    dateFrom: uniqueDates[0] ?? null,
    dateTo: uniqueDates[uniqueDates.length - 1] ?? null,
    sheets,
  };
}
