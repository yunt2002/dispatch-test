import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadWorkbook } from "@/lib/delivery-excel";
import {
  diffSupplyPlanApplyDates,
  extractSupplyPlanDisplay,
  isSupplyPlanSectionTitle,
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

test("중간 행의 고객 블록 제목도 title로 표시한다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const sheet = snapshot.sheets.find((item) => item.name.includes("삼보"));
  assert.ok(sheet && !sheet.skipped);

  const titleTexts = sheet.rows
    .flatMap((row) => row.filter((cell) => cell.role === "title").map((cell) => cell.text))
    .map((text) => text.replace(/\s+/g, ""));

  assert.ok(titleTexts.some((text) => text.includes("디아이씨공급계획")));
  assert.ok(titleTexts.some((text) => text.includes("지엠비공급계획")));
  assert.ok(titleTexts.some((text) => text.includes("삼보모터스공급계획")));

  const lgit = snapshot.sheets.find((item) => item.name.includes("LGIT"));
  assert.ok(lgit && !lgit.skipped);
  const lgitTitles = lgit.rows
    .flatMap((row) => row.filter((cell) => cell.role === "title").map((cell) => cell.text))
    .map((text) => text.replace(/\s+/g, ""));
  assert.ok(lgitTitles.some((text) => text.includes("CN7공급수량")));
  assert.ok(lgitTitles.some((text) => text.includes("EATON공급수량")));
});

test("공급계획·공급수량 넓은 병합만 제목으로 본다", () => {
  assert.equal(isSupplyPlanSectionTitle("디아이씨 공급계획", 80), true);
  assert.equal(isSupplyPlanSectionTitle("CN7 공급 수량", 81), true);
  assert.equal(isSupplyPlanSectionTitle("Daily Capa: min 1,500 ea ~", 18), false);
  assert.equal(isSupplyPlanSectionTitle("지엠비 공급계획", 3), false);
  assert.equal(isSupplyPlanSectionTitle("", 80), false);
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
