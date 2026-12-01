import { PrismaClient } from "@prisma/client";

async function main() {
  const p = new PrismaClient();
  try {
    const before = await p.scheduleEntry.count({
      where: { deliveryDate: { startsWith: "2009" } },
    });
    const deleted = await p.scheduleEntry.deleteMany({
      where: { deliveryDate: { startsWith: "2009" } },
    });
    const after = await p.scheduleEntry.count({
      where: { deliveryDate: { startsWith: "2009" } },
    });
    console.log(JSON.stringify({ before, deleted: deleted.count, after }, null, 2));
  } finally {
    await p.$disconnect();
  }
}

main();
