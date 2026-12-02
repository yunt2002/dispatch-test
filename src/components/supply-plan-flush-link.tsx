"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useSupplyPlanSync } from "@/components/supply-plan-sync";

/** 공급 계획 미반영 변경이 있으면 저장한 뒤 이동한다. */
export function SupplyPlanFlushLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const sync = useSupplyPlanSync();
  const [busy, setBusy] = useState(false);

  async function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!sync?.dirty || busy) return;
    event.preventDefault();
    setBusy(true);
    try {
      const ok = await sync.flush();
      if (!ok) return;
      router.push(href);
    } finally {
      setBusy(false);
    }
  }

  return (
    <a
      href={href}
      className={className}
      aria-disabled={busy || undefined}
      onClick={(event) => void onClick(event)}
    >
      {busy ? "반영 중…" : children}
      {!busy && sync?.dirty ? " · 미반영" : ""}
    </a>
  );
}
