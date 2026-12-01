import { strict as assert } from "node:assert";
import { test } from "node:test";
import { boxLoadingKey, boxLoadingTargetKey } from "./schedule-box-loading";
import { transportFeeKey, transportFeeKeyPrefix } from "./external-transport";
import {
  deleteActiveScheduleEntriesAndSettings,
  deleteScheduleEntryAppSettings,
  scheduleEntryAppSettingKeys,
} from "./schedule-entry-settings";

test("일정 AppSetting 키는 박스 적재·타깃을 포함한다", () => {
  assert.deepEqual(scheduleEntryAppSettingKeys(["a", "b"]), [
    boxLoadingKey("a"),
    boxLoadingTargetKey("a"),
    boxLoadingKey("b"),
    boxLoadingTargetKey("b"),
  ]);
  assert.equal(transportFeeKeyPrefix("entry-1").endsWith(":"), true);
  assert.ok(transportFeeKey("entry-1", "external:charter").startsWith(transportFeeKeyPrefix("entry-1")));
});

test("삭제 시 박스적재·운임 키를 함께 지운다", async () => {
  const settings = new Map<string, string>([
    [boxLoadingKey("keep"), "pallet"],
    [boxLoadingKey("gone"), "loose"],
    [boxLoadingTargetKey("gone"), "3"],
    [transportFeeKey("gone", "external:charter"), "120000"],
    [transportFeeKey("gone", "vehicle-1ho"), "0"],
    [transportFeeKey("other", "external:charter"), "1"],
  ]);

  const removed = await deleteScheduleEntryAppSettings(
    {
      async deleteMany({ where }) {
        const before = settings.size;
        for (const key of [...settings.keys()]) {
          const hitExact = where.OR?.some(
            (clause) => "key" in clause && clause.key && "in" in clause.key && clause.key.in?.includes(key),
          );
          const hitPrefix = where.OR?.some(
            (clause) =>
              "key" in clause &&
              clause.key &&
              "startsWith" in clause.key &&
              typeof clause.key.startsWith === "string" &&
              key.startsWith(clause.key.startsWith),
          );
          if (hitExact || hitPrefix) settings.delete(key);
        }
        return { count: before - settings.size };
      },
    },
    ["gone"],
  );

  assert.equal(removed, 4);
  assert.deepEqual([...settings.keys()].sort(), [boxLoadingKey("keep"), transportFeeKey("other", "external:charter")].sort());
});

test("신청·확정만 지우고 설정 키도 정리한다", async () => {
  const entries = [
    { id: "draft", status: "PLANNED" },
    { id: "confirmed", status: "CONFIRMED" },
    { id: "done", status: "DONE" },
  ];
  const settings = new Map([
    [boxLoadingKey("draft"), "unknown"],
    [boxLoadingKey("confirmed"), "loose"],
    [boxLoadingKey("done"), "pallet"],
    [transportFeeKey("draft", "external:courier"), "3000"],
  ]);

  const count = await deleteActiveScheduleEntriesAndSettings(
    {
      scheduleEntry: {
        async findMany({ where }) {
          const statusFilter = (where as { AND: [{}, { status: { in: string[] } }] }).AND[1].status.in;
          return entries.filter((row) => statusFilter.includes(row.status)).map((row) => ({ id: row.id }));
        },
        async deleteMany({ where }) {
          const ids = (where as { id: { in: string[] } }).id.in;
          const before = entries.length;
          for (let i = entries.length - 1; i >= 0; i -= 1) {
            if (ids.includes(entries[i].id)) entries.splice(i, 1);
          }
          return { count: before - entries.length };
        },
      },
      appSetting: {
        async deleteMany({ where }) {
          const before = settings.size;
          for (const key of [...settings.keys()]) {
            const hitExact = where.OR?.some(
              (clause) => "key" in clause && clause.key && "in" in clause.key && clause.key.in?.includes(key),
            );
            const hitPrefix = where.OR?.some(
              (clause) =>
                "key" in clause &&
                clause.key &&
                "startsWith" in clause.key &&
                typeof clause.key.startsWith === "string" &&
                key.startsWith(clause.key.startsWith),
            );
            if (hitExact || hitPrefix) settings.delete(key);
          }
          return { count: before - settings.size };
        },
      },
    },
    { deliveryDate: "2026-11-02" },
  );

  assert.equal(count, 2);
  assert.deepEqual(entries.map((row) => row.id), ["done"]);
  assert.deepEqual([...settings.keys()], [boxLoadingKey("done")]);
});
