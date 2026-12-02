import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  deliveryRemarkText,
  resolveBoxLoadingMode,
  resolveCharterCompany,
  resolveCharterFare,
  resolveDeliveryAddress,
  resolveTransportFee,
  stripCharterLinesFromNotes,
  stripStructuredScheduleNotes,
} from "./schedule-entry-extras";

test("용차비·업체는 컬럼만 읽는다", () => {
  assert.equal(resolveCharterFare({ charterFare: 120000 }), 120000);
  assert.equal(resolveCharterFare({ charterFare: null }), null);
  assert.equal(resolveCharterCompany({ charterCompany: "A" }), "A");
  assert.equal(resolveCharterCompany({ charterCompany: "  " }), null);
});

test("납품 주소는 컬럼만 읽는다", () => {
  assert.equal(resolveDeliveryAddress({ deliveryAddress: "서울 강남" }), "서울 강남");
  assert.equal(resolveDeliveryAddress({ deliveryAddress: "  " }), null);
});

test("notes에서 용차·주소 구조화 줄을 제거한다", () => {
  assert.equal(
    stripCharterLinesFromNotes("주소: 서울\n용차비: 1000\n용차업체: 테스트"),
    "주소: 서울",
  );
  assert.equal(stripCharterLinesFromNotes("용차비: 1000"), null);
  assert.equal(
    stripStructuredScheduleNotes("긴급\n주소: 서울\n용차비: 1000"),
    "긴급",
  );
  assert.equal(
    deliveryRemarkText({ deliveryAddress: "창원", notes: "긴급\n주소: 옛주소" }),
    "긴급\n창원",
  );
});

test("적재 모드·운임 문자열을 안전히 읽는다", () => {
  assert.equal(resolveBoxLoadingMode({ boxLoadingMode: "loose" }), "loose");
  assert.equal(resolveBoxLoadingMode({ boxLoadingMode: "nope" }), null);
  assert.equal(
    resolveBoxLoadingMode({
      boxLoadingMode: null,
      boxCount: 8,
      palletCount: null,
      productName: "알 수 없는 낱개",
    }),
    "loose",
  );
  assert.equal(resolveTransportFee({ transportFee: 200000 }), "200000");
  assert.equal(resolveTransportFee({ transportFee: null }), null);
});
