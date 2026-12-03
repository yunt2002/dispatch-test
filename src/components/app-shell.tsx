"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { logoutAccess } from "@/app/login/actions";
import { ensureSupplyPlanSaved } from "@/components/supply-plan-sync";

const DAILY = [
  { href: "/help", label: "사용설명서", match: (p: string, _q?: URLSearchParams) => p.startsWith("/help") },
  {
    href: "/",
    label: "기간 공유",
    match: (p: string, q?: URLSearchParams) => (p === "/" || p.startsWith("/confirm")) && q?.get("share") === "period",
    share: "period" as const,
  },
  {
    href: "/",
    label: "배차 관리",
    match: (p: string, q?: URLSearchParams) =>
      (p === "/" || p.startsWith("/confirm")) && q?.get("share") !== "period",
  },
];

const SETTINGS = [
  {
    href: "/simulation",
    label: "AI 배차 시뮬레이션",
    match: (p: string) => p === "/simulation" || p.startsWith("/simulation/"),
  },
  { href: "/settings", label: "배차 기준", match: (p: string) => p.startsWith("/settings") },
  { href: "/products", label: "상품", match: (p: string) => p.startsWith("/products") },
  { href: "/plan", label: "처음 가져오기", match: (p: string) => p.startsWith("/plan") },
  { href: "/vehicles", label: "차량", match: (p: string) => p.startsWith("/vehicles") },
  { href: "/regions", label: "지역", match: (p: string) => p.startsWith("/regions") },
];

async function navigateWithSupplyFlush(
  event: MouseEvent<HTMLAnchorElement>,
  href: string,
  router: ReturnType<typeof useRouter>,
) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
    return;
  }
  event.preventDefault();
  const ok = await ensureSupplyPlanSaved();
  if (!ok) return;
  router.push(href);
}

function NavLinks({
  items,
  pathname,
  searchParams,
  date,
  router,
}: {
  items: {
    href: string;
    label: string;
    match: (path: string, q?: URLSearchParams) => boolean;
    share?: "period";
  }[];
  pathname: string;
  searchParams: URLSearchParams;
  date?: string;
  router: ReturnType<typeof useRouter>;
}) {
  return (
    <>
      {items.map((item) => {
        const active = item.match(pathname, searchParams);
        const params = new URLSearchParams();
        if (date && (item.href === "/" || item.href === "/simulation" || item.share)) {
          params.set("date", date);
        }
        if (item.share) params.set("share", item.share);
        const qs = params.toString();
        const href =
          item.href === "/" || item.href === "/simulation"
            ? qs
              ? `${item.href}?${qs}`
              : item.href
            : item.href;
        return (
          <Link
            key={`${item.label}:${item.href}:${item.share ?? ""}`}
            href={href}
            className={`nav-link ${active ? "nav-link-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={(event) => void navigateWithSupplyFlush(event, href, router)}
          >
            {item.label}
          </Link>
        );
      })}
    </>
  );
}

export function AppShell({
  children,
  accessGateEnabled = false,
  openAccessWarning = false,
}: {
  children: React.ReactNode;
  accessGateEnabled?: boolean;
  /** Production에서 게이트 env가 비어 있을 때 상단 안내 */
  openAccessWarning?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const selectedDate = searchParams.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : undefined;
  const settingsActive = SETTINGS.some((item) => item.match(pathname));
  const [settingsOpen, setSettingsOpen] = useState(settingsActive);
  const [hideOpenAccess, setHideOpenAccess] = useState(false);
  const isLogin = pathname === "/login";
  const homeHref = date ? `/?date=${encodeURIComponent(date)}` : "/";

  if (isLogin) {
    return <div className="app-shell app-shell-login"><main className="app-main">{children}</main></div>;
  }

  return (
    <div className="app-shell">
      {openAccessWarning && !hideOpenAccess ? (
        <div className="app-open-access-banner" role="status">
          <p>
            이 배포는 공유 비밀번호 게이트가 꺼져 있습니다. Vercel Environment Variables에{" "}
            <code>APP_ACCESS_PASSWORD</code>와 <code>APP_SESSION_SECRET</code>을 넣고 재배포하세요.
          </p>
          <button type="button" className="dispatch-secondary-button" onClick={() => setHideOpenAccess(true)}>
            닫기
          </button>
        </div>
      ) : null}
      <header className="app-topbar">
        <Link
          className="app-brand"
          href={homeHref}
          onClick={(event) => void navigateWithSupplyFlush(event, homeHref, router)}
        >
          <span className="app-brand-mark" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="" src="/brand/neo-logo.png?v=4" width={42} height={42} />
          </span>
          <span>
            <strong>Dispatch System</strong>
            <small>네오마그네틱 · 당일 운영</small>
          </span>
        </Link>
        <nav className="app-nav" aria-label="주 메뉴">
          <NavLinks
            items={DAILY}
            pathname={pathname}
            searchParams={searchParams}
            date={date}
            router={router}
          />
          <details className="nav-settings" open={settingsOpen || settingsActive}>
            <summary
              className={`nav-settings-summary${settingsActive ? " nav-link-active" : ""}`}
              onClick={(event) => {
                event.preventDefault();
                setSettingsOpen((open) => !open);
              }}
            >
              설정
            </summary>
            <div className="nav-settings-menu">
              <NavLinks
                items={SETTINGS}
                pathname={pathname}
                searchParams={searchParams}
                date={date}
                router={router}
              />
            </div>
          </details>
          {accessGateEnabled ? (
            <form action={logoutAccess}>
              <button className="nav-link nav-logout" type="submit">
                나가기
              </button>
            </form>
          ) : null}
        </nav>
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}
