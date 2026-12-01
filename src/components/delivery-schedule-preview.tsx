import {
  DELIVERY_HEADERS,
  deliveryMergeSpanMap,
  deliveryRowValues,
  logisticsFromEntry,
  monthTitle,
  sortDeliveryRows,
  type DeliveryExportRow,
} from "@/lib/delivery-export";
import { extractNoteCharterFare } from "@/lib/excel-day-register";
import { formatNumber, formatSheetDate } from "@/lib/format";
import { matchProductLoading } from "@/lib/product-loading";

/** 공급계획 생성 건에 자주 비는 열 — 값이 없으면 화면에서 숨긴다. */
const OPTIONAL_BLANK_HEADERS = new Set(["거래명세서", "FCL", "상세 Lot, 수량", "성적서"]);

function cellText(value: string | number | null | undefined) {
  if (value == null || value === "") return "";
  if (typeof value === "number") return formatNumber(value);
  return value;
}

function prepareDayRows(date: string, entries: DeliveryExportRow[]) {
  return sortDeliveryRows(
    entries
      .filter((entry) => entry.deliveryDate === date)
      .map((entry) => {
        const family = matchProductLoading(entry.productCode ?? null, entry.productName ?? null);
        return {
          ...entry,
          productCode: entry.productCode || family?.erpNames[0] || family?.id || null,
          piecesPerBox: entry.piecesPerBox ?? family?.piecesPerBox ?? null,
          charterFare: entry.charterFare ?? extractNoteCharterFare(entry.notes),
        };
      }),
  );
}

function visibleHeaderIndexes(dayRows: DeliveryExportRow[]): number[] {
  if (!dayRows.length) return DELIVERY_HEADERS.map((_, index) => index);
  const valueRows = dayRows.map((row) => deliveryRowValues(row));
  return DELIVERY_HEADERS.map((header, index) => {
    if (!OPTIONAL_BLANK_HEADERS.has(header)) return index;
    const hasValue = valueRows.some((values) => {
      const value = values[index];
      return value != null && value !== "";
    });
    return hasValue ? index : -1;
  }).filter((index) => index >= 0);
}

export function deliveryScheduleMeta(date: string, entries: DeliveryExportRow[]): string {
  const dayRows = prepareDayRows(date, entries);
  const hidden = DELIVERY_HEADERS.length - visibleHeaderIndexes(dayRows).length;
  return `${formatSheetDate(date)} · ${monthTitle(date)} 양식 · ${dayRows.length}건${
    dayRows.length ? ` · 물류 ${new Set(dayRows.map((row) => logisticsFromEntry(row) || "미배정")).size}종` : ""
  }${hidden ? ` · 빈 열 ${hidden}개 숨김` : ""}`;
}

export function DeliverySchedulePreview({
  date,
  entries,
  panel = false,
  supplyDates = [],
}: {
  date: string;
  entries: DeliveryExportRow[];
  panel?: boolean;
  /** 공급 계획에 있는 날짜 — 비어 있을 때 이동 안내 */
  supplyDates?: string[];
}) {
  const dayRows = prepareDayRows(date, entries);
  const mergeSpans = deliveryMergeSpanMap(dayRows);
  const visibleIndexes = visibleHeaderIndexes(dayRows);
  const otherSupplyDates = supplyDates.filter((item) => item !== date).slice(0, 8);

  return (
    <div
      className={panel ? "delivery-schedule-preview is-panel" : "delivery-schedule-preview"}
      id="delivery-schedule"
    >
      <div className={panel ? "delivery-schedule-preview-head is-panel" : "delivery-schedule-preview-head"}>
        {!panel ? (
          <div>
            <h2>납품예상 일정표</h2>
            <p>{deliveryScheduleMeta(date, entries)}</p>
          </div>
        ) : (
          <div />
        )}
        <a className="dispatch-secondary-button" href={`/api/schedule/export?date=${encodeURIComponent(date)}`}>
          이 달 엑셀
        </a>
      </div>

      {!dayRows.length ? (
        <div className="delivery-schedule-empty">
          <p>
            이 날짜 납품예상 일정이 없습니다. 일일 공급 계획에서 수량을 확인한 뒤
            <strong> 변경을 납품예상에 반영</strong>하거나 이 탭으로 이동하면 개정안 양식으로 맞춰집니다.
          </p>
          {otherSupplyDates.length ? (
            <p className="delivery-schedule-empty-dates">
              공급 계획 날짜:{" "}
              {otherSupplyDates.map((item) => (
                <a key={item} href={`/?date=${encodeURIComponent(item)}`}>
                  {formatSheetDate(item)}
                </a>
              ))}
            </p>
          ) : null}
        </div>
      ) : (
        <>
          {visibleIndexes.length < DELIVERY_HEADERS.length ? (
            <p className="delivery-schedule-blank-note">
              거래명세·FCL·Lot·성적서처럼 값이 없는 열은 화면에서 숨깁니다. 엑셀 내보내기에는 개정안 열
              순서가 그대로 들어갑니다.
            </p>
          ) : null}
          <div className="delivery-schedule-sheet-wrap">
            <table className="delivery-schedule-sheet">
              <thead>
                <tr>
                  {visibleIndexes.map((colIndex) => {
                    const label = DELIVERY_HEADERS[colIndex]!;
                    return <th key={label}>{label}</th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {dayRows.map((row, index) => {
                  const values = deliveryRowValues(row);
                  const key = `${row.deliveryDate}-${row.customerName}-${row.productName}-${index}`;
                  return (
                    <tr key={key}>
                      {visibleIndexes.map((colIndex) => {
                        const header = DELIVERY_HEADERS[colIndex]!;
                        const value = values[colIndex];
                        const spans = mergeSpans[header];
                        const span = spans?.[index] ?? 1;
                        if (span === 0) return null;
                        const role =
                          header === "일자"
                            ? " is-date"
                            : header === "PLT" || header === "물류" || header === "용차비용"
                              ? " is-emphasis"
                              : spans
                                ? " is-merged"
                                : "";
                        return (
                          <td
                            key={header}
                            className={`delivery-schedule-cell${role}`}
                            rowSpan={span > 1 ? span : undefined}
                          >
                            {cellText(value)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
