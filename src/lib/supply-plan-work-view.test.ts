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

test("업무형 뷰는 중간 블록 제목에서 거래처를 채운다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const sheet = snapshot.sheets.find((item) => item.name.includes("삼보") && !item.skipped);
  assert.ok(sheet);
  const view = buildSupplyPlanWorkView(sheet);
  const customers = new Set(view.rows.map((row) => row.customer));
  assert.ok(customers.has("디아이씨"));
  assert.ok(customers.has("지엠비"));
  assert.ok(customers.has("삼보모터스"));
  const dic = view.rows.find((row) => row.customer === "디아이씨" && row.hasQty);
  assert.ok(dic);
  assert.equal(dic.product.includes("디아이씨"), false);
});

test("업무형 뷰는 공급수량 제목을 품목으로 두고 거래처와 바꾸지 않는다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const sheet = snapshot.sheets.find((item) => item.name.includes("LGIT") && !item.skipped);
  assert.ok(sheet);
  const view = buildSupplyPlanWorkView(sheet);
  const withQty = view.rows.filter((row) => row.hasQty);
  assert.ok(withQty.some((row) => row.customer.includes("삼현")));
  assert.ok(withQty.some((row) => /MAGNET|SHAFT/i.test(row.product)));
  const cn7 = withQty.find((row) => /CN7/i.test(row.product) || row.product === "CN7");
  // LG 칸에 실제 품명이 있으면 그걸 쓰고, 없어도 CN7을 품목으로 둔다. 거래처면 안 된다.
  assert.ok(withQty.every((row) => row.customer !== "CN7"));
  assert.ok(withQty.every((row) => row.customer !== "EATON"));
  assert.ok(withQty.some((row) => /씨앤엠|김해/.test(row.customer)));
  void cn7;
});
