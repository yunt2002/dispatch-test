import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { loadWorkbook } from "@/lib/delivery-excel";
import { extractSupplyPlanDisplay } from "@/lib/supply-plan-display";
import { buildSupplyPlanWorkView } from "@/lib/supply-plan-work-view";

const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");

test("업무형 뷰는 공급 행만 품목×날짜로 뽑는다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const sheet = snapshot.sheets.find((item) => item.name.includes("현담") && !item.skipped);
  assert.ok(sheet);
  const view = buildSupplyPlanWorkView(sheet);
  assert.ok(view.dates.length >= 3);
  assert.ok(view.rows.length >= 1);
  assert.ok(view.rows.every((row) => row.product));
  assert.ok(view.rows.some((row) => row.hasQty));
  const first = view.rows.find((row) => row.hasQty);
  assert.ok(first);
  const sampleDate = view.dates.find((date) => first.quantities[date]?.text);
  assert.ok(sampleDate);
  assert.equal(typeof first.quantities[sampleDate!]?.rowIndex, "number");
  assert.equal(typeof first.quantities[sampleDate!]?.colIndex, "number");
});
