import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarDateFromLocalDate,
  calendarDateFromUtcDate,
  weekRangeMonSun,
} from "./calendar-date";
import { cellText, normalizeDate } from "./delivery-excel";

test("Excel Date와 cellText·normalizeDate가 같은 UTC 달력일을 쓴다", () => {
  const excelDate = new Date(Date.UTC(2026, 10, 27)); // 2026-11-27
  assert.equal(calendarDateFromUtcDate(excelDate), "2026-11-27");
  assert.equal(normalizeDate(excelDate), "2026-11-27");
  assert.equal(cellText(excelDate), "2026-11-27");
});

test("주간 범위는 toISOString 없이 로컬 달력 월~일을 쓴다", () => {
  assert.deepEqual(weekRangeMonSun("2026-11-27"), { start: "2026-11-23", end: "2026-11-29" });
  assert.deepEqual(weekRangeMonSun("2026-11-23"), { start: "2026-11-23", end: "2026-11-29" });
  const monday = new Date(2026, 10, 23, 12, 0, 0, 0);
  assert.equal(calendarDateFromLocalDate(monday), "2026-11-23");
});
