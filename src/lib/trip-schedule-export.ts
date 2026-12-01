import ExcelJS from "exceljs";
import type { VehicleRecommendation } from "@/lib/dispatch-group";
import {
  extractNoteCharterCompany,
  extractNoteCharterFare,
  logisticsVehicleHint,
} from "@/lib/excel-day-register";
import { formatSheetDate, parseJson } from "@/lib/format";

const FONT = { name: "Malgun Gothic", family: 3, charset: 129, size: 11 } as const;
const THIN = { style: "thin" as const, color: { argb: "FF000000" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const CENTER = { horizontal: "center" as const, vertical: "middle" as const };

const OWN_HEADERS = ["일정", "지역", "업체명", "제품", "박스수량", "PLT/낱개"] as const;
const CHARTER_HEADERS = [...OWN_HEADERS, "비용", "용차업체명"] as const;

export type TripBucket = "1호차" | "2호차" | "용차";

export type TripScheduleEntry = {
  deliveryDate: string;
  customerName: string | null;
  locationName: string;
  productName?: string | null;
  boxCount?: number | null;
  palletCount?: number | null;
  logistics?: string | null;
  recommendedVehicleJson?: string | null;
  selectedVehicleJson?: string | null;
  notes?: string | null;
  charterFare?: number | null;
  charterCompany?: string | null;
};

export type TripScheduleRow = {
  date: string;
  location: string;
  customer: string;
  product: string;
  boxes: number | null;
  pltLabel: string;
  fare?: number | null;
  charterCompany?: string | null;
};

function parseVehicle(raw?: string | null): VehicleRecommendation | null {
  const parsed = parseJson<VehicleRecommendation | null>(raw, null);
  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.vehicleName !== "string" || !parsed.vehicleName.trim()) return null;
  return parsed;
}

/** 선택·추천·물류 문자열로 1호/2호/용차 버킷을 정한다. 택배 등은 null. */
export function tripBucketForEntry(entry: TripScheduleEntry): TripBucket | null {
  const selected = parseVehicle(entry.selectedVehicleJson);
  const recommended = parseVehicle(entry.recommendedVehicleJson);
  const pick = selected ?? recommended;
  const name = pick?.vehicleName ?? entry.logistics ?? "";
  if (pick?.vehicleTypeId === "external:charter" || /용차/.test(name)) return "용차";
  if (pick?.vehicleTypeId === "external:courier" || /택배|경동/.test(name)) return null;
  const hint = logisticsVehicleHint(name);
  if (hint === "1호차") return "1호차";
  if (hint === "2호차") return "2호차";
  if (/1\s*호/.test(name)) return "1호차";
  if (/2\s*호/.test(name)) return "2호차";
  return null;
}

export function formatPltOrLoose(entry: Pick<TripScheduleEntry, "palletCount" | "boxCount">): string {
  if (entry.palletCount != null && entry.palletCount > 0) {
    const n = Number.isInteger(entry.palletCount) ? entry.palletCount : Number(entry.palletCount.toFixed(2));
    return `${n}PLT`;
  }
  if (entry.boxCount != null && entry.boxCount > 0) return "낱개";
  return "";
}

export function toTripScheduleRow(entry: TripScheduleEntry): TripScheduleRow {
  return {
    date: entry.deliveryDate,
    location: entry.locationName?.trim() || "",
    customer: entry.customerName?.trim() || "",
    product: entry.productName?.trim() || "",
    boxes: entry.boxCount ?? null,
    pltLabel: formatPltOrLoose(entry),
    fare: entry.charterFare ?? extractNoteCharterFare(entry.notes),
    charterCompany: entry.charterCompany ?? extractNoteCharterCompany(entry.notes),
  };
}

export function groupTripSchedule(entries: TripScheduleEntry[]): {
  own1: TripScheduleRow[];
  own2: TripScheduleRow[];
  charter: TripScheduleRow[];
  unassigned: TripScheduleEntry[];
} {
  const own1: TripScheduleRow[] = [];
  const own2: TripScheduleRow[] = [];
  const charter: TripScheduleRow[] = [];
  const unassigned: TripScheduleEntry[] = [];
  for (const entry of entries) {
    const bucket = tripBucketForEntry(entry);
    if (bucket === "1호차") own1.push(toTripScheduleRow(entry));
    else if (bucket === "2호차") own2.push(toTripScheduleRow(entry));
    else if (bucket === "용차") charter.push(toTripScheduleRow(entry));
    else unassigned.push(entry);
  }
  return { own1, own2, charter, unassigned };
}

function applyHeaderCell(cell: ExcelJS.Cell, value: string, fill?: string) {
  cell.value = value;
  cell.font = { ...FONT, bold: true, size: 12 };
  cell.alignment = CENTER;
  cell.border = BORDER;
  if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
}

function applyDataCell(cell: ExcelJS.Cell, value: string | number | null | undefined) {
  cell.value = value ?? "";
  cell.font = FONT;
  cell.alignment = CENTER;
  cell.border = BORDER;
}

function writeOwnBlock(
  sheet: ExcelJS.Worksheet,
  rowIndex: number,
  startCol: number,
  row: TripScheduleRow | null,
) {
  const values = row
    ? [excelDateSerial(row.date), row.location, row.customer, row.product, row.boxes, row.pltLabel]
    : ["", "", "", "", "", ""];
  values.forEach((value, offset) => applyDataCell(sheet.getCell(rowIndex, startCol + offset), value));
}

function writeCharterBlock(
  sheet: ExcelJS.Worksheet,
  rowIndex: number,
  startCol: number,
  row: TripScheduleRow | null,
) {
  const values = row
    ? [
        excelDateSerial(row.date),
        row.location,
        row.customer,
        row.product,
        row.boxes,
        row.pltLabel,
        row.fare ?? "",
        row.charterCompany ?? "",
      ]
    : ["", "", "", "", "", "", "", ""];
  values.forEach((value, offset) => {
    const cell = sheet.getCell(rowIndex, startCol + offset);
    applyDataCell(cell, value);
    if (offset === 6 && typeof value === "number") cell.numFmt = "#,##0";
  });
}

/** Excel 날짜 시리얼(로컬 자정). 빈 문자열이면 "". */
export function excelDateSerial(isoDate: string): number | string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const excelEpoch = Date.UTC(1899, 11, 30);
  return Math.round((utc - excelEpoch) / 86_400_000);
}

export async function buildTripScheduleWorkbook(
  date: string,
  entries: TripScheduleEntry[],
): Promise<Buffer> {
  const { own1, own2, charter } = groupTripSchedule(entries);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Dispatch System";
  const sheet = workbook.addWorksheet("납품일정", {
    views: [{ state: "frozen", ySplit: 2 }],
  });

  const widths = [11, 10, 14, 14, 10, 10, 11, 10, 14, 14, 10, 10, 11, 10, 14, 14, 10, 10, 12, 12];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  applyHeaderCell(sheet.getCell(1, 1), "1호차", "FFF2F2F2");
  applyHeaderCell(sheet.getCell(1, 7), "2호차", "FFF2F2F2");
  applyHeaderCell(sheet.getCell(1, 13), "용차", "FFF2F2F2");
  sheet.mergeCells(1, 1, 1, 6);
  sheet.mergeCells(1, 7, 1, 12);
  sheet.mergeCells(1, 13, 1, 20);

  OWN_HEADERS.forEach((h, i) => applyHeaderCell(sheet.getCell(2, 1 + i), h));
  OWN_HEADERS.forEach((h, i) => applyHeaderCell(sheet.getCell(2, 7 + i), h));
  CHARTER_HEADERS.forEach((h, i) => applyHeaderCell(sheet.getCell(2, 13 + i), h));

  const rowCount = Math.max(own1.length, own2.length, charter.length, 12);
  for (let i = 0; i < rowCount; i++) {
    const r = i + 3;
    writeOwnBlock(sheet, r, 1, own1[i] ?? null);
    writeOwnBlock(sheet, r, 7, own2[i] ?? null);
    writeCharterBlock(sheet, r, 13, charter[i] ?? null);
    sheet.getRow(r).getCell(1).numFmt = "yyyy-mm-dd";
    sheet.getRow(r).getCell(7).numFmt = "yyyy-mm-dd";
    sheet.getRow(r).getCell(13).numFmt = "yyyy-mm-dd";
  }

  sheet.getCell(rowCount + 4, 1).value = `${formatSheetDate(date)} 납품일정 · Dispatch System`;
  sheet.getCell(rowCount + 4, 1).font = { ...FONT, size: 9, color: { argb: "FF666666" } };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
