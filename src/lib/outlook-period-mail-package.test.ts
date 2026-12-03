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
      to: ["ops@company.com"],
      note: "확인 부탁",
      createdAt: "2026-12-03T00:00:00.000Z",
      imageFileNames: ["납품일정사진_12-02(수).png", "납품일정사진_12-03(목).png"],
    });
    assert.equal(mail.version, 1);
    assert.equal(mail.provider, "outlook-desktop");
    assert.equal(mail.displayOnly, true);
    assert.equal(mail.to[0], "ops@company.com");
    assert.match(mail.subject, /납품예상 일정표/);
    assert.match(mail.body, /확인 부탁/);
    assert.match(mail.body, /사진 2장/);
    assert.equal(mail.imageFileNames.length, 2);
    assert.equal(mail.excelFileName, outlookPeriodExcelFileName("2026-12-01", "2026-12-07"));
    assert.match(outlookPeriodPackageZipName("2026-12-01", "2026-12-07"), /\.zip$/);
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
