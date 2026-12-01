import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  resolveBoxLoadingMode,
  resolveCharterCompany,
  resolveCharterFare,
  resolveTransportFee,
  stripCharterLinesFromNotes,
} from "./schedule-entry-extras";

test("용차비·업체는 컬럼을 우선하고 notes는 폴백한다", () => {
  assert.equal(resolveCharterFare({ charterFare: 120000, notes: "용차비: 1" }), 120000);
  assert.equal(resolveCharterFare({ charterFare: null, notes: "용차비: 50,000" }), 50000);
  assert.equal(resolveCharterCompany({ charterCompany: "A", notes: "용차업체: B" }), "A");
  assert.equal(resolveCharterCompany({ charterCompany: null, notes: "용차업체: B물류" }), "B물류");
});

test("notes에서 용차 줄을 제거하고 주소는 남긴다", () => {
  assert.equal(
    stripCharterLinesFromNotes("주소: 서울\n용차비: 1000\n용차업체: 테스트"),
    "주소: 서울",
  );
  assert.equal(stripCharterLinesFromNotes("용차비: 1000"), null);
});

test("적재 모드·운임 문자열을 안전히 읽는다", () => {
  assert.equal(resolveBoxLoadingMode({ boxLoadingMode: "loose" }), "loose");
  assert.equal(resolveBoxLoadingMode({ boxLoadingMode: "nope" }), null);
  assert.equal(resolveTransportFee({ transportFee: 200000 }), "200000");
  assert.equal(resolveTransportFee({ transportFee: null }), null);
});
