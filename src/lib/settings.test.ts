import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseCostMethod, parseKgPerPallet } from "./settings";

test("1PLT당 kg는 양의 유한 숫자만 받는다", () => {
  assert.equal(parseKgPerPallet("600"), 600);
  assert.equal(parseKgPerPallet("1,200"), 1200);
  assert.equal(parseKgPerPallet("0"), null);
  assert.equal(parseKgPerPallet("-1"), null);
  assert.equal(parseKgPerPallet(""), null);
  assert.equal(parseKgPerPallet("abc"), null);
});

test("비용 산정 방식은 fixed/distance만 구분한다", () => {
  assert.equal(parseCostMethod("distance"), "distance");
  assert.equal(parseCostMethod("fixed"), "fixed");
  assert.equal(parseCostMethod("other"), "fixed");
  assert.equal(parseCostMethod(undefined), "fixed");
});
