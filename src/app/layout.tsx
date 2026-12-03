import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app-shell";
import { isAccessGateEnabled } from "@/lib/access-auth";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "네오마그네틱 배차",
  description: "일정 등록 · 차량 추천",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const gateOn = isAccessGateEnabled();
  const openAccessWarning = process.env.VERCEL_ENV === "production" && !gateOn;
  return (
    <html lang="ko" className="h-full">
      <body className="min-h-full">
        <AppShell accessGateEnabled={gateOn} openAccessWarning={openAccessWarning}>
          {children}
        </AppShell>
      </body>
    </html>
  );
}
