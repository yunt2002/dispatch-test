"use client";

export function ExportMenu({ date }: { date: string }) {
  return (
    <details className="dispatch-export-menu">
      <summary className="dispatch-secondary-button dispatch-export-summary">내보내기</summary>
      <div className="dispatch-export-menu-panel" role="menu" aria-label="엑셀 내보내기">
        <a role="menuitem" href={`/api/schedule/trip-export?date=${encodeURIComponent(date)}`}>
          납품일정 (호차별·당일)
        </a>
        <a role="menuitem" href={`/api/schedule/export?date=${encodeURIComponent(date)}`}>
          이 달 (개정안 양식)
        </a>
        <a role="menuitem" href="/api/schedule/export?scope=all">
          전체 (개정안 양식)
        </a>
      </div>
    </details>
  );
}
