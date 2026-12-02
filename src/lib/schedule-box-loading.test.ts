import assert from "node:assert/strict";
import test from "node:test";
import {
  filterResolvedBoxLoadingWarnings,
  inferDefaultBoxLoadingMode,
  needsBoxLoadingReview,
} from "@/lib/schedule-box-loading";

test("PLT가 있으면 박스 적재 설정을 만들지 않는다", () => {
  assert.equal(
    inferDefaultBoxLoadingMode({
      boxCount: 10,
      palletCount: 2,
      productName: "IDB2 Hollow shaft Assy_태양",
    }),
    null,
  );
  assert.equal(needsBoxLoadingReview(10, 2, null), false);
});

test("낱개 박스는 loose 기본", () => {
  assert.equal(
    inferDefaultBoxLoadingMode({
      boxCount: 5,
      palletCount: null,
      boxesPerPallet: null,
      productName: "알 수 없는 낱개",
    }),
    "loose",
  );
});

test("PLT 0 + 박스/PLT 기준 있으면 shared", () => {
  assert.equal(
    inferDefaultBoxLoadingMode({
      boxCount: 8,
      palletCount: 0,
      boxesPerPallet: 40,
    }),
    "shared",
  );
  assert.equal(needsBoxLoadingReview(8, 0, "shared"), false);
  assert.equal(needsBoxLoadingReview(8, 0, "unknown"), true);
});

test("PLT 미확정(null) + 박스/PLT 기준 있어도 shared 가정", () => {
  assert.equal(
    inferDefaultBoxLoadingMode({
      boxCount: 12,
      palletCount: null,
      boxesPerPallet: 40,
    }),
    "shared",
  );
  assert.equal(needsBoxLoadingReview(12, null, "shared"), false);
});

test("기본 적재 방식이 잡히면 PLT 미확정 경고를 제거한다", () => {
  const warnings = [
    "PLT 미확정 — 박스만 있음. 카드「박스 적재」에서 합적·별도 박스·별도 PLT를 지정하세요.",
    "박스 적재 공간·방식 확인 필요",
    "물류 인식 실패",
  ];
  assert.deepEqual(filterResolvedBoxLoadingWarnings(warnings, "shared"), ["물류 인식 실패"]);
  assert.deepEqual(filterResolvedBoxLoadingWarnings(warnings, null), warnings);
});

test("박스 0·null은 적재 확인 대상이 아니다", () => {
  assert.equal(needsBoxLoadingReview(0, null, null), false);
  assert.equal(needsBoxLoadingReview(null, null, null), false);
  assert.equal(needsBoxLoadingReview(5, null, null), true);
  assert.equal(needsBoxLoadingReview(5, null, "shared"), false);
});
