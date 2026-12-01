import type ExcelJS from "exceljs";
import { cellText } from "@/lib/delivery-excel";
import { isIsoDate } from "@/lib/excel-day-register";
import { formatSheetDate } from "@/lib/format";

const SKIP_SHEET = /예상\s*재고|재고\s*\(/i;

export type SupplyPlanDisplayCell = {
  text: string;
  /** 날짜 헤더 / 공급 수량 / 지표 라벨 */
  role?: "date" | "supply" | "metric";
  /** 날짜 헤더 셀의 ISO (YYYY-MM-DD) */
  isoDate?: string;
  /** 공급 수량 셀 — 화면에서 수정 가능 */
  editable?: boolean;
};

export type SupplyPlanDisplaySheet = {
  name: string;
  skipped: boolean;
  note?: string;
  /** 행 × 열. 스킵 시트는 빈 배열 */
  rows: SupplyPlanDisplayCell[][];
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
        ? formatSheetDate(snapshot.dateFrom)
        : `${formatSheetDate(snapshot.dateFrom)} ~ ${formatSheetDate(snapshot.dateTo)}`
      : "기간 미확인";
  return `${snapshot.fileName || "공급 계획"} · ${rangeLabel} · 시트 ${activeSheets.length}${
    skipped.length ? ` · 숨김 ${skipped.length}` : ""
  }`;
}

function asDateIso(value: ExcelJS.CellValue): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const serial = Math.round(value);
    if (serial < 40_000 || serial > 60_000) return null;
    const utc = Date.UTC(1899, 11, 30) + serial * 86_400_000;
    const dt = new Date(utc);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const text = cellText(value).trim();
  const m = text.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return null;
}

function formatDisplayValue(value: ExcelJS.CellValue): string {
  if (value == null || value === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    const serial = Math.round(value);
    if (serial >= 40_000 && serial <= 60_000) {
      const iso = asDateIso(value);
      if (iso) {
        const [, mo, da] = iso.split("-");
        return `${Number(mo)}/${Number(da)}`;
      }
    }
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  }
  const iso = asDateIso(value);
  if (iso && value instanceof Date) {
    const [, mo, da] = iso.split("-");
    return `${Number(mo)}/${Number(da)}`;
  }
  if (typeof value === "object" && value && "result" in value) {
    return formatDisplayValue((value as { result?: ExcelJS.CellValue }).result ?? null);
  }
  if (typeof value === "object" && value && "richText" in value) {
    return cellText(value).trim();
  }
  if (typeof value === "object" && value && "text" in value) {
    return String((value as { text?: string }).text ?? "").trim();
  }
  return cellText(value).trim();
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
  const [, mo, da] = iso.split("-");
  return `${Number(mo)}/${Number(da)}`;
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

function yearHintFromSnapshot(snapshot: SupplyPlanDisplaySnapshot): number {
  const fromRange = snapshot.dateFrom?.slice(0, 4) || snapshot.dateTo?.slice(0, 4);
  if (fromRange && /^\d{4}$/.test(fromRange)) return Number(fromRange);
  const file = snapshot.fileName.match(/(?:^|[_\s-])(\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if (file) {
    const yy = Number(file[1]);
    return yy >= 70 ? 1900 + yy : 2000 + yy;
  }
  return new Date().getFullYear();
}

/** 예전 스냅샷(isoDate 없음)도 MM/DD 텍스트에서 날짜를 복원한다. */
export function hydrateSupplyPlanIsoDates(snapshot: SupplyPlanDisplaySnapshot): SupplyPlanDisplaySnapshot {
  const year = yearHintFromSnapshot(snapshot);
  let changed = false;
  const sheets = snapshot.sheets.map((sheet) => {
    const rows = sheet.rows.map((row) =>
      row.map((cell) => {
        if (cell.isoDate) return cell;
        if (cell.role !== "date" && !/^\d{1,2}\/\d{1,2}$/.test(cell.text.trim())) return cell;
        const m = cell.text.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
        if (!m) return cell;
        changed = true;
        const iso = `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
        return {
          ...cell,
          role: "date" as const,
          isoDate: iso,
          text: `${Number(m[1])}/${Number(m[2])}`,
        };
      }),
    );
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

/** 모든 활성 시트 날짜 헤더 행에 열을 추가한다. 이미 있으면 그대로. */
export function addSupplyPlanDateColumn(
  snapshot: SupplyPlanDisplaySnapshot,
  isoDate: string,
): SupplyPlanDisplaySnapshot {
  if (!isIsoDate(isoDate)) throw new Error("날짜 형식을 확인하세요. (YYYY-MM-DD)");
  const label = shortDateLabel(isoDate);
  const sheets = snapshot.sheets.map((sheet) => {
    if (sheet.skipped || !sheet.rows.length) return sheet;
    if (sheet.rows.some((row) => row.some((cell) => cell.isoDate === isoDate))) return sheet;

    const dateHeaderRows = sheet.rows
      .map((row, index) => (row.some((cell) => cell.role === "date" || cell.isoDate) ? index : -1))
      .filter((index) => index >= 0);
    if (!dateHeaderRows.length) return sheet;

    const rows = sheet.rows.map((row, rowIndex) => {
      const next = [...row];
      if (dateHeaderRows.includes(rowIndex)) {
        next.push({ text: label, role: "date", isoDate });
        return next;
      }
      const isSupply = row.some(
        (cell) => cell.role === "metric" && cell.text.replace(/\s+/g, "") === "공급",
      ) || row.slice(0, 8).some((cell) => cell.text.replace(/\s+/g, "") === "공급");
      if (isSupply) next.push({ text: "", role: "supply", editable: true });
      else next.push({ text: "" });
      return next;
    });
    return { ...sheet, rows };
  });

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

    const maxRow = Math.min(sheet.rowCount || 0, 120);
    const maxCol = Math.min(sheet.columnCount || 0, 90);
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
      let datesOnRow = 0;
      for (let c = 1; c <= usedCol; c++) {
        const iso = asDateIso(row.getCell(c).value);
        if (iso) {
          datesOnRow += 1;
          dateCols.add(c);
          allDates.push(iso);
          isoByColRow.set(`${r}:${c}`, iso);
        }
      }
      if (datesOnRow >= 2) dateHeaderRows.add(r);
    }

    const rows: SupplyPlanDisplayCell[][] = [];
    for (let r = 1; r <= usedRow; r++) {
      const excelRow = sheet.getRow(r);
      const metric = metricInRow(excelRow, usedCol);
      const line: SupplyPlanDisplayCell[] = [];
      for (let c = 1; c <= usedCol; c++) {
        const cell = excelRow.getCell(c);
        if (isMergeSlave(cell, r, c)) {
          line.push({ text: "" });
          continue;
        }
        const text = formatDisplayValue(cell.value);
        const iso = isoByColRow.get(`${r}:${c}`);
        if (dateHeaderRows.has(r) && dateCols.has(c) && (text || iso)) {
          line.push({
            text: text || (iso ? shortDateLabel(iso) : ""),
            role: "date",
            isoDate: iso,
          });
          continue;
        }
        if (metric === "공급" && dateCols.has(c)) {
          line.push({ text, role: "supply", editable: true });
          continue;
        }
        if (metric && c <= 8 && text.replace(/\s+/g, "") === metric) {
          line.push({ text, role: "metric" });
          continue;
        }
        line.push({ text });
      }
      rows.push(line);
    }

    sheets.push({ name, skipped: false, rows });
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
