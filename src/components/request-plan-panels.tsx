"use client";

import { useState, type ReactNode } from "react";

export type RequestPlanTab = "supply" | "delivery" | "trip";

const TABS: { id: RequestPlanTab; label: string }[] = [
  { id: "supply", label: "일일 공급 계획" },
  { id: "delivery", label: "납품예상 일정표" },
  { id: "trip", label: "호차별 납품일정" },
];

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
  const [tab, setTab] = useState<RequestPlanTab>(defaultTab);
  const meta =
    tab === "supply" ? supplyMeta : tab === "delivery" ? deliveryMeta : tripMeta;

  return (
    <section className="request-plan-panels" aria-label="계획·일정">
      <div className="request-plan-panels-head">
        <div>
          <h2>계획·일정</h2>
          {meta ? <p>{meta}</p> : null}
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
                onClick={() => setTab(item.id)}
              >
                {item.label}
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
