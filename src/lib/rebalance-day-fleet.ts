import "server-only";

import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { recommendForQuantity } from "@/lib/dispatch-group";
import type { RegionLookup } from "@/lib/delivery-excel";
import { capacityUnits } from "@/lib/consolidate";
import { parseJson } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { getDispatchSettings } from "@/lib/settings";
import { externalTransport } from "@/lib/external-transport";
import { findCustomProduct } from "@/lib/custom-product";
import { loadCustomProducts } from "@/lib/custom-product-server";
import { explicitScheduleVehicleReason } from "@/lib/schedule-vehicle-source";

async function loadRegions(): Promise<RegionLookup> {
  const regions = await prisma.regionMaster.findMany();
  return new Map(
    regions.map((region) => [
      region.locationName,
      {
        regionType: region.regionType,
        preferredVehicleTypeId: region.preferredVehicleTypeId,
      },
    ]),
  );
}

/**
 * 당일 PLANNED 일정을 다시 보며 1·2호 잔여가 없으면 3호·스타리아로 넘긴다.
 * 큰 PLT 건을 먼저 1·2호에 앉히고, 남는 작은 건이 긴급차로 넘어가게 한다.
 * 확정·수동 선택·엑셀/AI 지정·합차 그룹은 차량을 유지하고 잔여만 차감한다.
 */
export async function rebalanceDayFleet(deliveryDate: string): Promise<number> {
  const [vehicles, regions, settings, entriesRaw, customProducts] = await Promise.all([
    prisma.vehicleType.findMany({ where: { isActive: true } }),
    loadRegions(),
    getDispatchSettings(),
    prisma.scheduleEntry.findMany({
      where: {
        deliveryDate,
        status: { in: ["PLANNED", "CONFIRMED"] },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    loadCustomProducts(),
  ]);

  const entries = [...entriesRaw].sort((a, b) => {
    const au = capacityUnits(a.palletCount, a.boxCount);
    const bu = capacityUnits(b.palletCount, b.boxCount);
    if (au !== bu) return bu - au;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  const remaining: Record<string, number> = {};
  for (const vehicle of vehicles) {
    remaining[vehicle.id] = vehicle.maxPallet ?? 0;
  }

  let changed = 0;
  const lockedGroups = new Set<string>();

  for (const entry of entries) {
    const oldRec = parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
    const oldSel = parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null);
    if (externalTransport(oldSel?.vehicleTypeId)) continue;
    const manual = Boolean(
      oldSel && (!oldRec || oldSel.vehicleTypeId !== oldRec.vehicleTypeId),
    );
    const confirmed = entry.status === "CONFIRMED";

    // 합차 그룹: 차량 유지, 그룹 PLT를 한 번에 차감
    if (entry.consolidateGroupId) {
      if (lockedGroups.has(entry.consolidateGroupId)) continue;
      lockedGroups.add(entry.consolidateGroupId);
      const group = entries.filter((e) => e.consolidateGroupId === entry.consolidateGroupId);
      const sel =
        parseJson<VehicleRecommendation | null>(group[0]?.selectedVehicleJson ?? null, null) ??
        oldSel;
      if (sel) {
        const used = group.reduce(
          (sum, e) => sum + capacityUnits(e.palletCount, e.boxCount),
          0,
        );
        if (used > 0) {
          remaining[sel.vehicleTypeId] = Math.max(
            0,
            (remaining[sel.vehicleTypeId] ?? 0) - used,
          );
        }
      }
      continue;
    }

    // 확정은 차량 JSON이 비어 있어도 재배정하지 않는다(물류 미인식 등으로 비워진 경우 포함).
    if (confirmed || ((manual || explicitScheduleVehicleReason(entry)) && oldSel)) {
      if (oldSel) {
        const used = capacityUnits(entry.palletCount, entry.boxCount);
        if (used > 0) {
          remaining[oldSel.vehicleTypeId] = Math.max(
            0,
            (remaining[oldSel.vehicleTypeId] ?? 0) - used,
          );
        }
      }
      continue;
    }

    const result = recommendForQuantity({
      customProduct: findCustomProduct(customProducts, entry.productName),
      locationName: entry.locationName,
      customerName: entry.customerName,
      boxCount: entry.boxCount,
      palletCount: entry.palletCount,
      productCode: entry.productCode,
      productName: entry.productName,
      vehicles,
      regions,
      kgPerPallet: settings.kgPerPallet,
      remainingByVehicleId: { ...remaining },
    });

    const nextPallet = entry.palletCount;
    const nextRec = result.recommended;
    const used = capacityUnits(nextPallet, entry.boxCount);

    if (nextRec && used > 0) {
      remaining[nextRec.vehicleTypeId] = Math.max(
        0,
        (remaining[nextRec.vehicleTypeId] ?? 0) - used,
      );
    }

    const sameVehicle = oldSel?.vehicleTypeId === nextRec?.vehicleTypeId;
    const sameRecCount = oldRec?.vehicleCount === nextRec?.vehicleCount;
    const samePallet = entry.palletCount === nextPallet;
    if (sameVehicle && sameRecCount && samePallet) continue;

    const logisticsWarnings = parseJson<string[]>(entry.warningsJson, [])
      .filter((warning) => warning.startsWith("물류 「"));
    const update = await prisma.scheduleEntry.updateMany({
      where: { id: entry.id, status: entry.status, updatedAt: entry.updatedAt },
      data: {
        palletCount: nextPallet,
        recommendedVehicleJson: nextRec ? JSON.stringify(nextRec) : null,
        selectedVehicleJson: nextRec ? JSON.stringify(nextRec) : null,
        recommendationReason: result.reasonLines.join("\n"),
        warningsJson: JSON.stringify([...result.warnings, ...logisticsWarnings]),
        logistics: nextRec?.vehicleName ?? entry.logistics,
      },
    });
    changed += update.count;
  }

  return changed;
}
