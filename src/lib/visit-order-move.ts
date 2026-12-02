const ACTIVE = new Set(["PLANNED", "CONFIRMED"]);

export type VisitOrderEntry = {
  id: string;
  visitOrder: number | null;
  consolidateGroupId: string | null;
  vehicleTypeId: string | null;
  status: string;
};

export type VisitOrderMoveResult =
  | { ok: true; updates: { id: string; visitOrder: number }[] }
  | { ok: false; error: string };

type Unit = {
  key: string;
  ids: string[];
};

function sortEntries(entries: VisitOrderEntry[]): VisitOrderEntry[] {
  return [...entries].sort((a, b) => {
    const ao = a.visitOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.visitOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.id.localeCompare(b.id);
  });
}

function buildUnits(lane: VisitOrderEntry[]): Unit[] {
  const units: Unit[] = [];
  const seenGroups = new Set<string>();
  for (const entry of lane) {
    if (entry.consolidateGroupId) {
      if (seenGroups.has(entry.consolidateGroupId)) continue;
      seenGroups.add(entry.consolidateGroupId);
      const members = lane.filter((row) => row.consolidateGroupId === entry.consolidateGroupId);
      units.push({ key: `group:${entry.consolidateGroupId}`, ids: members.map((row) => row.id) });
      continue;
    }
    units.push({ key: `item:${entry.id}`, ids: [entry.id] });
  }
  return units;
}

function laneFor(entries: VisitOrderEntry[], target: VisitOrderEntry): VisitOrderEntry[] {
  return sortEntries(
    entries.filter(
      (row) =>
        ACTIVE.has(row.status) &&
        (row.vehicleTypeId ?? null) === (target.vehicleTypeId ?? null),
    ),
  );
}

/** 같은 차량 레인에서 이웃 단위와 순서를 바꾼 뒤 visitOrder를 다시 매긴다. */
export function planVisitOrderMove(
  entries: VisitOrderEntry[],
  input: { id: string; direction: "up" | "down" },
): VisitOrderMoveResult {
  const target = entries.find((row) => row.id === input.id);
  if (!target) return { ok: false, error: "이동할 일정을 찾지 못했습니다." };
  if (!ACTIVE.has(target.status)) {
    return { ok: false, error: "신청·확정 일정만 순서를 바꿀 수 있습니다." };
  }

  const lane = laneFor(entries, target);
  const units = buildUnits(lane);
  const index = units.findIndex((unit) => unit.ids.includes(input.id));
  if (index < 0) return { ok: false, error: "이동할 일정을 찾지 못했습니다." };

  const swapWith = input.direction === "up" ? index - 1 : index + 1;
  if (swapWith < 0 || swapWith >= units.length) {
    return { ok: false, error: input.direction === "up" ? "이미 맨 앞입니다." : "이미 맨 뒤입니다." };
  }

  const nextUnits = [...units];
  [nextUnits[index], nextUnits[swapWith]] = [nextUnits[swapWith], nextUnits[index]];

  const byId = new Map(lane.map((row) => [row.id, row]));
  const updates: { id: string; visitOrder: number }[] = [];
  let order = 0;
  for (const unit of nextUnits) {
    for (const id of unit.ids) {
      const row = byId.get(id);
      if (!row) continue;
      if (row.visitOrder !== order) updates.push({ id, visitOrder: order });
      order += 1;
    }
  }
  return { ok: true, updates };
}

export function visitOrderMoveFlags(
  entries: VisitOrderEntry[],
  id: string,
): { canMoveUp: boolean; canMoveDown: boolean } {
  const target = entries.find((row) => row.id === id);
  if (!target || !ACTIVE.has(target.status)) {
    return { canMoveUp: false, canMoveDown: false };
  }
  const units = buildUnits(laneFor(entries, target));
  const index = units.findIndex((unit) => unit.ids.includes(id));
  if (index < 0) return { canMoveUp: false, canMoveDown: false };
  return {
    canMoveUp: index > 0,
    canMoveDown: index < units.length - 1,
  };
}

/** 같은 차량 레인에서 합차 묶음을 한 칸으로 센 방문 순서(1부터). */
export function visitOrderDisplayRank(
  entries: VisitOrderEntry[],
  id: string,
): number | null {
  const target = entries.find((row) => row.id === id);
  if (!target || !ACTIVE.has(target.status)) return null;
  const units = buildUnits(laneFor(entries, target));
  const index = units.findIndex((unit) => unit.ids.includes(id));
  return index < 0 ? null : index + 1;
}
