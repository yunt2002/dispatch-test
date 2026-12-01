import { redirect } from "next/navigation";

/** 예전「배차 확정」메뉴 — 배차 관리의 확정·완료 탭으로 합침 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const q = new URLSearchParams();
  q.set("section", "board");
  for (const [key, value] of Object.entries(params)) {
    if (key === "section" || value == null || value === "") continue;
    q.set(key, value);
  }
  redirect(`/?${q.toString()}`);
}
