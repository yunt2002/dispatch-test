import { redirect } from "next/navigation";

/** 일상 배차에서 지도는 쓰지 않음 — 예전 링크는 홈으로 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const params = await searchParams;
  const q = new URLSearchParams();
  if (params.date) q.set("date", params.date);
  const qs = q.toString();
  redirect(qs ? `/?${qs}` : "/");
}
