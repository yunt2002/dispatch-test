import { PrismaClient } from "@prisma/client";
import fs from "node:fs";

const match = fs.readFileSync(".env", "utf8").match(/^DATABASE_URL=(.+)$/m);
const url = match[1].trim().replace(/^["']|["']$/g, "");
const prisma = new PrismaClient({ datasources: { db: { url } } });

const [vehicles, regions, entries, settings] = await Promise.all([
  prisma.vehicleType.count(),
  prisma.regionMaster.count(),
  prisma.scheduleEntry.count(),
  prisma.appSetting.findMany().catch(() => []),
]);
console.log({ vehicles, regions, entries, settings: settings.length });
await prisma.$disconnect();
