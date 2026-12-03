import assert from "node:assert/strict";
import test from "node:test";
import {
  currentLoadingWarning,
  filterDisplayedScheduleWarnings,
  filterResolvedBoxLoadingWarnings,
  inferDefaultBoxLoadingMode,
  isProvisionalPltWarning,
  needsBoxLoadingReview,
} from "@/lib/schedule-box-loading";
import { logisticsLooksLikePersonName } from "@/lib/excel-day-register";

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
    "PLT 미계산 — 박스 수·중량이 없습니다. 설정→상품에 박스/PLT·중량을 넣거나 카드에서 적재 방식을 지정하세요.",
    "물류 인식 실패",
  ];
  assert.deepEqual(filterResolvedBoxLoadingWarnings(warnings, "shared"), ["물류 인식 실패"]);
  assert.deepEqual(filterResolvedBoxLoadingWarnings(warnings, null), warnings);
});

test("화면 경고는 사람 물류·PLT 잔상을 숨긴다", () => {
  const warnings = [
    "물류 「본부장님」를 인식하지 못해 추천으로 대체",
    "PLT 미계산 품목 1건 — 해당 분은 적재율에 미반영. (박스÷임의수 환산 금지)",
    "공통/유동 권역 — 잔여 PLT·동선 보고 1호/2호를 고르세요.",
  ];
  assert.deepEqual(
    filterDisplayedScheduleWarnings(warnings, {
      mode: "loose",
      palletCount: 3,
      isPersonLogisticsWarning: logisticsLooksLikePersonName,
    }),
    ["공통/유동 권역 — 잔여 PLT·동선 보고 1호/2호를 고르세요."],
  );
});

test("박스 0·null은 적재 확인 대상이 아니다", () => {
  assert.equal(needsBoxLoadingReview(0, null, null), false);
  assert.equal(needsBoxLoadingReview(null, null, null), false);
  assert.equal(needsBoxLoadingReview(5, null, null), true);
  assert.equal(needsBoxLoadingReview(5, null, "shared"), false);
});

test("잠정 kg/PLT 경고를 구분하고 문구를 정리한다", () => {
  assert.equal(
    isProvisionalPltWarning("품목별 박스/PLT 미등록 — 잠정 700kg/PLT 중량 환산 · 잔여 PLT는 참고용"),
    true,
  );
  assert.equal(isProvisionalPltWarning("공통/유동 권역 — 잔여 PLT·동선 보고 1호/2호를 고르세요."), false);
  assert.equal(
    currentLoadingWarning("품목별 박스/PLT 미등록 — 잠정 700kg/PLT로 중량 환산 (TODO: 실무 확정)"),
    "품목별 박스/PLT 미등록 — 잠정 700kg/PLT 중량 환산 · 잔여 PLT는 참고용",
  );
  assert.equal(
    currentLoadingWarning("용차/택배 검토 필요 — 1차 MVP는 자사 차량을 강제하지 않습니다."),
    "용차/택배 검토 필요",
  );
  assert.deepEqual(
    filterDisplayedScheduleWarnings(
      ["용차/택배 검토 필요 — 1차 MVP는 자사 차량을 강제하지 않습니다.", "공통/유동 권역"],
      {},
    ),
    ["공통/유동 권역"],
  );
});
