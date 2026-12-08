"use client";

import { forwardRef, useMemo } from "react";
import {
  periodMailMergeSpanMap,
  deliveryRowValues,
  sortPeriodMailRows,
  type DeliveryExportRow,
} from "@/lib/delivery-schedule-model";
import { formatNumber } from "@/lib/format";
import { matchProductLoading } from "@/lib/product-loading";
import { resolveCharterFare } from "@/lib/schedule-entry-extras";

/** 메일 사진용 — 실무 캡처에 가까운 핵심 열 (+용차비·비고) */
const MAIL_HEADERS = [
  "일자",
  "업체명",
  "업체위치",
  "품번",
  "품명",
  "수량 합계",
  "박스수량",
  "PLT",
  "물류",
  "납품직원",
  "용차비용",
  "비고",
] as const;

type MailHeader = (typeof MAIL_HEADERS)[number];

const HEADER_INDEX: Record<MailHeader, number> = {
  일자: 0,
  업체명: 1,
  업체위치: 2,
  품번: 3,
  품명: 4,
  "수량 합계": 8,
  박스수량: 9,
  PLT: 11,
  물류: 12,
  납품직원: 13,
  용차비용: 14,
  비고: 15,
};

function cellText(value: string | number | null | undefined) {
  if (value == null || value === "") return "";
  if (typeof value === "number") return formatNumber(value);
  return value;
}

function prepareRows(entries: DeliveryExportRow[]) {
  return sortPeriodMailRows(
    entries.map((entry) => {
      const family = matchProductLoading(entry.productCode ?? null, entry.productName ?? null);
      return {
        ...entry,
        productCode: entry.productCode || family?.erpNames[0] || family?.id || null,
        piecesPerBox: entry.piecesPerBox ?? family?.piecesPerBox ?? null,
        charterFare: resolveCharterFare(entry),
      };
    }),
  );
}

export const PeriodMailTable = forwardRef<HTMLDivElement, { entries: DeliveryExportRow[]; rangeLabel: string }>(
  function PeriodMailTable({ entries, rangeLabel }, ref) {
    const rows = useMemo(() => prepareRows(entries), [entries]);
    const mergeSpans = useMemo(() => periodMailMergeSpanMap(rows), [rows]);

    return (
      <div ref={ref} className="period-mail-table-capture" data-period-mail-capture="1">
        <div className="period-mail-table-title">{rangeLabel} 납품 예상 일정표</div>
        <table className="period-mail-table">
          <thead>
            <tr>
              {MAIL_HEADERS.map((header) => (
                <th key={header}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="period-mail-table-empty" colSpan={MAIL_HEADERS.length}>
                  해당 기간 일정이 없습니다.
                </td>
              </tr>
            ) : (
              rows.map((row, rowIndex) => {
                const values = deliveryRowValues(row);
                return (
                  <tr key={row.id ?? `${row.deliveryDate}-${rowIndex}`}>
                    {MAIL_HEADERS.map((header) => {
                      const mergeKey = header === "비고" ? "비고 / 개별화물 도착지" : header;
                      const spanList = mergeSpans[mergeKey as keyof typeof mergeSpans];
                      const span = spanList?.[rowIndex] ?? 1;
                      if (span === 0) return null;
                      const value = values[HEADER_INDEX[header]];
                      const className = [
                        header === "일자" ? "is-date" : "",
                        header === "물류" || header === "납품직원" ? "is-logistics" : "",
                        header === "품명" || header === "업체명" || header === "비고" ? "is-name" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <td key={header} rowSpan={span > 1 ? span : undefined} className={className || undefined}>
                          {cellText(value)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    );
  },
);
