import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  planVisitOrderMove,
  visitOrderDisplayRank,
  visitOrderMoveFlags,
} from "./visit-order-move";

const base = [
  { id: "a", visitOrder: 0, consolidateGroupId: null, vehicleTypeId: "v1", status: "PLANNED" },
  { id: "b", visitOrder: 1, consolidateGroupId: null, vehicleTypeId: "v1", status: "PLANNED" },
  { id: "c", visitOrder: 2, consolidateGroupId: null, vehicleTypeId: "v1", status: "CONFIRMED" },
  { id: "x", visitOrder: 0, consolidateGroupId: null, vehicleTypeId: "v2", status: "PLANNED" },
  { id: "done", visitOrder: 3, consolidateGroupId: null, vehicleTypeId: "v1", status: "DONE" },
];

test("같은 차량 레인에서 이웃과 순서를 바꾼다", () => {
  const up = planVisitOrderMove(base, { id: "b", direction: "up" });
  assert.equal(up.ok, true);
  if (!up.ok) return;
  assert.deepEqual(up.updates, [
    { id: "b", visitOrder: 0 },
    { id: "a", visitOrder: 1 },
  ]);

  const flags = visitOrderMoveFlags(base, "a");
  assert.deepEqual(flags, { canMoveUp: false, canMoveDown: true });
});

test("다른 차량 레인과 완료 건은 이웃으로 보지 않는다", () => {
  const down = planVisitOrderMove(base, { id: "c", direction: "down" });
  assert.equal(down.ok, false);
  assert.deepEqual(visitOrderMoveFlags(base, "c"), { canMoveUp: true, canMoveDown: false });
  assert.deepEqual(visitOrderMoveFlags(base, "done"), { canMoveUp: false, canMoveDown: false });
});

test("합차 묶음은 한 덩어리로 이동한다", () => {
  const rows = [
    { id: "g1", visitOrder: 0, consolidateGroupId: "G", vehicleTypeId: "v1", status: "PLANNED" },
    { id: "g2", visitOrder: 1, consolidateGroupId: "G", vehicleTypeId: "v1", status: "PLANNED" },
    { id: "solo", visitOrder: 2, consolidateGroupId: null, vehicleTypeId: "v1", status: "PLANNED" },
  ];
  const down = planVisitOrderMove(rows, { id: "g1", direction: "down" });
  assert.equal(down.ok, true);
  if (!down.ok) return;
  assert.deepEqual(down.updates, [
    { id: "solo", visitOrder: 0 },
    { id: "g1", visitOrder: 1 },
    { id: "g2", visitOrder: 2 },
  ]);
});

test("방문 순서 숫자는 같은 차량 레인에서 합차를 한 칸으로 센다", () => {
  assert.equal(visitOrderDisplayRank(base, "a"), 1);
  assert.equal(visitOrderDisplayRank(base, "b"), 2);
  assert.equal(visitOrderDisplayRank(base, "c"), 3);
  assert.equal(visitOrderDisplayRank(base, "x"), 1);
  assert.equal(visitOrderDisplayRank(base, "done"), null);

  const grouped = [
    { id: "g1", visitOrder: 0, consolidateGroupId: "G", vehicleTypeId: "v1", status: "PLANNED" },
    { id: "g2", visitOrder: 1, consolidateGroupId: "G", vehicleTypeId: "v1", status: "PLANNED" },
    { id: "solo", visitOrder: 2, consolidateGroupId: null, vehicleTypeId: "v1", status: "PLANNED" },
  ];
  assert.equal(visitOrderDisplayRank(grouped, "g1"), 1);
  assert.equal(visitOrderDisplayRank(grouped, "g2"), 1);
  assert.equal(visitOrderDisplayRank(grouped, "solo"), 2);
});
