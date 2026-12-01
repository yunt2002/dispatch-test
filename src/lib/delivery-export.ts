import ExcelJS from "exceljs";
import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { formatSheetDate } from "@/lib/format";
import { extractNoteCharterFare, setNoteCharterFare } from "@/lib/excel-day-register";

export { formatSheetDate };

/** 개정안(20261126) 월 시트 헤더 순서 그대로 */
export const DELIVERY_HEADERS = [
  "일자",
  "업체명",
  "업체위치",
  "품번",
  "품명",
  "거래명세서",
  "FCL",
  "상세 Lot, 수량",
  "수량 합계",
  "박스수량",
  "박스/개입",
  "PLT",
  "물류",
  "납품직원",
  "용차비용",
  "비고 / 개별화물 도착지",
  "성적서",
] as const;

const FONT = { name: "Malgun Gothic", family: 3, charset: 129, size: 12 } as const;
const THIN = { style: "thin" as const, color: { argb: "FF000000" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const CENTER = { horizontal: "center" as const, vertical: "middle" as const };
const COL_WIDTHS = [13.1, 24.4, 12, 32.2, 58.6, 12.1, 12.4, 0.1, 13.5, 15.7, 14.1, 10, 15.6, 15.6, 14, 51.5, 10.7];
const PALLET_COL = DELIVERY_HEADERS.indexOf("PLT");
const LOGISTICS_COL = DELIVERY_HEADERS.indexOf("물류");
const STAFF_COL = DELIVERY_HEADERS.indexOf("납품직원");
const FARE_COL = DELIVERY_HEADERS.indexOf("용차비용");
const CERT_COL = DELIVERY_HEADERS.indexOf("성적서");

export type DeliveryExportRow = {
  /** 화면 수정용. 엑셀 export에는 안 씀 */
  id?: string;
  deliveryDate: string;
  customerName: string | null;
  locationName: string;
  productCode?: string | null;
  productName?: string | null;
  quantity?: number | null;
  boxCount?: number | null;
  piecesPerBox?: number | null;
  palletCount?: number | null;
  /** 있으면 우선. 없으면 notes의 용차비 메모를 쓴다. */
  charterFare?: number | null;
  logistics?: string | null;
  recommendedVehicleJson?: string | null;
  selectedVehicleJson?: string | null;
  staff?: string | null;
  notes?: string | null;
  status?: string | null;
};

export function monthSheetName(date: string): string {
  const [year, month] = date.split("-");
  return `${year.slice(2)}년 ${month}월`;
}

export function monthTitle(date: string): string {
  const month = Number(date.slice(5, 7));
  const last = new Date(Number(date.slice(0, 4)), month, 0).getDate();
  return `${month}/1 ~ ${month}/${last} 납품 예상 일정표`;
}

export function monthRange(date: string): { start: string; end: string } {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const last = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, "0");
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(last).padStart(2, "0")}`,
  };
}

export function logisticsFromEntry(row: DeliveryExportRow): string {
  // 사람이 고친 물류 문구를 우선한다. 없으면 선택·추천 차량 표기.
  const fromField = row.logistics?.trim();
  if (fromField) return fromField;
  const selected = parseVehicle(row.selectedVehicleJson);
  const recommended = parseVehicle(row.recommendedVehicleJson);
  const pick = selected ?? recommended;
  if (pick) return formatVehicleLogistics(pick);
  return "";
}

/** 화면 요약용 (서버·클라이언트 공통). */
export function deliveryScheduleMeta(date: string, entries: DeliveryExportRow[]): string {
  const dayRows = sortDeliveryRows(
    entries
      .filter((entry) => entry.deliveryDate === date)
      .map((entry) => ({
        ...entry,
        charterFare: entry.charterFare ?? extractNoteCharterFare(entry.notes),
      })),
  );
  return `${formatSheetDate(date)} · ${monthTitle(date)} 양식 · ${dayRows.length}건${
    dayRows.length
      ? ` · 물류 ${new Set(dayRows.map((row) => logisticsFromEntry(row) || "미배정")).size}종`
      : ""
  }`;
}

export function formatVehicleLogistics(pick: {
  vehicleName: string;
  vehicleCount: number;
  maxWeight?: number | null;
}): string {
  let label = pick.vehicleName;
  const ho = pick.vehicleName.match(/^(\d+)호차$/);
  if (ho) {
    const tons = pick.maxWeight && pick.maxWeight > 0 ? pick.maxWeight / 1000 : null;
    label = tons
      ? `${ho[1]}호 차량(${trimNum(tons)}t)`
      : `${ho[1]}호 차량`;
  }
  return pick.vehicleCount > 1 ? `${label} ×${pick.vehicleCount}` : label;
}

function trimNum(n: number): string {
  return String(Number(n.toFixed(1)));
}

function parseVehicle(raw?: string | null): VehicleRecommendation | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VehicleRecommendation;
  } catch {
    return null;
  }
}

function applyCell(
  cell: ExcelJS.Cell,
  extra?: { font?: Partial<ExcelJS.Font>; fill?: string; numFmt?: string; wrap?: boolean },
) {
  cell.font = { ...FONT, ...extra?.font };
  cell.alignment = { ...CENTER, wrapText: extra?.wrap ?? true };
  cell.border = BORDER;
  if (extra?.fill) {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: extra.fill },
      bgColor: { argb: extra.fill },
    };
  }
  if (extra?.numFmt) cell.numFmt = extra.numFmt;
}

/**
 * 연속 동일 키 구간의 rowspan.
 * - 0: 위 셀에 합쳐져 그리지 않음
 * - 1 이상: 그 행에서 시작할 rowspan (빈 키는 병합하지 않음)
 */
export function deliveryMergeRowSpans(
  rows: DeliveryExportRow[],
  keyOf: (row: DeliveryExportRow) => string,
): number[] {
  const spans = Array.from({ length: rows.length }, () => 1);
  let runStart = 0;
  for (let i = 1; i <= rows.length; i++) {
    const prevKey = keyOf(rows[i - 1]!);
    const nextKey = i < rows.length ? keyOf(rows[i]!) : null;
    if (!prevKey || nextKey !== prevKey) {
      const length = i - runStart;
      if (prevKey && length > 1) {
        spans[runStart] = length;
        for (let j = runStart + 1; j < i; j++) spans[j] = 0;
      }
      runStart = i;
    }
  }
  return spans;
}

function logisticsMergeKey(row: DeliveryExportRow): string {
  return `${row.deliveryDate}|${row.customerName || ""}|${logisticsFromEntry(row)}`;
}

/** 화면·엑셀 공통: 일자/업체/위치/물류·직원·용차비 병합 span */
export function deliveryMergeSpanMap(rows: DeliveryExportRow[]): Partial<
  Record<(typeof DELIVERY_HEADERS)[number], number[]>
> {
  return {
    일자: deliveryMergeRowSpans(rows, (row) => row.deliveryDate),
    업체명: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${row.customerName || ""}`,
    ),
    업체위치: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${row.customerName || ""}|${row.locationName || ""}`,
    ),
    물류: deliveryMergeRowSpans(rows, logisticsMergeKey),
    납품직원: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${row.customerName || ""}|${row.staff ?? ""}`,
    ),
    용차비용: deliveryMergeRowSpans(rows, (row) => {
      const fare = row.charterFare ?? extractNoteCharterFare(row.notes);
      return fare == null ? "" : `${logisticsMergeKey(row)}|${Math.round(fare)}`;
    }),
  };
}

function mergeRuns(
  sheet: ExcelJS.Worksheet,
  startExcelRow: number,
  rows: DeliveryExportRow[],
  col: number,
  keyOf: (row: DeliveryExportRow) => string,
) {
  const spans = deliveryMergeRowSpans(rows, keyOf);
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    if (span > 1) {
      sheet.mergeCells(startExcelRow + i, col, startExcelRow + i + span - 1, col);
    }
  }
}

function addMonthSheet(workbook: ExcelJS.Workbook, dateInMonth: string, rows: DeliveryExportRow[]) {
  const sheet = workbook.addWorksheet(monthSheetName(dateInMonth), {
    views: [
      {
        state: "frozen",
        ySplit: 2,
        showGridLines: false,
        zoomScale: 70,
        zoomScaleNormal: 70,
      },
    ],
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      horizontalCentered: true,
      verticalCentered: true,
      margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
    },
    properties: { defaultRowHeight: 25.2 },
  });

  COL_WIDTHS.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  sheet.mergeCells(1, 1, 1, Math.min(15, DELIVERY_HEADERS.length));
  const titleRow = sheet.getRow(1);
  titleRow.height = 51.75;
  for (let c = 1; c <= DELIVERY_HEADERS.length; c++) {
    applyCell(titleRow.getCell(c), { font: { bold: true, size: c === 1 ? 26 : 11 } });
  }
  titleRow.getCell(1).value = monthTitle(dateInMonth);

  const header = sheet.getRow(2);
  header.height = 32.1;
  DELIVERY_HEADERS.forEach((label, index) => {
    const cell = header.getCell(index + 1);
    cell.value = label;
    applyCell(cell, { font: { bold: true }, fill: "FFDBE5F1" });
    if (index + 1 === 9 || index + 1 === 10 || index + 1 === 11) {
      cell.numFmt = "#,##0_);[Red](#,##0)";
    }
  });

  const sorted = sortDeliveryRows(rows);

  sorted.forEach((row, index) => {
    const excelRow = sheet.getRow(index + 3);
    excelRow.height = 25.2;
    const r = index + 3;
    const qty = row.quantity ?? null;
    const perBox = row.piecesPerBox ?? null;
    const fare = row.charterFare ?? extractNoteCharterFare(row.notes);
    const values = deliveryRowValues(row, { qty, perBox, fare });

    values.forEach((value, colIndex) => {
      const cell = excelRow.getCell(colIndex + 1);
      const isDate = colIndex === 0;
      const isQty = colIndex === 8 || colIndex === 9 || colIndex === 10;
      const isPallet = colIndex === PALLET_COL;
      const isFare = colIndex === FARE_COL;
      applyCell(cell, {
        font: { bold: colIndex <= 2 || isQty || isPallet || isFare },
        fill: isDate ? "FFEEECE1" : colIndex === CERT_COL ? "FF00B050" : undefined,
        numFmt: isDate
          ? "@"
          : isPallet
            ? "#,##0.###"
            : isFare || isQty
              ? "#,##0_ ;[Red]-#,##0 "
              : undefined,
      });
      cell.value = value as ExcelJS.CellValue;
    });

    if (perBox && perBox > 0 && qty != null && row.boxCount === qty / perBox) {
      excelRow.getCell(10).value = { formula: `I${r}/K${r}`, result: row.boxCount };
    }
  });

  mergeRuns(sheet, 3, sorted, 1, (row) => row.deliveryDate);
  mergeRuns(sheet, 3, sorted, 2, (row) => `${row.deliveryDate}|${row.customerName || ""}`);
  mergeRuns(
    sheet,
    3,
    sorted,
    3,
    (row) => `${row.deliveryDate}|${row.customerName || ""}|${row.locationName || ""}`,
  );
  mergeRuns(sheet, 3, sorted, LOGISTICS_COL + 1, logisticsMergeKey);
  mergeRuns(
    sheet,
    3,
    sorted,
    STAFF_COL + 1,
    (row) => `${row.deliveryDate}|${row.customerName || ""}|${row.staff ?? ""}`,
  );
  // 실무 양식: 용차비용은 품목 행이 아니라 같은 날·거래처·물류(용차 1회) 단위로 병합
  mergeRuns(sheet, 3, sorted, FARE_COL + 1, (row) => {
    const fare = row.charterFare ?? extractNoteCharterFare(row.notes);
    return fare == null ? "" : `${logisticsMergeKey(row)}|${Math.round(fare)}`;
  });
}

export function sortDeliveryRows(rows: DeliveryExportRow[]): DeliveryExportRow[] {
  return [...rows].sort((a, b) => {
    const byDate = a.deliveryDate.localeCompare(b.deliveryDate);
    if (byDate !== 0) return byDate;
    const byCustomer = (a.customerName || "").localeCompare(b.customerName || "", "ko");
    if (byCustomer !== 0) return byCustomer;
    const byLocation = (a.locationName || "").localeCompare(b.locationName || "", "ko");
    if (byLocation !== 0) return byLocation;
    return logisticsFromEntry(a).localeCompare(logisticsFromEntry(b), "ko");
  });
}

/** 화면·엑셀 공통 행 값 (개정안 열 순서). */
export function deliveryRowValues(
  row: DeliveryExportRow,
  opts?: { qty?: number | null; perBox?: number | null; fare?: number | null },
): Array<string | number | null> {
  const qty = opts?.qty ?? row.quantity ?? null;
  const perBox = opts?.perBox ?? row.piecesPerBox ?? null;
  const fare = opts?.fare ?? row.charterFare ?? extractNoteCharterFare(row.notes);
  return [
    formatSheetDate(row.deliveryDate),
    row.customerName || null,
    row.locationName || null,
    row.productCode || null,
    row.productName || null,
    null,
    null,
    null,
    qty,
    row.boxCount ?? null,
    perBox,
    row.palletCount ?? null,
    logisticsFromEntry(row) || null,
    row.staff || null,
    fare,
    // 용차비용 열에 넣었으므로 비고의 용차비 줄은 빼서 중복 표기를 피한다.
    setNoteCharterFare(row.notes, null),
    null,
  ];
}

function groupRowsByMonth(rows: DeliveryExportRow[]): Map<string, DeliveryExportRow[]> {
  const groups = new Map<string, DeliveryExportRow[]>();
  for (const row of rows) {
    const key = row.deliveryDate.slice(0, 7);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return new Map([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export async function buildDeliveryWorkbook(
  dateInMonth: string,
  rows: DeliveryExportRow[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "네오마그네틱 배차";
  addMonthSheet(workbook, dateInMonth, rows);
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/** 일정이 있는 달을 원본처럼 월별 시트로 모두 넣는다. */
export async function buildAllSheetsWorkbook(
  rows: DeliveryExportRow[],
  fallbackDate: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "네오마그네틱 배차";
  const groups = groupRowsByMonth(rows);
  if (groups.size === 0) {
    addMonthSheet(workbook, fallbackDate, []);
  } else {
    for (const [month, monthRows] of groups) {
      addMonthSheet(workbook, `${month}-01`, monthRows);
    }
  }
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** 기간 라벨 (파일명·메일 제목용) */
export function dateRangeLabel(start: string, end: string): string {
  if (start === end) return formatSheetDate(start);
  return `${formatSheetDate(start)}~${formatSheetDate(end)}`;
}

export function filterRowsByDateRange(
  rows: DeliveryExportRow[],
  start: string,
  end: string,
): DeliveryExportRow[] {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  return rows.filter((row) => row.deliveryDate >= from && row.deliveryDate <= to);
}

/** 선택 기간만 월별 시트로 묶는다. */
export async function buildDateRangeWorkbook(
  start: string,
  end: string,
  rows: DeliveryExportRow[],
): Promise<Buffer> {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  return buildAllSheetsWorkbook(filterRowsByDateRange(rows, from, to), from);
}
