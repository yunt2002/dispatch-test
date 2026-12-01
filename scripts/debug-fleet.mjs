import { PrismaClient } from "@prisma/client";
import { rebalanceDayFleet } from "../src/lib/rebalance-day-fleet.ts";

const p = new PrismaClient();
const dates = await p.scheduleEntry.findMany({
  distinct: ["deliveryDate"],
  select: { deliveryDate: true },
  orderBy: { deliveryDate: "desc" },
  take: 5,
});
console.log("dates", dates.map((d) => d.deliveryDate));
const date = dates[0]?.deliveryDate;
if (!date) {
  console.log("no dates");
  process.exit(0);
}

function dump(label) {
  return p.scheduleEntry
    .findMany({
      where: { deliveryDate: date, status: { in: ["PLANNED", "CONFIRMED"] } },
      orderBy: { createdAt: "asc" },
    })
    .then((entries) => {
      console.log("\n==", label, date, "count", entries.length);
      const by = {};
      for (const e of entries) {
        const sel = e.selectedVehicleJson ? JSON.parse(e.selectedVehicleJson) : null;
        const rec = e.recommendedVehicleJson ? JSON.parse(e.recommendedVehicleJson) : null;
        const name = sel?.vehicleName ?? "?";
        by[name] = (by[name] || 0) + (e.palletCount ?? 0);
        console.log({
          loc: e.locationName,
          plt: e.palletCount,
          box: e.boxCount,
          sel: sel?.vehicleName,
          rec: rec?.vehicleName,
          manual: Boolean(sel && rec && sel.vehicleTypeId !== rec.vehicleTypeId),
        });
      }
      console.log("PLT by vehicle", by);
    });
}

await dump("before");
const changed = await rebalanceDayFleet(date);
console.log("changed", changed);
await dump("after");
await p.$disconnect();
