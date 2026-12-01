import { PrismaClient } from "@prisma/client";
import { recommendForQuantity } from "../src/lib/dispatch-group";
import { getDispatchSettings } from "../src/lib/settings";
import { parseJson } from "../src/lib/format";
import type { VehicleRecommendation } from "../src/lib/dispatch-group";

const p = new PrismaClient();

function capacityUnits(pallet: number | null | undefined, boxCount: number | null | undefined) {
  if (pallet != null && pallet > 0) return pallet;
  if (boxCount != null && boxCount > 0) return 1;
  return 0;
}

async function main() {
  const dates = await p.scheduleEntry.findMany({
    distinct: ["deliveryDate"],
    select: { deliveryDate: true },
    orderBy: { deliveryDate: "desc" },
    take: 3,
  });
  console.log(
    "dates",
    dates.map((d) => d.deliveryDate),
  );

  for (const { deliveryDate: date } of dates) {
    const [vehicles, regionsRaw, settings, entriesRaw] = await Promise.all([
      p.vehicleType.findMany({ where: { isActive: true } }),
      p.regionMaster.findMany(),
      getDispatchSettings(),
      p.scheduleEntry.findMany({
        where: { deliveryDate: date, status: { in: ["PLANNED", "CONFIRMED"] } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ]);
    const regions = new Map(
      regionsRaw.map((r) => [
        r.locationName,
        { regionType: r.regionType, preferredVehicleTypeId: r.preferredVehicleTypeId },
      ]),
    );

    const entries = [...entriesRaw].sort((a, b) => {
      const au = capacityUnits(a.palletCount, a.boxCount);
      const bu = capacityUnits(b.palletCount, b.boxCount);
      if (au !== bu) return bu - au;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });

    console.log(`\n==== ${date} entries=${entries.length}`);
    const remaining: Record<string, number> = {};
    for (const v of vehicles) remaining[v.id] = v.maxPallet ?? 0;

    let changed = 0;
    for (const entry of entries) {
      const oldRec = parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
      const oldSel = parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null);
      const manual = Boolean(oldSel && oldRec && oldSel.vehicleTypeId !== oldRec.vehicleTypeId);
      if (manual && oldSel) {
        const used = capacityUnits(entry.palletCount, entry.boxCount);
        if (used > 0) {
          remaining[oldSel.vehicleTypeId] = Math.max(
            0,
            (remaining[oldSel.vehicleTypeId] ?? 0) - used,
          );
        }
        continue;
      }

      const result = recommendForQuantity({
        locationName: entry.locationName,
        customerName: entry.customerName,
        boxCount: entry.boxCount,
        palletCount: entry.boxCount != null ? null : entry.palletCount,
        productCode: entry.productCode,
        productName: entry.productName,
        vehicles,
        regions,
        kgPerPallet: settings.kgPerPallet,
        remainingByVehicleId: { ...remaining },
      });
      const nextPallet =
        entry.boxCount != null
          ? (result.palletCount ?? entry.palletCount)
          : (result.palletCount ?? entry.palletCount);
      const nextRec = result.recommended;
      const used = capacityUnits(nextPallet, entry.boxCount);

      console.log({
        loc: entry.locationName,
        box: entry.boxCount,
        plt: entry.palletCount,
        used,
        old: oldSel?.vehicleName,
        next: nextRec?.vehicleName,
        overflow: result.reasonLines.find((l) => l.includes("넘김") || l.includes("잔여 부족")),
        remBefore: Object.fromEntries(vehicles.map((v) => [v.vehicleName, remaining[v.id]])),
      });

      if (nextRec && used > 0) {
        remaining[nextRec.vehicleTypeId] = Math.max(
          0,
          (remaining[nextRec.vehicleTypeId] ?? 0) - used,
        );
      }

      if (
        oldSel?.vehicleTypeId !== nextRec?.vehicleTypeId ||
        oldRec?.vehicleCount !== nextRec?.vehicleCount ||
        entry.palletCount !== nextPallet
      ) {
        changed += 1;
        await p.scheduleEntry.update({
          where: { id: entry.id },
          data: {
            palletCount: nextPallet,
            recommendedVehicleJson: nextRec ? JSON.stringify(nextRec) : null,
            selectedVehicleJson: nextRec ? JSON.stringify(nextRec) : null,
            recommendationReason: result.reasonLines.join("\n"),
            warningsJson: JSON.stringify(result.warnings),
            logistics: nextRec?.vehicleName ?? entry.logistics,
          },
        });
      }
    }

    const byVehicle: Record<string, { count: number; plt: number }> = {};
    const after = await p.scheduleEntry.findMany({
      where: { deliveryDate: date, status: { in: ["PLANNED", "CONFIRMED"] } },
    });
    for (const e of after) {
      const sel =
        parseJson<VehicleRecommendation | null>(e.selectedVehicleJson, null) ??
        parseJson<VehicleRecommendation | null>(e.recommendedVehicleJson, null);
      const name = sel?.vehicleName ?? "?";
      if (!byVehicle[name]) byVehicle[name] = { count: 0, plt: 0 };
      byVehicle[name].count += 1;
      byVehicle[name].plt += e.palletCount ?? 0;
    }
    console.log("changed", changed, "end rem", remaining, "usage", byVehicle);
  }

  await p.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await p.$disconnect();
  process.exit(1);
});
