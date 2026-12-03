import "server-only";

import { matchDeliveryCustomer } from "@/lib/delivery-customers";
import { consolidateEntries } from "@/lib/consolidate";
import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { externalTransport } from "@/lib/external-transport";
import { parseJson } from "@/lib/format";
import { prisma } from "@/lib/prisma";

/** 전라도 고정 1set: BMC + 코아오토모티브 (DELIVERY_ROUTE_SEQUENCES.localJeolla J2). */
const FORCED_SET_CUSTOMER_IDS = ["bmc", "corea-auto"] as const;
const FORCED_SET = new Set<string>(FORCED_SET_CUSTOMER_IDS);

function customerIdOf(name: string | null | undefined): string | null {
  return matchDeliveryCustomer(name)?.id ?? null;
}

/**
 * 당일 신청(PLANNED) 중 BMC·코아오토가 함께 있으면 한 합차로 묶는다.
 * - 이미 같은 그룹이면 건너뛴다.
 * - 둘 중 하나가 한온 등 다른 업체와 이미 합차면 건드리지 않는다(타 업체 흡수 방지).
 * - 엑셀/공급 재반영 시 다시 묶일 수 있다(강제 1set).
 */
export async function autoConsolidateForcedRouteSets(date: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const entries = await prisma.scheduleEntry.findMany({
    where: { deliveryDate: date, status: "PLANNED" },
    select: {
      id: true,
      customerName: true,
      consolidateGroupId: true,
      selectedVehicleJson: true,
      recommendedVehicleJson: true,
    },
  });

  const byForcedId = new Map<string, typeof entries>();
  for (const entry of entries) {
    const customerId = customerIdOf(entry.customerName);
    if (!customerId || !FORCED_SET.has(customerId)) continue;
    const vehicleId =
      parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null)?.vehicleTypeId ??
      parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null)?.vehicleTypeId ??
      null;
    if (externalTransport(vehicleId)) continue;
    const bucket = byForcedId.get(customerId) ?? [];
    bucket.push(entry);
    byForcedId.set(customerId, bucket);
  }

  if (![...FORCED_SET_CUSTOMER_IDS].every((id) => (byForcedId.get(id)?.length ?? 0) > 0)) {
    return null;
  }

  const members = FORCED_SET_CUSTOMER_IDS.flatMap((id) => byForcedId.get(id) ?? []);
  const groupIds = [...new Set(members.map((entry) => entry.consolidateGroupId).filter(Boolean))];
  if (groupIds.length === 1 && members.every((entry) => entry.consolidateGroupId === groupIds[0])) {
    return null;
  }

  // BMC/코아 그룹에 타 업체가 섞여 있으면 강제 합차하지 않는다.
  for (const groupId of groupIds) {
    const siblings = entries.filter((entry) => entry.consolidateGroupId === groupId);
    if (siblings.some((entry) => {
      const id = customerIdOf(entry.customerName);
      return !id || !FORCED_SET.has(id);
    })) {
      return null;
    }
  }

  const result = await consolidateEntries({
    ids: members.map((entry) => entry.id),
    date,
    expandGroups: false,
  });
  return "ok" in result ? result.ok : null;
}
