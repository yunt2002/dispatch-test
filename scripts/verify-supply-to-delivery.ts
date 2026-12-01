import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDailySupplyPlan, parseSupplyPlanFromDisplay, supplyPlanRowsToExcelDayRows } from "../src/lib/daily-supply-plan";
import { loadWorkbook } from "../src/lib/delivery-excel";
import {
  extractSupplyPlanDisplay,
  hydrateSupplyPlanIsoDates,
  isPlausibleSupplyPlanDate,
  listSupplyPlanDates,
} from "../src/lib/supply-plan-display";

const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");

async function main() {
  const wb = await loadWorkbook(await readFile(fixture));

  const fromFile = parseDailySupplyPlan(wb, {});
  console.log("[1] workbook 직접 파싱");
  console.log("  rows:", fromFile.rows.length);
  const fileDates = [...new Set(fromFile.rows.map((r) => r.deliveryDate))].sort();
  console.log("  dates:", fileDates.slice(0, 8), "...");
  assert.equal(fromFile.rows.filter((r) => !isPlausibleSupplyPlanDate(r.deliveryDate)).length, 0);

  const snap = hydrateSupplyPlanIsoDates(extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx"));
  console.log("[2] 화면 스냅샷");
  console.log("  dateFrom/to:", snap.dateFrom, "~", snap.dateTo);
  console.log("  listDates sample:", listSupplyPlanDates(snap).slice(0, 8));
  assert.ok(snap.dateFrom && snap.dateFrom.startsWith("202"));
  assert.ok(!snap.dateFrom.startsWith("2009"));

  const fromDisplay = parseSupplyPlanFromDisplay(snap, {});
  const dayRows = supplyPlanRowsToExcelDayRows(fromDisplay).filter((r) =>
    isPlausibleSupplyPlanDate(r.deliveryDate),
  );
  console.log("[3] 스냅샷 → 납품예상 행");
  console.log("  rows:", dayRows.length);
  const byDate: Record<string, number> = {};
  for (const r of dayRows) byDate[r.deliveryDate] = (byDate[r.deliveryDate] ?? 0) + 1;
  const dates = Object.keys(byDate).sort();
  console.log("  dateCount:", dates.length);
  console.log("  first/last:", dates[0], dates[dates.length - 1]);
  const sampleDate = dates.find((d) => d.startsWith("2026-12")) ?? dates[0];
  console.log("  sample day", sampleDate, "→", byDate[sampleDate], "건");
  console.log("  sample row:", {
    date: dayRows[0]?.deliveryDate,
    customer: dayRows[0]?.customerName,
    product: dayRows[0]?.productName,
    qty: dayRows[0]?.quantity,
    box: dayRows[0]?.boxCount,
    plt: dayRows[0]?.palletCount,
    logistics: dayRows[0]?.logistics,
  });

  assert.ok(dayRows.length > 0);
  assert.ok(dates.every((d) => d.startsWith("202")));
  assert.ok(!dates.some((d) => d.startsWith("2009")));
  console.log("\nRESULT: OK — 공급계획 → 납품예상 행 변환 정상 (2009 오인 없음)");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
