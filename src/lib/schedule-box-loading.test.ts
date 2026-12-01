import assert from "node:assert/strict";
import test from "node:test";
import {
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
