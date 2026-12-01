import {
  logisticsFromEntry,
  monthTitle,
  sortDeliveryRows,
  type DeliveryExportRow,
} from "@/lib/delivery-schedule-model";
import { formatSheetDate } from "@/lib/format";
import { extractNoteCharterFare } from "@/lib/schedule-note-fields";

/** 납품예상 탭/패널 요약. 서버·클라이언트 모두에서 직접 import 해서 쓴다(클라이언트 재export 금지). */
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
