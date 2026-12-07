"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateDeliveryOpsFields, type DeliveryOpsField } from "@/app/schedule/actions";
import { deliveryScheduleMeta } from "@/lib/delivery-schedule-meta";
import {
  DELIVERY_HEADERS,
  deliveryMergeSpanMap,
  deliveryRowValues,
  sortDeliveryRows,
  type DeliveryExportRow,
} from "@/lib/delivery-schedule-model";
import { formatNumber, formatSheetDate } from "@/lib/format";
import { matchProductLoading } from "@/lib/product-loading";
import { resolveCharterFare } from "@/lib/schedule-entry-extras";

/** 공급계획 생성 건에 자주 비는 열 — 값이 없으면 화면에서 숨긴다. */
const OPTIONAL_BLANK_HEADERS = new Set(["거래명세서", "FCL", "상세 Lot, 수량", "성적서"]);
const EDITABLE_HEADERS = new Set(["물류", "납품직원", "용차비용"]);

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
          charterFare: resolveCharterFare(entry),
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

function fieldForHeader(header: string): DeliveryOpsField | null {
  if (header === "물류") return "logistics";
  if (header === "납품직원") return "staff";
  if (header === "용차비용") return "charterFare";
  return null;
}

function idsForSpan(rows: DeliveryExportRow[], start: number, span: number): string[] {
  const ids: string[] = [];
  for (let i = start; i < start + span && i < rows.length; i++) {
    const id = rows[i]?.id;
    if (id) ids.push(id);
  }
  return ids;
}

function rowEditable(row: DeliveryExportRow | undefined) {
  return row?.status !== "DONE" && row?.status !== "CANCELLED";
}

export function DeliverySchedulePreview({
  date,
  entries,
  panel = false,
  supplyDates = [],
  logisticsOptions = [],
}: {
  date: string;
  entries: DeliveryExportRow[];
  panel?: boolean;
  /** 공급 계획에 있는 날짜 — 비어 있을 때 이동 안내 */
  supplyDates?: string[];
  /** 물류 입력 추천 (차량명 등) */
  logisticsOptions?: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [previousInputs, setPreviousInputs] = useState({ date, entries });
  if (previousInputs.date !== date || previousInputs.entries !== entries) {
    setPreviousInputs({ date, entries });
    setDrafts({});
    setMessage(null);
  }

  const dayRows = useMemo(() => prepareDayRows(date, entries), [date, entries]);
  const mergeSpans = useMemo(() => deliveryMergeSpanMap(dayRows), [dayRows]);
  const visibleIndexes = useMemo(() => visibleHeaderIndexes(dayRows), [dayRows]);
  const otherSupplyDates = supplyDates.filter((item) => item !== date).slice(0, 8);

  function draftKey(field: DeliveryOpsField, ids: string[]) {
    return `${field}:${ids.join(",")}`;
  }

  function saveField(field: DeliveryOpsField, ids: string[], value: string) {
    if (!ids.length) return;
    const form = new FormData();
    form.set("date", date);
    form.set("field", field);
    form.set("ids", ids.join(","));
    form.set("value", value);
    startTransition(async () => {
      const result = await updateDeliveryOpsFields(form);
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setMessage({ tone: "ok", text: result.message });
      router.refresh();
    });
  }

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
          <p className="delivery-schedule-edit-hint">
            물류·납품직원·용차비용은 칸에서 바로 수정할 수 있습니다. 직함만 있던 칸(예: 본부장님)은 비워 두니
            납품직원에 이름을 직접 적으면 됩니다. 병합된 칸은 같은 업체(또는 같은 운행) 행에 함께 반영됩니다.
            {pending ? " · 저장 중…" : null}
          </p>
          {message ? (
            <p
              className={
                message.tone === "error"
                  ? "delivery-schedule-edit-message is-error"
                  : "delivery-schedule-edit-message"
              }
              role="status"
            >
              {message.text}
            </p>
          ) : null}
          {visibleIndexes.length < DELIVERY_HEADERS.length ? (
            <p className="delivery-schedule-blank-note">
              거래명세·FCL·Lot·성적서처럼 값이 없는 열은 화면에서 숨깁니다. 엑셀 내보내기에는 개정안 열
              순서가 그대로 들어갑니다.
            </p>
          ) : null}
          <datalist id="delivery-logistics-options">
            {logisticsOptions.map((name) => (
              <option key={name} value={name} />
            ))}
            <option value="용차" />
            <option value="경동택배" />
          </datalist>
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
                  const key = `${row.id ?? index}-${row.deliveryDate}-${row.customerName}-${row.productName}`;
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
                        const field = fieldForHeader(header);
                        const canEdit =
                          field &&
                          EDITABLE_HEADERS.has(header) &&
                          rowEditable(row) &&
                          Boolean(row.id);

                        if (!canEdit || !field) {
                          return (
                            <td
                              key={header}
                              className={`delivery-schedule-cell${role}`}
                              rowSpan={span > 1 ? span : undefined}
                            >
                              {cellText(value)}
                            </td>
                          );
                        }

                        const ids = idsForSpan(dayRows, index, span);
                        const keyName = draftKey(field, ids);
                        const saved =
                          field === "charterFare"
                            ? value == null || value === ""
                              ? ""
                              : String(value)
                            : cellText(value);
                        const current = drafts[keyName] ?? saved;

                        return (
                          <td
                            key={header}
                            className={`delivery-schedule-cell is-editable${role}`}
                            rowSpan={span > 1 ? span : undefined}
                          >
                            <input
                              className="delivery-schedule-input"
                              list={field === "logistics" ? "delivery-logistics-options" : undefined}
                              inputMode={field === "charterFare" ? "numeric" : undefined}
                              aria-label={`${row.customerName ?? "거래처"} ${header}`}
                              disabled={pending || !ids.length}
                              value={current}
                              onChange={(event) => {
                                const next = event.target.value;
                                setDrafts((prev) => ({ ...prev, [keyName]: next }));
                              }}
                              onBlur={(event) => {
                                const next = event.currentTarget.value.trim();
                                if (next === saved.trim()) return;
                                setDrafts((prev) => ({ ...prev, [keyName]: next }));
                                saveField(field, ids, next);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.currentTarget.blur();
                                }
                              }}
                            />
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
