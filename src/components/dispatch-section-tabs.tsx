"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSupplyPlanSync } from "@/components/supply-plan-sync";

export type DispatchSection = "main" | "supply" | "delivery" | "board";

const TABS: { id: DispatchSection; label: string; sectionParam: string | null }[] = [
  { id: "main", label: "메인", sectionParam: null },
  { id: "supply", label: "일일 공급 계획", sectionParam: "supply" },
  { id: "delivery", label: "납품예상 일정표", sectionParam: "delivery" },
  { id: "board", label: "확정·완료", sectionParam: "board" },
];

function hrefFor(date: string, sectionParam: string | null, share?: string) {
  const q = new URLSearchParams();
  q.set("date", date);
  if (sectionParam) q.set("section", sectionParam);
  if (share) q.set("share", share);
  return `/?${q.toString()}`;
}

export function DispatchSectionTabs({
  date,
  section,
  share,
}: {
  date: string;
  section: DispatchSection;
  share?: string;
}) {
  const router = useRouter();
  const sync = useSupplyPlanSync();
  const [switching, setSwitching] = useState(false);

  async function go(next: DispatchSection, sectionParam: string | null) {
    if (next === section || switching) return;
    const target = hrefFor(date, sectionParam, share);
    if (section === "supply" && next !== "supply" && sync?.dirty) {
      setSwitching(true);
      try {
        const ok = await sync.flush();
        if (!ok) return;
      } finally {
        setSwitching(false);
      }
    }
    router.push(target);
  }

  return (
    <div className="dispatch-section-tabs" role="tablist" aria-label="배차 관리 화면">
      {TABS.map((tab) => {
        const selected = tab.id === section;
        const label =
          switching && section === "supply" && tab.id !== "supply"
            ? "반영 중…"
            : tab.label;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className={selected ? "dispatch-section-tab is-active" : "dispatch-section-tab"}
            disabled={switching || sync?.pending}
            onClick={() => void go(tab.id, tab.sectionParam)}
          >
            {label}
            {tab.id !== "supply" && section === "supply" && sync?.dirty ? " · 미반영" : ""}
          </button>
        );
      })}
    </div>
  );
}
