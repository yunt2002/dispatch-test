import { normalizeWholeCount } from "@/lib/format";

export type CharterSummaryEntry = {
  id: string;
  consolidateGroupId?: string | null;
  palletCount?: number | null;
  charterFare?: number | null;
  /** 선택·추천 차량이 용차인지 */
  isCharter: boolean;
};

export type CharterSummary = {
  /** 용차 품목 건수 */
  count: number;
  pallets: number;
  /** 운행(그룹) 단위 용차비 합계. 값이 하나도 없으면 0 */
  totalFare: number;
  /** 용차비가 하나도 없는 운행(그룹) 수 */
  missingFareCount: number;
  /** 용차비가 하나라도 입력된 운행(그룹) 수 */
  fareTripCount: number;
  /** 운행(그룹) 수 = consolidate 묶음 + 단독 건 */
  tripCount: number;
};

function fareValue(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return null;
  return Math.round(raw);
}

/**
 * 용차 품목을 운행 단위로 묶어 건수·PLT·용차비 합계를 만든다.
 * 같은 합차 그룹에 용차비가 행마다 반복돼도 최댓값 1회만 합산한다.
 */
export function summarizeCharterEntries(entries: CharterSummaryEntry[]): CharterSummary {
  const charter = entries.filter((entry) => entry.isCharter);
  const groups = new Map<string, CharterSummaryEntry[]>();

  for (const entry of charter) {
    const key = entry.consolidateGroupId?.trim() || `solo:${entry.id}`;
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }

  let pallets = 0;
  let totalFare = 0;
  let missingFareCount = 0;
  let fareTripCount = 0;

  for (const group of groups.values()) {
    pallets += group.reduce(
      (sum, entry) => sum + (normalizeWholeCount(entry.palletCount) ?? 0),
      0,
    );
    const fares = group
      .map((entry) => fareValue(entry.charterFare))
      .filter((fare): fare is number => fare != null);
    if (!fares.length) {
      missingFareCount += 1;
      continue;
    }
    totalFare += Math.max(...fares);
    fareTripCount += 1;
  }

  return {
    count: charter.length,
    pallets,
    totalFare,
    missingFareCount,
    fareTripCount,
    tripCount: groups.size,
  };
}
