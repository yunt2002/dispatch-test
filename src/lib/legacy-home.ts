import { redirect } from "next/navigation";

/**
 * 예전 ERP 셸(`/customers`, `/shipments`, `/dispatch`, `/routes` 등) 북마크용.
 * 본체 일정은 ScheduleEntry + 홈/`/plan` 등록 경로만 사용한다.
 */
export function redirectLegacyToHome(date?: string): never {
  redirect(date ? `/?date=${encodeURIComponent(date)}` : "/");
}
