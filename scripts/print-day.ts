import { PrismaClient } from "@prisma/client";

async function main() {
  const p = new PrismaClient();
  const entries = await p.scheduleEntry.findMany({ where: { deliveryDate: "2026-12-02" } });
  for (const e of entries) {
    const s = JSON.parse(e.selectedVehicleJson || "null");
    console.log(
      e.locationName,
      "plt",
      e.palletCount,
      "box",
      e.boxCount,
      "->",
      s?.vehicleName,
      "x" + (s?.vehicleCount ?? 1),
    );
  }
  await p.$disconnect();
}

main();
