import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPeriodMailBody,
  buildPeriodMailHtml,
  formatMailSheetDate,
  PERIOD_MAIL_IMAGE_CID,
  periodMailRangeLabel,
} from "./period-mail-body";
import { parsePeriodMailPngBase64, PERIOD_MAIL_PNG_MAX_BYTES } from "./period-mail-image";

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

  it("builds HTML with escaped note and cid image", () => {
    const html = buildPeriodMailHtml("2026-12-02", "2026-12-09", `<확인> & "메모"`);
    assert.match(html, /수신자 제위,/);
    assert.match(html, /&lt;확인&gt; &amp; &quot;메모&quot;/);
    assert.match(html, new RegExp(`src="cid:${PERIOD_MAIL_IMAGE_CID}"`));
    assert.doesNotMatch(html, /<확인>/);
  });

  it("embeds multiple day images with numbered cids", () => {
    const html = buildPeriodMailHtml("2026-11-30", "2026-12-06", undefined, [
      PERIOD_MAIL_IMAGE_CID,
      `${PERIOD_MAIL_IMAGE_CID}-2`,
      `${PERIOD_MAIL_IMAGE_CID}-3`,
    ]);
    assert.match(html, new RegExp(`cid:${PERIOD_MAIL_IMAGE_CID}"`));
    assert.match(html, new RegExp(`cid:${PERIOD_MAIL_IMAGE_CID}-2"`));
    assert.match(html, new RegExp(`cid:${PERIOD_MAIL_IMAGE_CID}-3"`));
  });
});

describe("period mail png", () => {
  const tinyPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  it("accepts data URL and raw base64 PNG", () => {
    const fromData = parsePeriodMailPngBase64(`data:image/png;base64,${tinyPngBase64}`);
    assert.equal(fromData.ok, true);
    if (fromData.ok) assert.ok(fromData.byteLength > 0);

    const fromRaw = parsePeriodMailPngBase64(tinyPngBase64);
    assert.equal(fromRaw.ok, true);
  });

  it("rejects empty, non-png, and oversized payloads", () => {
    assert.equal(parsePeriodMailPngBase64("").ok, false);
    assert.equal(parsePeriodMailPngBase64("data:image/jpeg;base64,AAAA").ok, false);
    assert.equal(parsePeriodMailPngBase64("not-base64!!!").ok, false);

    const huge = Buffer.alloc(PERIOD_MAIL_PNG_MAX_BYTES + 8);
    huge[0] = 0x89;
    huge[1] = 0x50;
    huge[2] = 0x4e;
    huge[3] = 0x47;
    huge[4] = 0x0d;
    huge[5] = 0x0a;
    huge[6] = 0x1a;
    huge[7] = 0x0a;
    const rejected = parsePeriodMailPngBase64(huge.toString("base64"));
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.match(rejected.error, /너무 큽니다/);
  });
});
