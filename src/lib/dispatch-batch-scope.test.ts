import assert from "node:assert/strict";
import test from "node:test";
import type { DispatchBatch } from "./dispatch-batch-scope";

test("DispatchBatch 타입 형태", () => {
  const batch: DispatchBatch = {
    id: "b1",
    date: "2026-10-30",
    createdAt: "2026-10-30T00:00:00.000Z",
    entryIds: ["a", "b"],
  };
  assert.equal(batch.entryIds.length, 2);
});
