"use client";

import { useEffect, useState } from "react";
import { ScheduleRegisterPanel } from "@/components/schedule-register-panel";

export function ScheduleRegisterDialog({ date }: { date: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  return (
    <>
      <button className="dispatch-primary-button" onClick={() => setOpen(true)} type="button">
        <span aria-hidden="true">＋</span> 새 납품 등록
      </button>
      {open ? (
        <div
          className="dispatch-modal-backdrop"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setOpen(false);
          }}
          role="presentation"
        >
          <section
            aria-labelledby="schedule-register-title"
            aria-modal="true"
            className="dispatch-modal"
            role="dialog"
          >
            <div className="dispatch-modal-head">
              <div>
                <h2 id="schedule-register-title">새 납품 등록</h2>
                <p>
                  일일 공급 계획 또는 납품예상 일정표 엑셀로 등록합니다. 기본은 지금 보드 날짜(
                  {date})만 넣습니다.
                </p>
              </div>
              <button
                aria-label="닫기"
                className="dispatch-modal-close"
                onClick={() => setOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>
            <ScheduleRegisterPanel
              active={open}
              date={date}
              defaultDateScope="day"
              defaultMode="supply"
              onCancel={() => setOpen(false)}
              variant="dialog"
            />
          </section>
        </div>
      ) : null}
    </>
  );
}
