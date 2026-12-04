import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPeriodMailBody,
  buildPeriodMailBodyParts,
  buildPeriodMailHtml,
  formatMailSheetDate,
  formatPeriodMailRoster,
  PERIOD_MAIL_IMAGE_CID,
  PERIOD_MAIL_SIGNATURE,
  periodMailRangeLabel,
} from "./period-mail-body";
import { parsePeriodMailPngBase64, PERIOD_MAIL_PNG_MAX_BYTES } from "./period-mail-image";
import {
  defaultPeriodMailCcEmails,
  defaultPeriodMailToEmails,
  extractEmailAddress,
  parseRecipientList,
  periodMailInlineImageStyle,
  periodMailRecipientLinesForUi,
  shouldUseFactoryPeriodMailTo,
} from "./period-mail-shared";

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

  it("formats from/to/cc as a vertical roster", () => {
    const roster = formatPeriodMailRoster({
      from: "ops@neomagnetic.com",
      to: ["a@company.com", "b@company.com"],
      cc: ["cc@company.com"],
    });
    assert.match(roster, /^■ 보내는 사람\nops@neomagnetic\.com/);
    assert.match(roster, /■ 받는 사람\na@company\.com\nb@company\.com/);
    assert.match(roster, /■ 참조\ncc@company\.com/);
  });

  it("places roster and optional note before the image section", () => {
    const parts = buildPeriodMailBodyParts("2026-12-02", "2026-12-02", {
      note: " 확인 부탁  ",
      roster: { from: "ops@neo.com", to: ["a@x.com"] },
    });
    assert.match(parts.beforeImage, /^■ 보내는 사람\nops@neo\.com/);
    assert.match(parts.beforeImage, /유첨과 같이 12\/02\(수\) 납품 일정표/);
    assert.match(parts.beforeImage, /확인 부탁$/);
    assert.match(parts.afterImage, /^감사합니다\./);
    assert.doesNotMatch(parts.afterImage, /확인 부탁/);
  });

  it("builds HTML with capped image width between intro and signature", () => {
    const html = buildPeriodMailHtml("2026-12-02", "2026-12-09", {
      note: `<확인> & "메모"`,
      roster: { from: "ops@neo.com", to: ["a@x.com"] },
    });
    assert.match(html, /■ 보내는 사람/);
    assert.match(html, /수신자 제위,/);
    assert.match(html, /&lt;확인&gt; &amp; &quot;메모&quot;/);
    assert.match(html, new RegExp(`src="cid:${PERIOD_MAIL_IMAGE_CID}"`));
    assert.match(html, new RegExp(periodMailInlineImageStyle().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(html, /감사합니다\./);
    assert.match(html, /영업관리팀/);
    assert.doesNotMatch(html, /유가영|gyyoo@/i);
    assert.doesNotMatch(html, /<확인>/);
    const rosterAt = html.indexOf("■ 보내는 사람");
    const introAt = html.indexOf("수신자 제위");
    const imageAt = html.indexOf(`src="cid:${PERIOD_MAIL_IMAGE_CID}"`);
    const thanksAt = html.indexOf("감사합니다");
    assert.ok(rosterAt >= 0 && introAt > rosterAt && imageAt > introAt && thanksAt > imageAt);
  });
});

describe("period mail default roster", () => {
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
