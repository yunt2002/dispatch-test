"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  applyEditedSupplyPlanDay,
  persistSupplyPlanSnapshot,
} from "@/app/schedule/register-excel-day";
import { useSupplyPlanSync } from "@/components/supply-plan-sync";
import {
  addSupplyPlanDateColumn,
  diffSupplyPlanApplyDates,
  hydrateSupplyPlanIsoDates,
  listSupplyPlanDates,
  patchSupplyPlanCell,
  refreshSupplyPlanDates,
  removeSupplyPlanDateColumn,
  supplyPlanDateFingerprints,
  supplyPlanFingerprintsEqual,
  supplyPlanMeta,
  type SupplyPlanDisplayCell,
  type SupplyPlanDisplaySheet,
  type SupplyPlanDisplaySnapshot,
} from "@/lib/supply-plan-display";
import { formatSheetDate } from "@/lib/format";
import { buildSupplyPlanWorkView } from "@/lib/supply-plan-work-view";

type ViewMode = "work" | "excel";
const subscribeHydration = () => () => {};
const isHydrated = () => true;
const isServer = () => false;

export function SupplyPlanSheetPreview({
  snapshot,
  panel = false,
  boardDate,
}: {
  snapshot: SupplyPlanDisplaySnapshot | null;
  /** 상위 탭 패널 안에 넣을 때 제목 카드 생략 */
  panel?: boolean;
  /** 저장 후 돌아갈 보드 날짜 */
  boardDate?: string;
}) {
  const router = useRouter();
  const sync = useSupplyPlanSync();
  const [draft, setDraft] = useState<SupplyPlanDisplaySnapshot | null>(
    snapshot ? hydrateSupplyPlanIsoDates(snapshot) : null,
  );
  const [tab, setTab] = useState(() => {
    const sheets = snapshot?.sheets.filter((sheet) => !sheet.skipped) ?? [];
    return sheets[0]?.name ?? "";
  });
  const [viewMode, setViewMode] = useState<ViewMode>("work");
  const [onlyWithQty, setOnlyWithQty] = useState(true);
  const [newDate, setNewDate] = useState("");
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [progress, setProgress] = useState<{
    index: number;
    total: number;
    date: string;
  } | null>(null);
  const [retryFrom, setRetryFrom] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const snapshotKey = snapshot?.savedAt ?? "";
  const baselineFpRef = useRef(supplyPlanDateFingerprints(snapshot));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const next = snapshot ? hydrateSupplyPlanIsoDates(snapshot) : null;
    setDraft(next);
    baselineFpRef.current = supplyPlanDateFingerprints(next);
    setDirty(false);
    sync?.setDirty(false);
    const sheets = snapshot?.sheets.filter((sheet) => !sheet.skipped) ?? [];
    setTab((current) => (sheets.some((sheet) => sheet.name === current) ? current : sheets[0]?.name ?? ""));
    // savedAt이 바뀔 때만 서버 스냅샷으로 덮어쓴다 (매 렌더 객체 참조로 루프 방지)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshotKey
  }, [snapshotKey]);

  useEffect(() => {
    sync?.setPending(pending);
  }, [pending, sync]);

  const activeSheets = draft?.sheets.filter((sheet) => !sheet.skipped) ?? [];
  const current =
    activeSheets.find((sheet) => sheet.name === tab) ?? activeSheets[0] ?? null;

  const workView = useMemo(
    () => (current ? buildSupplyPlanWorkView(current) : { dates: [], rows: [] }),
    [current],
  );
  const visibleWorkRows = onlyWithQty ? workView.rows.filter((row) => row.hasQty) : workView.rows;

  function commitDraft(next: SupplyPlanDisplaySnapshot) {
    setDraft(next);
    const nextDirty = !supplyPlanFingerprintsEqual(
      baselineFpRef.current,
      supplyPlanDateFingerprints(next),
    );
    setDirty(nextDirty);
    sync?.setDirty(nextDirty);
  }

  function updateCell(rowIndex: number, colIndex: number, text: string) {
    if (!draft || !current) return;
    setMessage(null);
    const yearHint = Number((draft.dateFrom || draft.dateTo || "").slice(0, 4)) || undefined;
    commitDraft({
      ...draft,
      sheets: draft.sheets.map((sheet) => {
        if (sheet.name !== current.name) return sheet;
        return {
          ...sheet,
          rows: sheet.rows.map((row, ri) =>
            ri !== rowIndex
              ? row
              : row.map((cell, ci) =>
                  ci !== colIndex ? cell : patchSupplyPlanCell(cell, text, yearHint),
                ),
          ),
        };
      }),
    });
  }

  function handleAddDate() {
    if (!draft || !newDate || !current) return;
    try {
      commitDraft(addSupplyPlanDateColumn(draft, newDate, current.name));
      setNewDate("");
      setMessage({
        text: `${current.name}에 ${newDate} 열을 날짜 순으로 끼워 넣었습니다. 초록 칸에 수량을 넣으면 납품예상에 반영할 수 있습니다.`,
        tone: "ok",
      });
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : "날짜를 추가하지 못했습니다.",
        tone: "error",
      });
    }
  }

  function handleRemoveDate() {
    if (!draft || !newDate || !current) return;
    if (
      !confirm(
        `${current.name}에서 ${formatSheetDate(newDate)} 날짜 열을 뺄까요? 그 날짜 공급 수량도 함께 사라집니다.`,
      )
    ) {
      return;
    }
    try {
      commitDraft(removeSupplyPlanDateColumn(draft, newDate, current.name));
      setNewDate("");
      setMessage({
        text: `${current.name}에서 ${newDate} 열을 뺐습니다. 반영하면 해당 날짜 신청 일정도 정리됩니다.`,
        tone: "ok",
      });
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : "날짜 열을 빼지 못했습니다.",
        tone: "error",
      });
    }
  }

  function runSave(options?: { fromIndex?: number; openDelivery?: boolean }): Promise<boolean> {
    if (!draft) return Promise.resolve(false);
    setMessage(null);
    setRetryFrom(null);

    const prepared = refreshSupplyPlanDates(
      hydrateSupplyPlanIsoDates({
        ...draft,
        savedAt: new Date().toISOString(),
        fileName: draft.fileName || "일일 공급 계획(수정)",
      }),
    );

    const { toApply, toClear } = diffSupplyPlanApplyDates(
      baselineFpRef.current,
      supplyPlanDateFingerprints(prepared),
    );
    const clearSet = new Set(toClear);
    const dates = [...toApply, ...toClear].sort();
    const fromIndex = options?.fromIndex ?? 0;
    const openDelivery = options?.openDelivery ?? true;

    if (!dates.length) {
      return new Promise((resolve) => {
        startTransition(async () => {
          const form = new FormData();
          form.set("snapshot", JSON.stringify(prepared));
          const saved = await persistSupplyPlanSnapshot(form);
          if (!saved.ok) {
            setMessage({ text: saved.error, tone: "error" });
            resolve(false);
            return;
          }
          baselineFpRef.current = supplyPlanDateFingerprints(prepared);
          setDirty(false);
          sync?.setDirty(false);
          setMessage({
            text: "화면 수정을 저장했습니다. 공급 수량은 납품예상과 같습니다.",
            tone: "ok",
          });
          if (openDelivery) {
            const qs = new URLSearchParams();
            if (boardDate) qs.set("date", boardDate);
            qs.set("section", "delivery");
            router.push(`/?${qs.toString()}`);
          } else {
            router.refresh();
          }
          resolve(true);
        });
      });
    }

    if (fromIndex < 0 || fromIndex >= dates.length) {
      setMessage({ text: "이어서 저장할 위치가 올바르지 않습니다.", tone: "error" });
      return Promise.resolve(false);
    }

    setDraft(prepared);

    return new Promise((resolve) => {
      startTransition(async () => {
        let createdTotal = 0;
        let removedTotal = 0;
        try {
          for (let index = fromIndex; index < dates.length; index++) {
            const deliveryDate = dates[index]!;
            setProgress({ index: index + 1, total: dates.length, date: deliveryDate });
            const form = new FormData();
            form.set("snapshot", JSON.stringify(prepared));
            form.set("deliveryDate", deliveryDate);
            form.set("index", String(index));
            form.set("total", String(dates.length));
            if (boardDate) form.set("date", boardDate);
            if (index === fromIndex) form.set("persistSnapshot", "1");
            if (index === dates.length - 1) form.set("runFollowUp", "1");
            if (clearSet.has(deliveryDate)) form.set("forceClear", "1");

            const result = await applyEditedSupplyPlanDay(form);
            if (!result.ok) {
              setProgress(null);
              setRetryFrom(result.index ?? index);
              setMessage({
                text: `${result.error}${
                  result.completedBefore
                    ? ` · 이미 ${result.completedBefore}일 반영됨. 「이어서 반영」으로 남은 날짜만 다시 넣을 수 있습니다.`
                    : ""
                }`,
                tone: "error",
              });
              resolve(false);
              return;
            }
            createdTotal += result.created;
            removedTotal += result.removed;
            if (result.done) {
              setProgress(null);
              baselineFpRef.current = supplyPlanDateFingerprints(prepared);
              setDirty(false);
              sync?.setDirty(false);
              const summary =
                result.message ||
                `변경 ${dates.length}일 반영 · 생성 ${createdTotal}건${
                  removedTotal ? ` · 정리 ${removedTotal}` : ""
                }`;
              if (openDelivery) {
                const qs = new URLSearchParams();
                qs.set("date", result.focusDate);
                qs.set("ok", summary);
                qs.set("section", "delivery");
                if (result.excelRetry) qs.set("excelRetry", result.excelRetry);
                if (result.notice) qs.set("notice", result.notice);
                router.push(`/?${qs.toString()}`);
              } else {
                setMessage({ text: summary, tone: "ok" });
              }
              router.refresh();
              resolve(true);
              return;
            }
          }
          setProgress(null);
          baselineFpRef.current = supplyPlanDateFingerprints(prepared);
          setDirty(false);
          sync?.setDirty(false);
          setMessage({
            text: `변경 ${dates.length}일 반영 · 생성 ${createdTotal}건${
              removedTotal ? ` · 정리 ${removedTotal}` : ""
            }`,
            tone: "ok",
          });
          router.refresh();
          resolve(true);
        } catch (error) {
          setProgress(null);
          setMessage({
            text: error instanceof Error ? error.message.slice(0, 200) : "저장에 실패했습니다.",
            tone: "error",
          });
          resolve(false);
        }
      });
    });
  }

  useEffect(() => {
    if (!sync) return;
    sync.registerFlush(async () => {
      if (!dirty) return true;
      return runSave({ openDelivery: false });
    });
    return () => sync.registerFlush(null);
    // dirty/draft 변경 시 최신 flush 등록
    // eslint-disable-next-line react-hooks/exhaustive-deps -- register latest closure
  }, [sync, dirty, draft, boardDate]);

  if (!draft || !activeSheets.length) {
    return (
      <div className={panel ? "supply-plan-preview is-panel" : "supply-plan-preview"}>
        {!panel ? (
          <div className="supply-plan-preview-head">
            <div>
              <h2>일일 공급 계획</h2>
              <p>엑셀을 등록하면 시트 그대로 여기에 표시됩니다.</p>
            </div>
          </div>
        ) : null}
        <p className="supply-plan-preview-empty">
          아직 불러온 공급 계획이 없습니다. 위 <strong>새 납품 등록</strong> → <strong>일일 공급 계획</strong>으로
          엑셀을 올려 주세요.
        </p>
      </div>
    );
  }

  const progressPercent =
    progress && progress.total > 0 ? Math.round((progress.index / progress.total) * 100) : 0;
  const existingDates = current
    ? [
        ...new Set(
          current.rows.flatMap((row) =>
            row.flatMap((cell) => (cell.isoDate ? [cell.isoDate] : [])),
          ),
        ),
      ].sort()
    : listSupplyPlanDates(draft);

  return (
    <div className={panel ? "supply-plan-preview is-panel" : "supply-plan-preview"}>
      {!panel ? (
        <div className="supply-plan-preview-head">
          <div>
            <h2>일일 공급 계획</h2>
            <p>{supplyPlanMeta(draft)}</p>
          </div>
        </div>
      ) : null}

      <div className="supply-plan-toolbar">
        <div className="supply-plan-tabs" role="tablist" aria-label="공급 계획 시트">
          {activeSheets.map((sheet) => {
            const selected = (current?.name ?? "") === sheet.name;
            return (
              <button
                key={sheet.name}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? "supply-plan-tab is-active" : "supply-plan-tab"}
                onClick={() => setTab(sheet.name)}
              >
                {sheet.name}
              </button>
            );
          })}
        </div>
        <div className="supply-plan-toolbar-controls">
          <div className="supply-plan-toolbar-row">
            <div className="supply-plan-view-toggle" role="group" aria-label="보기 방식">
              <button
                type="button"
                className={viewMode === "work" ? "supply-plan-view-btn is-active" : "supply-plan-view-btn"}
                onClick={() => setViewMode("work")}
              >
                업무형
              </button>
              <button
                type="button"
                className={viewMode === "excel" ? "supply-plan-view-btn is-active" : "supply-plan-view-btn"}
                onClick={() => setViewMode("excel")}
              >
                원본 엑셀
              </button>
            </div>
            <div className="supply-plan-apply-actions">
              {retryFrom != null ? (
                <button
                  type="button"
                  className="dispatch-secondary-button"
                  onClick={() => void runSave({ fromIndex: retryFrom, openDelivery: true })}
                  disabled={pending}
                >
                  {pending ? "이어서 반영 중…" : `이어서 반영 (${retryFrom + 1}일부터)`}
                </button>
              ) : null}
              <button
                type="button"
                className="dispatch-primary-button"
                onClick={() => void runSave({ openDelivery: true })}
                disabled={pending}
              >
                {pending && progress
                  ? `${progress.index}/${progress.total}일 반영 중`
                  : pending
                    ? "반영 중…"
                    : dirty
                      ? "변경을 납품예상에 반영"
                      : "납품예상과 다시 맞추기"}
              </button>
            </div>
          </div>
          <div className="supply-plan-toolbar-row is-dates">
            <label className="supply-plan-date-add">
              <span>날짜 열 · {current?.name ?? "현재 시트"}</span>
              <input
                type="date"
                value={newDate}
                onChange={(event) => setNewDate(event.target.value)}
                list="supply-plan-existing-dates"
                aria-label="현재 시트에 추가하거나 뺄 공급 날짜"
              />
              <datalist id="supply-plan-existing-dates">
                {existingDates.map((date) => (
                  <option key={date} value={date}>
                    {formatSheetDate(date)}
                  </option>
                ))}
              </datalist>
              <button type="button" className="dispatch-secondary-button" onClick={handleAddDate} disabled={!newDate}>
                끼워 넣기
              </button>
              <button
                type="button"
                className="dispatch-delete-button"
                onClick={handleRemoveDate}
                disabled={!newDate || !existingDates.includes(newDate)}
              >
                빼기
              </button>
            </label>
          </div>
        </div>
      </div>

      {dirty && !pending ? (
        <p className="supply-plan-sync-banner" role="status">
          공급 계획이 바뀌었습니다. <strong>납품예상 일정표</strong> 탭으로 이동하면 자동으로 맞추고,
          여기서는 <strong>변경을 납품예상에 반영</strong>을 눌러도 됩니다.
        </p>
      ) : null}

      {progress ? (
        <div className="supply-plan-progress" aria-live="polite">
          <div className="supply-plan-progress-bar" style={{ width: `${progressPercent}%` }} />
          <p>
            {progress.index}/{progress.total}일 · {progress.date} 반영 중 ({progressPercent}%)
          </p>
        </div>
      ) : null}

      {message ? (
        <p
          className={
            message.tone === "error"
              ? "supply-plan-edit-message is-error"
              : "supply-plan-edit-message"
          }
        >
          {message.text}
        </p>
      ) : null}

      {viewMode === "work" ? (
        <>
          <div className="supply-plan-work-toolbar">
            <p className="supply-plan-edit-hint">
              기본은 <strong>업무형</strong>입니다. 공급 수량만 품목×날짜로 보여 줍니다. 원본 배치가 필요하면{" "}
              <strong>원본 엑셀</strong>로 바꾸세요.
            </p>
            <label className="supply-plan-filter">
              <input
                type="checkbox"
                checked={onlyWithQty}
                onChange={(event) => setOnlyWithQty(event.target.checked)}
              />
              수량 있는 행만
            </label>
          </div>
          {current ? (
            <SupplyPlanWorkTable
              dates={workView.dates}
              rows={visibleWorkRows}
              boardDate={boardDate}
              totalRowCount={workView.rows.length}
              onChange={updateCell}
            />
          ) : null}
        </>
      ) : (
        <>
          <p className="supply-plan-edit-hint">
            원본 엑셀 병합·열 너비를 그대로 보여 줍니다. 일상 수정은 <strong>업무형</strong>이 더 읽기 쉽습니다.
          </p>
          {current ? <SupplyPlanExcelTable sheet={current} onChange={updateCell} /> : null}
        </>
      )}
    </div>
  );
}

function SupplyPlanWorkTable({
  dates,
  rows,
  boardDate,
  totalRowCount,
  onChange,
}: {
  dates: string[];
  rows: ReturnType<typeof buildSupplyPlanWorkView>["rows"];
  boardDate?: string;
  totalRowCount: number;
  onChange: (rowIndex: number, colIndex: number, text: string) => void;
}) {
  if (!dates.length) {
    return (
      <p className="supply-plan-preview-empty">
        이 시트에서 날짜 열을 찾지 못했습니다. 원본 엑셀 보기에서 확인하거나 엑셀을 다시 올려 주세요.
      </p>
    );
  }

  if (!rows.length) {
    return (
      <p className="supply-plan-preview-empty">
        표시할 공급 행이 없습니다.
        {totalRowCount > 0 ? " 「수량 있는 행만」을 끄면 빈 행도 볼 수 있습니다." : ""}
      </p>
    );
  }

  return (
    <div className="supply-plan-work-wrap">
      <table className="supply-plan-work">
        <thead>
          <tr>
            <th className="supply-plan-work-sticky is-product">품목</th>
            <th className="supply-plan-work-sticky is-customer">거래처</th>
            {dates.map((date) => (
              <th
                key={date}
                className={
                  boardDate === date ? "supply-plan-work-date is-board-date" : "supply-plan-work-date"
                }
              >
                {formatSheetDate(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td className="supply-plan-work-sticky is-product">
                <strong>{row.product}</strong>
                {row.code ? <small>{row.code}</small> : null}
              </td>
              <td className="supply-plan-work-sticky is-customer">{row.customer || "—"}</td>
              {dates.map((date) => {
                const qty = row.quantities[date];
                if (!qty) {
                  return (
                    <td key={date} className="supply-plan-work-qty is-missing">
                      —
                    </td>
                  );
                }
                return (
                  <td
                    key={date}
                    className={
                      boardDate === date
                        ? "supply-plan-work-qty is-board-date"
                        : "supply-plan-work-qty"
                    }
                  >
                    <WorkQtyInput
                      text={qty.text}
                      label={`${row.product} ${formatSheetDate(date)} 공급`}
                      onChange={(text) => onChange(qty.rowIndex, qty.colIndex, text)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WorkQtyInput({
  text,
  label,
  onChange,
}: {
  text: string;
  label: string;
  onChange: (text: string) => void;
}) {
  const mounted = useSyncExternalStore(subscribeHydration, isHydrated, isServer);
  const [value, setValue] = useState(text);
  const [previousText, setPreviousText] = useState(text);
  if (previousText !== text) {
    setPreviousText(text);
    setValue(text);
  }

  if (!mounted) {
    return (
      <span className="supply-plan-work-input is-ssr-placeholder" aria-hidden>
        {text}
      </span>
    );
  }

  return (
    <input
      className={`supply-plan-work-input${value.trim() ? " has-value" : ""}`}
      inputMode="decimal"
      value={value}
      aria-label={label}
      onChange={(event) => {
        const next = event.target.value;
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function SupplyPlanExcelTable({
  sheet,
  onChange,
}: {
  sheet: SupplyPlanDisplaySheet;
  onChange: (rowIndex: number, colIndex: number, text: string) => void;
}) {
  return (
    <div className="supply-plan-sheet-wrap">
      <table className="supply-plan-sheet">
        <colgroup>
          {(sheet.colWidths?.length
            ? sheet.colWidths
            : (sheet.rows[0]?.map(() => 8.7) ?? [])
          ).map((width, index) => (
            <col key={index} style={{ width: excelWidthToPx(width, index) }} />
          ))}
        </colgroup>
        <tbody>
          {sheet.rows.map((row, rowIndex) => {
            const metric = rowMetricLabel(row);
            const rowClass =
              metric === "공급"
                ? "supply-plan-row is-supply-row"
                : metric === "소요량"
                  ? "supply-plan-row is-demand-row"
                  : metric
                    ? "supply-plan-row is-other-metric-row"
                    : "supply-plan-row";
            return (
              <tr key={rowIndex} className={rowClass} data-metric={metric || undefined}>
                {row.map((cell, colIndex) => {
                  if (cell.mergeSlave) return null;
                  return (
                    <SupplyPlanCell
                      key={`${sheet.name}-${rowIndex}-${colIndex}-${cell.isoDate ?? ""}`}
                      cell={cell}
                      colIndex={colIndex}
                      stickyCols={sheet.stickyCols ?? 0}
                      colWidths={sheet.colWidths}
                      row={row}
                      onChange={(text) => onChange(rowIndex, colIndex, text)}
                    />
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function rowMetricLabel(row: SupplyPlanDisplayCell[]): string {
  return (
    row
      .slice(0, 8)
      .map((cell) => cell.text.replace(/\s+/g, ""))
      .find((text) => /^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text)) ?? ""
  );
}

function excelWidthToPx(width: number, colIndex = 0): number {
  const w = Number.isFinite(width) && width > 0 ? width : 8.7;
  const min = colIndex === 0 ? 44 : colIndex < 5 ? 64 : 48;
  return Math.max(min, Math.round(w * 8 + 6));
}

function stickyLeftPx(
  colIndex: number,
  stickyCols: number,
  colWidths?: number[],
  row?: SupplyPlanDisplayCell[],
): number | undefined {
  if (colIndex >= stickyCols) return undefined;
  const stickyHasWideMerge = (row ?? [])
    .slice(0, stickyCols)
    .some((cell) => !cell.mergeSlave && (cell.colSpan ?? 1) > 1);
  if (stickyHasWideMerge) return undefined;
  let left = 0;
  for (let i = 0; i < colIndex; i++) {
    left += excelWidthToPx(colWidths?.[i] ?? 8.7, i);
  }
  return left;
}

function SupplyPlanCell({
  cell,
  colIndex,
  stickyCols,
  colWidths,
  row,
  onChange,
}: {
  cell: SupplyPlanDisplayCell;
  colIndex: number;
  stickyCols: number;
  colWidths?: number[];
  row: SupplyPlanDisplayCell[];
  onChange: (text: string) => void;
}) {
  const role = cell.role ? ` is-${cell.role}` : "";
  const empty = !cell.text ? " is-empty" : "";
  const isSupply = cell.role === "supply";
  const left = stickyLeftPx(colIndex, stickyCols, colWidths, row);
  const sticky = left != null;
  const multiline = cell.text.includes("\n") || cell.role === "title";
  const mounted = useSyncExternalStore(subscribeHydration, isHydrated, isServer);
  const [value, setValue] = useState(cell.text);
  const [previousText, setPreviousText] = useState(cell.text);
  if (previousText !== cell.text) {
    setPreviousText(cell.text);
    setValue(cell.text);
  }

  const ariaLabel =
    cell.role === "date"
      ? "날짜"
      : cell.role === "metric"
        ? "구분"
        : cell.role === "title"
          ? "시트 제목"
          : isSupply
            ? "공급 수량"
            : "공급 계획 칸";

  const className = `supply-plan-cell is-editable${role}${isSupply ? " is-supply" : ""}${
    sticky ? " is-sticky" : ""
  }${empty}`;

  return (
    <td
      className={className}
      rowSpan={cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
      colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
      style={sticky ? { left } : undefined}
    >
      {mounted ? (
        multiline ? (
          <textarea
            className={`supply-plan-cell-input is-multiline${isSupply ? " is-supply-input" : ""}`}
            rows={Math.min(4, Math.max(2, value.split("\n").length))}
            value={value}
            aria-label={ariaLabel}
            onChange={(event) => {
              const next = event.target.value;
              setValue(next);
              onChange(next);
            }}
          />
        ) : (
          <input
            className={`supply-plan-cell-input${isSupply ? " is-supply-input" : ""}`}
            inputMode={isSupply ? "decimal" : "text"}
            value={value}
            aria-label={ariaLabel}
            onChange={(event) => {
              const next = event.target.value;
              setValue(next);
              onChange(next);
            }}
          />
        )
      ) : (
        <span className="supply-plan-cell-input is-ssr-placeholder" aria-hidden>
          {cell.text}
        </span>
      )}
    </td>
  );
}
