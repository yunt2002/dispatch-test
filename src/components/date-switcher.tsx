"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useSupplyPlanSync } from "@/components/supply-plan-sync";

export function DateSwitcher({
  value,
  basePath = "/",
  extraParams,
}: {
  dates?: string[];
  value: string;
  basePath?: string;
  extraParams?: Record<string, string>;
}) {
  const router = useRouter();
  const sync = useSupplyPlanSync();
  const id = useId();
  const [pending, setPending] = useState(false);

  async function go(next: string) {
    if (!next || next === value || pending) return;
    if (sync?.dirty) {
      setPending(true);
      try {
        const ok = await sync.flush();
        if (!ok) return;
      } finally {
        setPending(false);
      }
    }
    const path = basePath.endsWith("/") && basePath !== "/" ? basePath.slice(0, -1) : basePath;
    const q = new URLSearchParams();
    q.set("date", next);
    if (extraParams) {
      for (const [key, param] of Object.entries(extraParams)) {
        if (param) q.set(key, param);
      }
    }
    router.replace(`${path}?${q.toString()}`, { scroll: false });
  }

  return (
    <div className="date-switcher">
      <label className="date-switcher-label" htmlFor={`${id}-date`}>
        납품일
      </label>
      <div className="date-switcher-controls">
        <input
          id={`${id}-date`}
          className="date-switcher-input input"
          type="date"
          value={value}
          disabled={pending || sync?.pending}
          onChange={(event) => void go(event.target.value)}
        />
      </div>
    </div>
  );
}
