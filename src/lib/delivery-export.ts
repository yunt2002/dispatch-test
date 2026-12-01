import ExcelJS from "exceljs";
import {
  DELIVERY_HEADERS,
  deliveryMergeRowSpans,
  deliveryRowValues,
  filterRowsByDateRange,
  logisticsMergeKey,
  monthSheetName,
  monthTitle,
  sortDeliveryRows,
  type DeliveryExportRow,
} from "@/lib/delivery-schedule-model";
import { extractNoteCharterFare } from "@/lib/schedule-note-fields";

export * from "@/lib/delivery-schedule-model";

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
  mergeRuns(sheet, 3, sorted, FARE_COL + 1, (row) => {
    const fare = row.charterFare ?? extractNoteCharterFare(row.notes);
    return fare == null ? "" : `${logisticsMergeKey(row)}|${Math.round(fare)}`;
  });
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
