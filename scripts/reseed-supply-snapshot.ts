/**
 * 픽스처 공급계획을 DB 화면 스냅샷에 다시 심는다.
 * (브라우저 CDP 파일 업로드가 막힐 때 E2E용)
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadWorkbook } from "../src/lib/delivery-excel";
import {
  extractSupplyPlanDisplay,
  hydrateSupplyPlanIsoDates,
  listSupplyPlanDates,
  refreshSupplyPlanDates,
} from "../src/lib/supply-plan-display";

const KEY = "supply_plan_display:v1";
const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");
const fileName = "일일 공급 계획_261130.xlsx";

async function main() {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = refreshSupplyPlanDates(
    hydrateSupplyPlanIsoDates(extractSupplyPlanDisplay(wb, fileName)),
  );
  const dates = listSupplyPlanDates(snapshot);

  const prisma = new PrismaClient();
  try {
    await prisma.appSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: JSON.stringify(snapshot) },
      update: { value: JSON.stringify(snapshot) },
    });
  } finally {
    await prisma.$disconnect();
  }

  console.log("wrote snapshot", {
    fileName: snapshot.fileName,
    dateFrom: snapshot.dateFrom,
    dateTo: snapshot.dateTo,
    dateCount: dates.length,
    sheets: snapshot.sheets.length,
    sampleDates: dates.slice(0, 5),
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
