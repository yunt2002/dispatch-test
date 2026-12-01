"use client";

import { useRouter } from "next/navigation";
import { useId } from "react";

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
  const id = useId();

  function go(next: string) {
    if (!next) return;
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
          onChange={(event) => go(event.target.value)}
        />
      </div>
    </div>
  );
}
