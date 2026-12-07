import assert from "node:assert/strict";
import { test } from "node:test";
import { periodMailSnapshot } from "./period-mail-snapshot";

test("detects changed, added, and removed schedule entries", () => {
  const row = { id: "1", deliveryDate: "2026-12-07", customerName: "A", locationName: "Seoul", quantity: 10 };
  const preview = periodMailSnapshot([row]);
  assert.equal(preview, periodMailSnapshot([{ ...row, unrelated: "ignored" }]));
  assert.notEqual(preview, periodMailSnapshot([{ ...row, quantity: 11 }]));
  assert.notEqual(preview, periodMailSnapshot([row, { ...row, id: "2" }]));
  assert.notEqual(preview, periodMailSnapshot([]));
});
