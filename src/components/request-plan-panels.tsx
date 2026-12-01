"use client";

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SupplyPlanSyncProvider, useSupplyPlanSync } from "@/components/supply-plan-sync";

export type RequestPlanTab = "supply" | "delivery" | "trip";

const TABS: { id: RequestPlanTab; label: string }[] = [
  { id: "supply", label: "일일 공급 계획" },
  { id: "delivery", label: "납품예상 일정표" },
  { id: "trip", label: "호차별 납품일정" },
];

function initialTab(defaultTab: RequestPlanTab, plan: string | null): RequestPlanTab {
  if (plan === "delivery" || plan === "trip" || plan === "supply") return plan;
  return defaultTab;
}

export function RequestPlanPanels({
  defaultTab = "supply",
  supply,
  delivery,
  trip,
  supplyMeta,
  deliveryMeta,
  tripMeta,
}: {
  defaultTab?: RequestPlanTab;
  supply: ReactNode;
  delivery: ReactNode;
  trip: ReactNode;
  supplyMeta?: string;
  deliveryMeta?: string;
  tripMeta?: string;
}) {
  return (
    <SupplyPlanSyncProvider>
      <RequestPlanPanelsInner
        defaultTab={defaultTab}
        supply={supply}
        delivery={delivery}
        trip={trip}
        supplyMeta={supplyMeta}
        deliveryMeta={deliveryMeta}
        tripMeta={tripMeta}
      />
    </SupplyPlanSyncProvider>
  );
}

function RequestPlanPanelsInner({
  defaultTab = "supply",
  supply,
  delivery,
  trip,
  supplyMeta,
  deliveryMeta,
  tripMeta,
}: {
  defaultTab?: RequestPlanTab;
  supply: ReactNode;
  delivery: ReactNode;
  trip: ReactNode;
  supplyMeta?: string;
  deliveryMeta?: string;
  tripMeta?: string;
}) {
  const searchParams = useSearchParams();
  const sync = useSupplyPlanSync();
  const [tab, setTab] = useState<RequestPlanTab>(() =>
    initialTab(defaultTab, searchParams.get("plan")),
  );
  const [switching, setSwitching] = useState(false);

  const meta =
    tab === "supply" ? supplyMeta : tab === "delivery" ? deliveryMeta : tripMeta;

  async function selectTab(next: RequestPlanTab) {
    if (next === tab || switching) return;
    if ((next === "delivery" || next === "trip") && sync?.dirty) {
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
    <section className="request-plan-panels" aria-label="계획·일정">
      <div className="request-plan-panels-head">
        <div>
          <h2>계획·일정</h2>
          {meta ? <p>{meta}</p> : null}
          {sync?.dirty ? (
            <p className="request-plan-sync-hint">
              공급 계획 미반영 · 납품예상/호차 탭으로 이동하면 자동 반영됩니다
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
                {switching && (item.id === "delivery" || item.id === "trip")
                  ? "반영 중…"
                  : item.label}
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
      <div
        className={tab === "trip" ? "request-plan-panel is-active" : "request-plan-panel"}
        role="tabpanel"
        hidden={tab !== "trip"}
      >
        {trip}
      </div>
    </section>
  );
}
