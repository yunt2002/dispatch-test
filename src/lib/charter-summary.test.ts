import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { summarizeCharterEntries } from "./charter-summary";

describe("summarizeCharterEntries", () => {
  it("returns empty summary when there are no charter rows", () => {
    const result = summarizeCharterEntries([
      { id: "1", isCharter: false, palletCount: 2, charterFare: 100000 },
    ]);
    assert.deepEqual(result, {
      count: 0,
      pallets: 0,
      totalFare: 0,
      missingFareCount: 0,
      fareTripCount: 0,
      tripCount: 0,
    });
  });

  it("counts a solo charter once and flags missing fare", () => {
    const result = summarizeCharterEntries([
      { id: "a", isCharter: true, palletCount: 3, charterFare: null },
    ]);
    assert.equal(result.count, 1);
    assert.equal(result.pallets, 3);
    assert.equal(result.totalFare, 0);
    assert.equal(result.missingFareCount, 1);
    assert.equal(result.tripCount, 1);
  });

  it("ceils fractional PLT like 0.67 → 1 in the summary", () => {
    const result = summarizeCharterEntries([
      { id: "a", isCharter: true, palletCount: 0.67, charterFare: null },
      { id: "b", isCharter: true, palletCount: 1.2, charterFare: null },
    ]);
    assert.equal(result.pallets, 3);
  });

  it("dedupes repeated fare inside the same consolidate group", () => {
    const result = summarizeCharterEntries([
      {
        id: "a",
        consolidateGroupId: "g1",
        isCharter: true,
        palletCount: 2,
        charterFare: 250000,
      },
      {
        id: "b",
        consolidateGroupId: "g1",
        isCharter: true,
        palletCount: 1,
        charterFare: 250000,
      },
    ]);
    assert.equal(result.count, 2);
    assert.equal(result.pallets, 3);
    assert.equal(result.totalFare, 250000);
    assert.equal(result.missingFareCount, 0);
    assert.equal(result.fareTripCount, 1);
    assert.equal(result.tripCount, 1);
  });

  it("uses the max fare once when a group has conflicting amounts", () => {
    const result = summarizeCharterEntries([
      {
        id: "a",
        consolidateGroupId: "g1",
        isCharter: true,
        palletCount: 1,
        charterFare: 200000,
      },
      {
        id: "b",
        consolidateGroupId: "g1",
        isCharter: true,
        palletCount: 1,
        charterFare: 300000,
      },
    ]);
    assert.equal(result.totalFare, 300000);
    assert.equal(result.fareTripCount, 1);
  });

  it("sums separate trips and keeps missing fare trips out of the total", () => {
    const result = summarizeCharterEntries([
      { id: "a", isCharter: true, palletCount: 1, charterFare: 180000 },
      { id: "b", isCharter: true, palletCount: 2, charterFare: 220000 },
      {
        id: "c",
        consolidateGroupId: "g2",
        isCharter: true,
        palletCount: 4,
        charterFare: null,
      },
    ]);
    assert.equal(result.count, 3);
    assert.equal(result.pallets, 7);
    assert.equal(result.totalFare, 400000);
    assert.equal(result.missingFareCount, 1);
    assert.equal(result.fareTripCount, 2);
    assert.equal(result.tripCount, 3);
  });
});
