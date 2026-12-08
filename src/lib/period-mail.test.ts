import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPeriodMailBody,
  buildPeriodMailBodyParts,
  buildPeriodMailHtml,
  formatMailSheetDate,
  PERIOD_MAIL_IMAGE_CID,
  PERIOD_MAIL_SIGNATURE,
  periodMailRangeLabel,
} from "./period-mail-body";
import { parsePeriodMailPngBase64, PERIOD_MAIL_PNG_MAX_BYTES } from "./period-mail-image";
import { periodMailMergeSpanMap, sortPeriodMailRows } from "./delivery-schedule-model";
import {
  defaultPeriodMailCcEmails,
  defaultPeriodMailToEmails,
  extractEmailAddress,
  parseRecipientList,
  periodMailInlineImageStyle,
  periodMailRecipientLinesForUi,
  resolveSavedPeriodMailCc,
  shouldUseFactoryPeriodMailTo,
} from "./period-mail-shared";

describe("period mail table", () => {
  it("업체가 달라도 같은 날짜·물류·담당자를 모으되 다른 값이나 빈 값은 합치지 않는다", () => {
    const base = { deliveryDate: "2026-12-08", locationName: "인천", logistics: "1호차" };
    const rows = sortPeriodMailRows([
      { ...base, customerName: "가", staff: "홍길동" },
      { ...base, customerName: "나", staff: "김담당" },
      { ...base, customerName: "다", staff: "홍길동" },
      { ...base, customerName: "라", staff: "" },
      { ...base, customerName: "마", staff: "" },
      { ...base, customerName: "바", staff: "홍길동", logistics: "2호차" },
      { ...base, customerName: "사", staff: "홍길동", deliveryDate: "2026-12-09" },
    ]);
    assert.deepEqual(rows.map((row) => row.customerName), ["라", "마", "나", "가", "다", "바", "사"]);
    const spans = periodMailMergeSpanMap(rows);
    assert.deepEqual(spans.물류, [1, 1, 1, 2, 0, 1, 1]);
    assert.deepEqual(spans.납품직원, [1, 1, 1, 2, 0, 1, 1]);
    assert.deepEqual(spans.업체명, [1, 1, 1, 1, 1, 1, 1]);
  });
});

describe("period mail body", () => {
  it("formats zero-padded weekday dates for the body", () => {
    assert.equal(formatMailSheetDate("2026-12-02"), "12/02(수)");
    assert.equal(formatMailSheetDate("2026-12-09"), "12/09(수)");
    assert.equal(periodMailRangeLabel("2026-12-02", "2026-12-09"), "12/02(수)~12/09(수)");
  });

  it("builds the fixed field-mail wording with thanks and signature", () => {
    const text = buildPeriodMailBody("2026-12-02", "2026-12-09");
    assert.match(text, /^수신자 제위,/);
    assert.match(text, /유첨과 같이 12\/02\(수\)~12\/09\(수\) 납품 일정표 송부 드리오니/);
    assert.match(text, /변경사항 주기적으로 업데이트하여 공유 드리겠습니다/);
    assert.match(text, /감사합니다\./);
    assert.match(text, /영업관리팀/);
    assert.match(text, /네오 마그네틱/);
    assert.doesNotMatch(text, /유가영/);
    assert.doesNotMatch(text, /gyyoo@|Tel :|E-mail :/i);
    assert.ok(text.includes(PERIOD_MAIL_SIGNATURE));
  });

  it("starts with greeting and keeps optional note before the image section", () => {
    const parts = buildPeriodMailBodyParts("2026-12-02", "2026-12-02", {
      note: " 확인 부탁  ",
    });
    assert.match(parts.beforeImage, /^수신자 제위,/);
    assert.doesNotMatch(parts.beforeImage, /■ 보내는 사람|■ 받는 사람|■ 참조/);
    assert.match(parts.beforeImage, /유첨과 같이 12\/02\(수\) 납품 일정표/);
    assert.match(parts.beforeImage, /확인 부탁$/);
    assert.match(parts.afterImage, /^감사합니다\./);
    assert.doesNotMatch(parts.afterImage, /확인 부탁/);
  });

  it("builds HTML with capped image width between intro and signature", () => {
    const html = buildPeriodMailHtml("2026-12-02", "2026-12-09", {
      note: `<확인> & "메모"`,
    });
    assert.doesNotMatch(html, /■ 보내는 사람|■ 받는 사람|■ 참조/);
    assert.match(html, /수신자 제위,/);
    assert.match(html, /&lt;확인&gt; &amp; &quot;메모&quot;/);
    assert.match(html, new RegExp(`src="cid:${PERIOD_MAIL_IMAGE_CID}"`));
    assert.match(html, new RegExp(periodMailInlineImageStyle().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(html, /감사합니다\./);
    assert.match(html, /영업관리팀/);
    assert.doesNotMatch(html, /유가영|gyyoo@/i);
    assert.doesNotMatch(html, /<확인>/);
    const introAt = html.indexOf("수신자 제위");
    const imageAt = html.indexOf(`src="cid:${PERIOD_MAIL_IMAGE_CID}"`);
    const thanksAt = html.indexOf("감사합니다");
    assert.ok(introAt >= 0 && imageAt > introAt && thanksAt > imageAt);
  });
});

describe("period mail default roster", () => {
  it("keeps a deliberately empty CC list while defaulting missing legacy settings", () => {
    assert.deepEqual(resolveSavedPeriodMailCc(undefined), defaultPeriodMailCcEmails());
    assert.deepEqual(resolveSavedPeriodMailCc([]), []);
    assert.equal(periodMailRecipientLinesForUi([], "cc"), "");
    assert.deepEqual(resolveSavedPeriodMailCc(["user@example.com"]), ["user@example.com"]);
    assert.equal(periodMailRecipientLinesForUi(["user@example.com"], "cc"), "user@example.com");
  });
  it("extracts emails from Outlook-style name brackets", () => {
    assert.equal(extractEmailAddress("'영업관리팀' <sales@neomagnetic.com>"), "sales@neomagnetic.com");
    assert.equal(extractEmailAddress('"이연숙 부장님" <lee@neomagnetic.com>'), "lee@neomagnetic.com");
    assert.equal(extractEmailAddress("produce@neomagnetic.com"), "produce@neomagnetic.com");
  });

  it("includes the field default To/Cc lists", () => {
    assert.ok(defaultPeriodMailToEmails().includes("sales@neomagnetic.com"));
    assert.ok(defaultPeriodMailToEmails().includes("sesoko@neomagnetic.com"));
    assert.ok(defaultPeriodMailCcEmails().includes("lee@neomagnetic.com"));
    assert.equal(defaultPeriodMailToEmails().includes("produce@neomagnetic.com"), true);
  });

  it("restores full To list when only Cc roster was saved into To", () => {
    assert.equal(shouldUseFactoryPeriodMailTo(defaultPeriodMailCcEmails()), true);
    assert.equal(shouldUseFactoryPeriodMailTo([]), true);
    // 테스트·축소 목록은 공장 기본으로 강제 덮어쓰지 않는다.
    assert.equal(shouldUseFactoryPeriodMailTo(["neomagnetic1@gmail.com"]), false);
    assert.equal(shouldUseFactoryPeriodMailTo(defaultPeriodMailToEmails()), false);
    const ui = periodMailRecipientLinesForUi(defaultPeriodMailCcEmails(), "to");
    assert.match(ui, /sales@neomagnetic\.com/);
    assert.match(ui, /영업관리팀/);
  });

  it("parses multiline named addresses without splitting on commas inside names", () => {
    const lines = parseRecipientList(
      "'영업관리팀' <sales@neomagnetic.com>\n\"Kim, Jun\" <kimjjh71@neomagnetic.com>",
    );
    assert.deepEqual(lines, [
      "'영업관리팀' <sales@neomagnetic.com>",
      '"Kim, Jun" <kimjjh71@neomagnetic.com>',
    ]);
    assert.deepEqual(parseRecipientList("a@x.com, b@y.com"), ["a@x.com", "b@y.com"]);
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
