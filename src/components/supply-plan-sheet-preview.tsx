"use client";

import { useEffect, useState, useTransition } from "react";
import { applyEditedSupplyPlan } from "@/app/schedule/register-excel-day";
import {
  addSupplyPlanDateColumn,
  hydrateSupplyPlanIsoDates,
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
  const [draft, setDraft] = useState<SupplyPlanDisplaySnapshot | null>(
    snapshot ? hydrateSupplyPlanIsoDates(snapshot) : null,
  );
  const [tab, setTab] = useState(() => {
    const sheets = snapshot?.sheets.filter((sheet) => !sheet.skipped) ?? [];
    return sheets[0]?.name ?? "";
  });
  const [newDate, setNewDate] = useState("");
  const [message, setMessage] = useState<string | null>(null);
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
                  ci !== colIndex ? cell : { ...cell, text, role: "supply", editable: true },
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
      setMessage(`${newDate} 열을 추가했습니다. 공급 수량을 입력한 뒤 저장하세요.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "날짜를 추가하지 못했습니다.");
    }
  }

  function handleSave() {
    if (!draft) return;
    setMessage(null);
    const form = new FormData();
    form.set("snapshot", JSON.stringify(draft));
    if (boardDate) form.set("date", boardDate);
    startTransition(async () => {
      try {
        // redirect()가 던지는 예외는 잡지 않는다. 잡으면 반영 중·Rendering이 멈춘다.
        await applyEditedSupplyPlan(form);
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "digest" in error &&
          String((error as { digest?: string }).digest ?? "").includes("NEXT_REDIRECT")
        ) {
          throw error;
        }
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
          <button
            type="button"
            className="dispatch-primary-button"
            onClick={handleSave}
            disabled={pending}
          >
            {pending ? "반영 중…" : "저장하고 납품예상 생성"}
          </button>
        </div>
      </div>

      {message ? <p className="supply-plan-edit-message">{message}</p> : null}
      <p className="supply-plan-edit-hint">
        초록 칸(공급) 수량을 수정하거나 날짜 열을 추가한 뒤 저장하면, 납품예상 일정표가 다시 만들어집니다.
      </p>

      {current ? (
        <div className="supply-plan-sheet-wrap">
          <table className="supply-plan-sheet">
            <tbody>
              {current.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, colIndex) => (
                    <SupplyPlanCell
                      key={colIndex}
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
  if (cell.editable || cell.role === "supply") {
    return (
      <td className={`supply-plan-cell is-supply is-editable${empty}`}>
        <input
          className="supply-plan-cell-input"
          inputMode="decimal"
          value={cell.text}
          aria-label="공급 수량"
          onChange={(event) => onChange(event.target.value)}
        />
      </td>
    );
  }
  return <td className={`supply-plan-cell${role}${empty}`}>{cell.text}</td>;
}
