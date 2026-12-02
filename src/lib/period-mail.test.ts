import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPeriodMailBody,
  formatMailSheetDate,
  periodMailRangeLabel,
} from "./period-mail-body";

describe("period mail body", () => {
  it("formats zero-padded weekday dates for the body", () => {
    assert.equal(formatMailSheetDate("2026-12-02"), "12/02(수)");
    assert.equal(formatMailSheetDate("2026-12-09"), "12/09(수)");
    assert.equal(periodMailRangeLabel("2026-12-02", "2026-12-09"), "12/02(수)~12/09(수)");
  });

  it("builds the fixed field-mail wording", () => {
    const text = buildPeriodMailBody("2026-12-02", "2026-12-09");
    assert.equal(
      text,
      [
        "수신자 제위,",
        "",
        "유첨과 같이 12/02(수)~12/09(수) 납품 일정표 송부 드리오니, 업무에 참고 부탁드립니다.",
        "변경사항 주기적으로 업데이트하여 공유 드리겠습니다",
      ].join("\n"),
    );
  });

  it("appends optional note below the fixed wording", () => {
    const text = buildPeriodMailBody("2026-12-02", "2026-12-02", " 확인 부탁  ");
    assert.match(text, /유첨과 같이 12\/02\(수\) 납품 일정표/);
    assert.match(text, /\n\n확인 부탁$/);
  });
});
