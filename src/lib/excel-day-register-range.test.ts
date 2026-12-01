import { strict as assert } from "node:assert";
import { test } from "node:test";
import { pickFocusDate, readDateRange } from "./excel-day-register";

test("기본 등록 범위는 보드 날짜 하루다", () => {
  const form = new FormData();
  form.set("date", "2026-11-27");
  assert.deepEqual(readDateRange(form), { start: "2026-11-27", end: "2026-11-27" });
});

test("파일 전체·기간 지정 범위를 읽는다", () => {
  const all = new FormData();
  all.set("date", "2026-11-27");
  all.set("dateScope", "all");
  assert.deepEqual(readDateRange(all), {});

  const range = new FormData();
  range.set("date", "2026-11-27");
  range.set("dateScope", "range");
  range.set("dateStart", "2026-11-01");
  range.set("dateEnd", "2026-11-30");
  assert.deepEqual(readDateRange(range), { start: "2026-11-01", end: "2026-11-30" });
});

test("보드 날짜에 데이터가 없으면 가장 가까운 등록일로 이동한다", () => {
  assert.equal(pickFocusDate("2026-11-27", ["2026-01-05", "2026-09-15", "2026-10-06"]), "2026-10-06");
  assert.equal(pickFocusDate("2026-09-15", ["2026-01-05", "2026-09-15", "2026-10-06"]), "2026-09-15");
});
