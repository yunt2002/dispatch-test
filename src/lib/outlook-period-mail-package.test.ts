import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildOutlookPeriodMailJson,
  outlookPeriodExcelFileName,
  outlookPeriodPackageZipName,
} from "./outlook-period-mail-package";
import { buildZipStore, crc32 } from "./zip-store";

describe("outlook period mail package", () => {
  it("builds mail.json with excel file name and draft-only default", () => {
    const mail = buildOutlookPeriodMailJson({
      start: "2026-12-01",
      end: "2026-12-07",
      from: "sender@neomagnetic.com",
      to: ["sales@neomagnetic.com", "ops@company.com"],
      cc: ["lee@neomagnetic.com"],
      note: "확인 부탁",
      createdAt: "2026-12-03T00:00:00.000Z",
      imageFileNames: ["납품일정사진_12-01(화)~12-07(월).png"],
    });
    assert.equal(mail.version, 1);
    assert.equal(mail.provider, "outlook-desktop");
    assert.equal(mail.displayOnly, true);
    assert.equal(mail.from, "sender@neomagnetic.com");
    assert.equal(mail.to[0], '"영업관리팀" <sales@neomagnetic.com>');
    assert.equal(mail.to[1], "ops@company.com");
    assert.deepEqual(mail.cc, ['"이연숙 부장님" <lee@neomagnetic.com>']);
    assert.match(mail.subject, /납품예상 일정표 12\/01\(화\)~12\/07\(월\)/);
    assert.match(mail.bodyBeforeImage, /■ 보내는 사람\nsender@neomagnetic\.com/);
    assert.match(mail.bodyBeforeImage, /■ 받는 사람\n"영업관리팀" <sales@neomagnetic\.com>\nops@company\.com/);
    assert.match(mail.bodyBeforeImage, /■ 참조\n"이연숙 부장님" <lee@neomagnetic\.com>/);
    assert.match(mail.bodyBeforeImage, /확인 부탁/);
    assert.match(mail.bodyAfterImage, /감사합니다/);
    assert.match(mail.bodyAfterImage, /영업관리팀/);
    assert.doesNotMatch(mail.bodyAfterImage, /유가영|gyyoo@|Tel :/i);
    assert.equal(mail.imageFileNames.length, 1);
    assert.equal(mail.excelFileName, outlookPeriodExcelFileName("2026-12-01", "2026-12-07"));
    // 파일명에서는 `/` → `-` 치환, 본문·제목은 0채움 유지
    assert.match(mail.excelFileName, /12-01\(화\)~12-07\(월\)/);
    assert.match(outlookPeriodPackageZipName("2026-12-01", "2026-12-07"), /12-01\(화\)~12-07\(월\).*\.zip$/);
  });
});

describe("zip store", () => {
  it("packs two files with stable crc", () => {
    const a = new TextEncoder().encode('{"ok":true}\n');
    const b = new Uint8Array([1, 2, 3, 4]);
    const zip = buildZipStore([
      { name: "mail.json", data: a },
      { name: "sheet.xlsx", data: b },
    ]);
    assert.ok(zip.length > 40);
    assert.equal(zip[0], 0x50);
    assert.equal(zip[1], 0x4b);
    assert.equal(crc32(a), crc32(a));
  });
});
