"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  consolidateSchedules,
  confirmSchedules,
  deleteSchedules,
} from "@/app/schedule/actions";

type SelectionContextValue = {
  toggle: (ids: string[]) => void;
  isSelected: (id: string) => boolean;
};

const SelectionContext = createContext<SelectionContextValue | null>(null);

export function useScheduleSelection() {
  return useContext(SelectionContext);
}

export function ScheduleSelectionRoot({
  date,
  entryIds,
  confirmableEntryIds,
  dayDeletableCount,
  children,
  returnTo = "request",
  allowConfirm = true,
}: {
  date: string;
  entryIds: string[];
  confirmableEntryIds: string[];
  dayDeletableCount: number;
  children: ReactNode;
  returnTo?: "request" | "confirm";
  allowConfirm?: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  // 목록이 바뀌면 남은 id만 유효 — effect setState 없이 파생
  const selectedIds = useMemo(
    () => entryIds.filter((id) => selected.has(id)),
    [entryIds, selected],
  );
  const selectedCount = selectedIds.length;
  const selectedConfirmableIds = selectedIds.filter((id) => confirmableEntryIds.includes(id));
  const allSelected = entryIds.length > 0 && selectedCount === entryIds.length;

  const value = useMemo<SelectionContextValue>(
    () => ({
      toggle: (ids: string[]) => {
        setSelected((prev) => {
          const next = new Set(prev);
          const remove = ids.every((id) => next.has(id));
          for (const id of ids) { if (remove) next.delete(id); else next.add(id); }
          return next;
        });
      },
      isSelected: (id: string) => selected.has(id) && entryIds.includes(id),
    }),
    [selected, entryIds],
  );

  function selectAll() {
    setSelected(new Set(entryIds));
  }

  function clearSelection() {
    setSelected(new Set());
  }

  return (
    <SelectionContext.Provider value={value}>
      <div className="dispatch-board-stack">
        <div className="dispatch-bulk-bar" aria-label="납품 선택 삭제">
          <div className="dispatch-bulk-bar-left">
            <label className="dispatch-bulk-check">
              <input
                checked={allSelected}
                disabled={!entryIds.length}
                onChange={() => (allSelected ? clearSelection() : selectAll())}
                type="checkbox"
              />
              <span>전체 선택</span>
            </label>
            <span className="dispatch-bulk-count">
              {selectedCount > 0
                ? `${selectedCount}건 선택`
                : entryIds.length
                  ? `${date} · ${entryIds.length}건`
                  : "선택 가능한 납품 없음"}
            </span>
          </div>
          <div className="dispatch-bulk-bar-actions">
            {allowConfirm ? <form action={confirmSchedules} onSubmit={(event) => {
              if (!selectedConfirmableIds.length || !confirm(`선택한 신청 ${selectedConfirmableIds.length}건을 배차 확정할까요? 확인 사항과 차량을 먼저 검토하세요.`)) event.preventDefault();
            }}>
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="returnTo" value={returnTo} />
              {selectedConfirmableIds.map((id) => <input key={id} type="hidden" name="ids" value={id} />)}
              <button className="dispatch-primary-button" disabled={!selectedConfirmableIds.length} type="submit">선택 배차 확정{selectedConfirmableIds.length ? ` (${selectedConfirmableIds.length})` : ""}</button>
            </form> : null}
            {selectedCount > 0 ? (
              <button
                className="dispatch-secondary-button"
                onClick={clearSelection}
                type="button"
              >
                선택 해제
              </button>
            ) : null}
            <form
              action={consolidateSchedules}
              onSubmit={(event) => {
                if (selectedCount < 2) {
                  event.preventDefault();
                  return;
                }
                if (
                  !confirm(
                    `선택한 ${selectedCount}건을 한 대(합차)로 묶을까요?\nPLT를 합산해 같은 차량·방문 순서로 맞춥니다.`,
                  )
                ) {
                  event.preventDefault();
                }
              }}
            >
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="returnTo" value={returnTo} />
              {selectedIds.map((id) => (
                <input key={id} type="hidden" name="ids" value={id} />
              ))}
              <button
                className="dispatch-primary-button"
                disabled={selectedCount < 2}
                type="submit"
              >
                합차{selectedCount >= 2 ? ` (${selectedCount})` : ""}
              </button>
            </form>
            <form
              action={deleteSchedules}
              onSubmit={(event) => {
                if (selectedCount === 0) {
                  event.preventDefault();
                  return;
                }
                if (!confirm(`선택한 신청·확정 일정 ${selectedCount}건을 삭제할까요? 완료·취소 이력은 유지됩니다.`)) {
                  event.preventDefault();
                }
              }}
            >
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <input type="hidden" name="scope" value="selected" />
              {selectedIds.map((id) => (
                <input key={id} type="hidden" name="ids" value={id} />
              ))}
              <button
                className="dispatch-delete-button"
                disabled={selectedCount === 0}
                type="submit"
              >
                선택 삭제{selectedCount > 0 ? ` (${selectedCount})` : ""}
              </button>
            </form>
            <form
              action={deleteSchedules}
              onSubmit={(event) => {
                if (!dayDeletableCount) {
                  event.preventDefault();
                  return;
                }
                if (
                  !confirm(
                    `${date} 신청·확정 일정 ${dayDeletableCount}건을 삭제할까요? 완료·취소 이력은 유지되며 삭제한 일정은 되돌릴 수 없습니다.`,
                  )
                ) {
                  event.preventDefault();
                }
              }}
            >
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <input type="hidden" name="scope" value="day" />
              <button
                className="dispatch-delete-button"
                disabled={!dayDeletableCount}
                type="submit"
              >
                이 날짜 신청·확정 삭제
              </button>
            </form>
          </div>
        </div>
        {children}
      </div>
    </SelectionContext.Provider>
  );
}

export function DaySchedulesDeleteForm({
  date,
  returnTo = "request",
  dayDeletableCount,
}: {
  date: string;
  returnTo?: "main" | "request" | "confirm";
  dayDeletableCount: number;
}) {
  return (
    <form
      action={deleteSchedules}
      className="dispatch-request-day-delete"
      onSubmit={(event) => {
        if (!dayDeletableCount) {
          event.preventDefault();
          return;
        }
        if (
          !confirm(
            `${date} 신청·확정 일정 ${dayDeletableCount}건을 삭제할까요? 완료·취소 이력은 유지되며 삭제한 일정은 되돌릴 수 없습니다.`,
          )
        ) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <input type="hidden" name="scope" value="day" />
      <button className="dispatch-delete-button" disabled={!dayDeletableCount} type="submit">
        이 날짜 신청·확정 삭제{dayDeletableCount > 0 ? ` (${dayDeletableCount})` : ""}
      </button>
    </form>
  );
}

export function ScheduleSelectCheckbox({ id, ids }: { id: string; ids?: string[] }) {
  const ctx = useScheduleSelection();
  if (!ctx) return null;
  const selectedIds = ids ?? [id];
  const checked = selectedIds.every((item) => ctx.isSelected(item));

  return (
    <label
      className={`dispatch-job-check${checked ? " is-checked" : ""}`}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        aria-label="납품 선택"
        checked={checked}
        onChange={() => ctx.toggle(selectedIds)}
        type="checkbox"
      />
    </label>
  );
}
