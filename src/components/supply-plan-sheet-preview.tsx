"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applyEditedSupplyPlanDay } from "@/app/schedule/register-excel-day";
import {
  addSupplyPlanDateColumn,
  hydrateSupplyPlanIsoDates,
  listSupplyPlanDatesWithQty,
  patchSupplyPlanCell,
  refreshSupplyPlanDates,
  supplyPlanMeta,
  type SupplyPlanDisplayCell,
  type SupplyPlanDisplaySnapshot,
} from "@/lib/supply-plan-display";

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
  const [draft, setDraft] = useState<SupplyPlanDisplaySnapshot | null>(
    snapshot ? hydrateSupplyPlanIsoDates(snapshot) : null,
  );
  const [tab, setTab] = useState(() => {
    const sheets = snapshot?.sheets.filter((sheet) => !sheet.skipped) ?? [];
    return sheets[0]?.name ?? "";
  });
  const [newDate, setNewDate] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    index: number;
    total: number;
    date: string;
  } | null>(null);
  const [retryFrom, setRetryFrom] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const snapshotKey = snapshot?.savedAt ?? "";

  useEffect(() => {
    setDraft(snapshot ? hydrateSupplyPlanIsoDates(snapshot) : null);
    const sheets = snapshot?.sheets.filter((sheet) => !sheet.skipped) ?? [];
    setTab((current) => (sheets.some((sheet) => sheet.name === current) ? current : sheets[0]?.name ?? ""));
    // savedAt이 바뀔 때만 서버 스냅샷으로 덮어쓴다 (매 렌더 객체 참조로 루프 방지)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshotKey
  }, [snapshotKey]);

  const activeSheets = draft?.sheets.filter((sheet) => !sheet.skipped) ?? [];
  const current =
    activeSheets.find((sheet) => sheet.name === tab) ?? activeSheets[0] ?? null;

  function updateCell(rowIndex: number, colIndex: number, text: string) {
    if (!draft || !current) return;
    setMessage(null);
    const yearHint = Number((draft.dateFrom || draft.dateTo || "").slice(0, 4)) || undefined;
    setDraft({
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
    if (!draft || !newDate) return;
    try {
      setDraft(addSupplyPlanDateColumn(draft, newDate));
      setNewDate("");
      setMessage(`${newDate} 열을 추가했습니다. 필요한 칸을 수정한 뒤 저장하세요.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "날짜를 추가하지 못했습니다.");
    }
  }

  function handleSave(fromIndex = 0) {
    if (!draft) return;
    setMessage(null);
    setRetryFrom(null);

    const prepared = refreshSupplyPlanDates(
      hydrateSupplyPlanIsoDates({
        ...draft,
        savedAt: new Date().toISOString(),
        fileName: draft.fileName || "일일 공급 계획(수정)",
      }),
    );

    const dates = listSupplyPlanDatesWithQty(prepared);
    if (!dates.length) {
      setMessage("유효한 공급 수량이 없습니다. 초록 칸을 확인하거나 엑셀을 다시 올려 주세요.");
      return;
    }

    if (fromIndex < 0 || fromIndex >= dates.length) {
      setMessage("이어서 저장할 위치가 올바르지 않습니다.");
      return;
    }

    setDraft(prepared);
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

          const result = await applyEditedSupplyPlanDay(form);
          if (!result.ok) {
            setProgress(null);
            setRetryFrom(result.index ?? index);
            setMessage(
              `${result.error}${
                result.completedBefore
                  ? ` · 이미 ${result.completedBefore}일 반영됨. 「이어서 저장」으로 남은 날짜만 다시 넣을 수 있습니다.`
                  : ""
              }`,
            );
            return;
          }
          createdTotal += result.created;
          removedTotal += result.removed;
          if (result.done) {
            setProgress(null);
            const qs = new URLSearchParams();
            qs.set("date", result.focusDate);
            qs.set("ok", result.message || `${dates.length}일 공급계획 ${createdTotal}건 반영`);
            if (result.excelRetry) qs.set("excelRetry", result.excelRetry);
            if (result.notice) qs.set("notice", result.notice);
            router.push(`/?${qs.toString()}`);
            router.refresh();
            return;
          }
        }
        setProgress(null);
        setMessage(
          `${dates.length}일 반영 · 생성 ${createdTotal}건${removedTotal ? ` · 덮어씀 ${removedTotal}` : ""}`,
        );
        router.refresh();
      } catch (error) {
        setProgress(null);
        setMessage(error instanceof Error ? error.message.slice(0, 200) : "저장에 실패했습니다.");
      }
    });
  }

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
        <div className="supply-plan-edit-actions">
          <label className="supply-plan-date-add">
            <span>날짜 열</span>
            <input
              type="date"
              value={newDate}
              onChange={(event) => setNewDate(event.target.value)}
            />
            <button type="button" className="dispatch-secondary-button" onClick={handleAddDate} disabled={!newDate}>
              추가
            </button>
          </label>
          {retryFrom != null ? (
            <button
              type="button"
              className="dispatch-secondary-button"
              onClick={() => handleSave(retryFrom)}
              disabled={pending}
            >
              {pending ? "이어서 저장 중…" : `이어서 저장 (${retryFrom + 1}일부터)`}
            </button>
          ) : null}
          <button
            type="button"
            className="dispatch-primary-button"
            onClick={() => handleSave(0)}
            disabled={pending}
          >
            {pending && progress
              ? `${progress.index}/${progress.total}일 반영 중`
              : pending
                ? "반영 중…"
                : "저장하고 납품예상 생성"}
          </button>
        </div>
      </div>

      {progress ? (
        <div className="supply-plan-progress" aria-live="polite">
          <div className="supply-plan-progress-bar" style={{ width: `${progressPercent}%` }} />
          <p>
            {progress.index}/{progress.total}일 · {progress.date} 반영 중 ({progressPercent}%)
          </p>
        </div>
      ) : null}

      {message ? <p className="supply-plan-edit-message">{message}</p> : null}
      <p className="supply-plan-edit-hint">
        엑셀 시트를 그대로 두고 칸을 자유롭게 고칠 수 있습니다. 초록 칸은 <strong>공급</strong> 수량이고, 저장하면
        그 기준으로 납품예상 일정표가 만들어집니다. 날짜가 이상하면 엑셀을 다시 올려 주세요.
      </p>

      {current ? (
        <div className="supply-plan-sheet-wrap">
          <table className="supply-plan-sheet">
            <tbody>
              {current.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, colIndex) => (
                    <SupplyPlanCell
                      key={`${current.name}-${rowIndex}-${colIndex}-${cell.isoDate ?? ""}`}
                      cell={cell}
                      onChange={(text) => updateCell(rowIndex, colIndex, text)}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function SupplyPlanCell({
  cell,
  onChange,
}: {
  cell: SupplyPlanDisplayCell;
  onChange: (text: string) => void;
}) {
  const role = cell.role ? ` is-${cell.role}` : "";
  const empty = !cell.text ? " is-empty" : "";
  const isSupply = cell.role === "supply";
  const [mounted, setMounted] = useState(false);
  const [value, setValue] = useState(cell.text);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setValue(cell.text);
  }, [cell.text]);

  const ariaLabel =
    cell.role === "date" ? "날짜" : cell.role === "metric" ? "구분" : isSupply ? "공급 수량" : "공급 계획 칸";

  return (
    <td className={`supply-plan-cell is-editable${role}${isSupply ? " is-supply" : ""}${empty}`}>
      {mounted ? (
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
      ) : (
        <span className="supply-plan-cell-input is-ssr-placeholder" aria-hidden>
          {cell.text}
        </span>
      )}
    </td>
  );
}
