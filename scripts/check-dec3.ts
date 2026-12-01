import { PrismaClient } from "@prisma/client";

async function main() {
  const p = new PrismaClient();
  try {
    const d = "2026-12-03";
    const rows = await p.scheduleEntry.findMany({
      where: { deliveryDate: d, status: { not: "CANCELLED" } },
      select: {
        customerName: true,
        productName: true,
        quantity: true,
        boxCount: true,
        palletCount: true,
        logistics: true,
        source: true,
      },
    });
    const bad2009 = await p.scheduleEntry.count({
      where: { deliveryDate: { startsWith: "2009" } },
    });
    const range = await p.scheduleEntry.groupBy({
      by: ["deliveryDate"],
      where: {
        source: "EXCEL",
        deliveryDate: { gte: "2026-10-01", lte: "2027-03-01" },
      },
      _count: true,
      orderBy: { deliveryDate: "asc" },
    });
    console.log(
      JSON.stringify(
        {
          dec3: rows.length,
          sample: rows.slice(0, 5),
          bad2009,
          excelDays: range.length,
          first: range[0],
          last: range[range.length - 1],
        },
        null,
        2,
      ),
    );
  } finally {
    await p.$disconnect();
  }
}

main();
