"use client";

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SupplyPlanSyncProvider, useSupplyPlanSync } from "@/components/supply-plan-sync";

export type RequestPlanTab = "supply" | "delivery";

const TABS: { id: RequestPlanTab; label: string }[] = [
  { id: "supply", label: "일일 공급 계획" },
  { id: "delivery", label: "납품예상 일정표" },
];

function initialTab(defaultTab: RequestPlanTab, plan: string | null): RequestPlanTab {
  if (plan === "delivery" || plan === "supply") return plan;
  // 예전 ?plan=trip 북마크는 납품예상으로 보낸다(호차 일정은 아래 독립 섹션).
  return defaultTab === "delivery" ? "delivery" : "supply";
}

export function RequestPlanPanels({
  defaultTab = "supply",
  supply,
  delivery,
  supplyMeta,
  deliveryMeta,
}: {
  defaultTab?: RequestPlanTab;
  supply: ReactNode;
  delivery: ReactNode;
  supplyMeta?: string;
  deliveryMeta?: string;
}) {
  return (
    <SupplyPlanSyncProvider>
      <RequestPlanPanelsInner
        defaultTab={defaultTab}
        supply={supply}
        delivery={delivery}
        supplyMeta={supplyMeta}
        deliveryMeta={deliveryMeta}
      />
    </SupplyPlanSyncProvider>
  );
}

function RequestPlanPanelsInner({
  defaultTab = "supply",
  supply,
  delivery,
  supplyMeta,
  deliveryMeta,
}: {
  defaultTab?: RequestPlanTab;
  supply: ReactNode;
  delivery: ReactNode;
  supplyMeta?: string;
  deliveryMeta?: string;
}) {
  const searchParams = useSearchParams();
  const sync = useSupplyPlanSync();
  const [tab, setTab] = useState<RequestPlanTab>(() =>
    initialTab(defaultTab, searchParams.get("plan")),
  );
  const [switching, setSwitching] = useState(false);

  const meta = tab === "supply" ? supplyMeta : deliveryMeta;

  async function selectTab(next: RequestPlanTab) {
    if (next === tab || switching) return;
    if (next === "delivery" && sync?.dirty) {
      setSwitching(true);
      try {
        const ok = await sync.flush();
        if (!ok) return;
      } finally {
        setSwitching(false);
      }
    }
    setTab(next);
  }

  return (
    <section className="request-plan-panels" aria-label="공급·납품예상">
      <div className="request-plan-panels-head">
        <div>
          <h2>공급·납품예상</h2>
          {meta ? <p>{meta}</p> : null}
          {sync?.dirty ? (
            <p className="request-plan-sync-hint">
              공급 계획 미반영 · 납품예상 탭으로 이동하면 자동 반영됩니다
            </p>
          ) : null}
        </div>
        <div className="request-plan-tabs" role="tablist" aria-label="계획 보기 전환">
          {TABS.map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? "request-plan-tab is-active" : "request-plan-tab"}
                onClick={() => void selectTab(item.id)}
                disabled={switching || sync?.pending}
              >
                {switching && item.id === "delivery" ? "반영 중…" : item.label}
                {item.id === "delivery" && sync?.dirty ? " · 미반영" : ""}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={tab === "supply" ? "request-plan-panel is-active" : "request-plan-panel"}
        role="tabpanel"
        hidden={tab !== "supply"}
      >
        {supply}
      </div>
      <div
        className={tab === "delivery" ? "request-plan-panel is-active" : "request-plan-panel"}
        role="tabpanel"
        hidden={tab !== "delivery"}
      >
        {delivery}
      </div>
    </section>
  );
}
