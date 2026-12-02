import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { loadWorkbook } from "./delivery-excel";
import {
  parseDailySupplyPlan,
  parseSupplyPlanDateFromFilename,
  supplyPlanRowsToExcelDayRows,
} from "./daily-supply-plan";

const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");

test("파일명에서 공급 계획 일자를 읽는다", () => {
  assert.equal(parseSupplyPlanDateFromFilename("일일 공급 계획_261130.xlsx"), "2026-11-30");
  assert.equal(parseSupplyPlanDateFromFilename("plan-251201.xlsx"), "2025-12-01");
});

test("일일 공급 계획에서 공급 행을 추출한다", async () => {
  const wb = await loadWorkbook(readFileSync(fixture));
  // 현담 시트 샘플: 12/03에 공급 12,000
  const parsed = parseDailySupplyPlan(wb, "2026-12-03");
  assert.ok(parsed.rows.length > 0, `공급 행 없음: ${JSON.stringify(parsed.sheetReports)}`);
  assert.ok(
    parsed.rows.some((row) => row.quantityEa >= 1000),
    `유의미한 공급 수량이 있어야 함: ${JSON.stringify(parsed.rows.slice(0, 8))}`,
  );
  const registerRows = supplyPlanRowsToExcelDayRows(parsed);
  assert.equal(registerRows.length, parsed.rows.length);
  assert.ok(registerRows.every((row) => row.deliveryDate === "2026-12-03"));
});

test("기간·전체 공급일을 읽을 수 있다", async () => {
  const wb = await loadWorkbook(readFileSync(fixture));
  const ranged = parseDailySupplyPlan(wb, { start: "2026-12-01", end: "2026-12-05" });
  assert.ok(ranged.rows.length > 0);
  assert.ok(ranged.rows.every((row) => row.deliveryDate >= "2026-12-01" && row.deliveryDate <= "2026-12-05"));
  const all = parseDailySupplyPlan(wb, {});
  assert.ok(all.rows.length >= ranged.rows.length);
  const dates = new Set(all.rows.map((row) => row.deliveryDate));
  assert.ok(dates.size >= 2, `여러 일자 기대: ${[...dates].slice(0, 10)}`);
});

test("공급 수량이 없는 날짜는 빈 결과를 준다", async () => {
  const wb = await loadWorkbook(readFileSync(fixture));
  const parsed = parseDailySupplyPlan(wb, "2026-01-01");
  assert.equal(parsed.rows.length, 0);
});

test("중간 블록 공급계획 제목으로 거래처를 구분한다", async () => {
  const wb = await loadWorkbook(readFileSync(fixture));
  const parsed = parseDailySupplyPlan(wb, {});
  const samboSheet = parsed.rows.filter((row) => row.sheetName.includes("삼보"));
  assert.ok(samboSheet.some((row) => row.customerName.includes("DIC") || row.customerName.includes("디아이씨")));
  assert.ok(samboSheet.some((row) => /지엠비|GMB/i.test(row.customerName)));
  assert.ok(samboSheet.some((row) => row.customerName.includes("삼보")));
  const gmb = samboSheet.filter((row) => /PURGE|지엠비|GMB/i.test(`${row.customerName} ${row.productName}`));
  assert.ok(gmb.length > 0);
  assert.ok(
    gmb.every((row) => /지엠비|GMB|DIC/i.test(row.customerName) || !row.customerName.includes("삼보모터스")),
    `지엠비 블록이 삼보모터스로 붙으면 안 됨: ${JSON.stringify(gmb.slice(0, 3))}`,
  );
});

test("코아오토 시트는 광주 위치와 괄호 품번을 채운다", async () => {
  const wb = await loadWorkbook(readFileSync(fixture));
  const parsed = parseDailySupplyPlan(wb, {});
  const corea = parsed.rows.filter((row) => row.sheetName.includes("코아오토"));
  assert.ok(corea.length > 0, "코아오토 공급 행이 있어야 함");
  assert.ok(
    corea.every((row) => row.customerName === "코아오토모티브"),
    `정식 거래처명 기대: ${JSON.stringify(corea.slice(0, 2))}`,
  );
  assert.ok(
    corea.every((row) => row.locationName === "광주"),
    `위치 광주 기대: ${JSON.stringify(corea.slice(0, 2))}`,
  );
  assert.ok(
    corea.some((row) => /MS131|MA023/i.test(row.productCode)),
    `괄호 품번 기대: ${JSON.stringify(corea.slice(0, 3))}`,
  );
});
