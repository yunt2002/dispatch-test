import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadWorkbook } from "@/lib/delivery-excel";
import {
  diffSupplyPlanApplyDates,
  extractSupplyPlanDisplay,
  supplyPlanDateFingerprints,
  supplyPlanFingerprintsEqual,
} from "@/lib/supply-plan-display";
import { readFile } from "node:fs/promises";

const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");

test("일일 공급 계획을 화면용 시트로 추출한다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");

  assert.equal(snapshot.fileName, "일일 공급 계획_261130.xlsx");
  assert.ok(snapshot.dateFrom);
  assert.ok(snapshot.dateTo);
  assert.ok(snapshot.sheets.length >= 8);

  const skipped = snapshot.sheets.filter((sheet) => sheet.skipped);
  assert.ok(skipped.length >= 1);
  assert.ok(skipped.every((sheet) => /재고/.test(sheet.name) || sheet.note));

  const hyundam = snapshot.sheets.find((sheet) => sheet.name.includes("현담"));
  assert.ok(hyundam && !hyundam.skipped);
  assert.ok(hyundam.rows.length >= 10);
  assert.ok(hyundam.rows.some((row) => row.some((cell) => cell.role === "date")));
  assert.ok(hyundam.rows.some((row) => row.some((cell) => cell.role === "supply")));
  assert.ok(
    hyundam.rows.some((row) =>
      row.some((cell) => cell.text.includes("공급") || cell.role === "metric"),
    ),
  );
});

test("공급 지문으로 변경·삭제 날짜만 고른다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const baseline = supplyPlanDateFingerprints(snapshot);
  assert.ok(Object.keys(baseline).length > 0);
  assert.equal(supplyPlanFingerprintsEqual(baseline, baseline), true);

  const same = diffSupplyPlanApplyDates(baseline, baseline);
  assert.deepEqual(same, { toApply: [], toClear: [] });

  const date = Object.keys(baseline).sort()[0]!;
  const next = { ...baseline };
  next[date] = `${baseline[date]}\nextra|변경품|1`;
  const changed = diffSupplyPlanApplyDates(baseline, next);
  assert.deepEqual(changed.toApply, [date]);
  assert.deepEqual(changed.toClear, []);

  const cleared = { ...baseline };
  delete cleared[date];
  const removed = diffSupplyPlanApplyDates(baseline, cleared);
  assert.deepEqual(removed.toApply, []);
  assert.deepEqual(removed.toClear, [date]);
});
