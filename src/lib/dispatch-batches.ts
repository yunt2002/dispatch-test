import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { DispatchBatch } from "@/lib/dispatch-batch-scope";
import {
  assignedScheduleVehicle,
  scheduleEntryHasAssignedVehicle,
} from "@/lib/schedule-confirm-vehicle";

const batchPrefix = (date: string) => `dispatch_batch:${date}:`;

/**
 * 실제로 확정된 일정과 배차 묶음을 한 트랜잭션으로 기록한다.
 * - 차량(선택·추천) 없는 건은 확정하지 않는다.
 * - 합차 그룹은 전부 차량이 있을 때만 통째로 확정한다(부분 확정 금지).
 */
export async function confirmDispatchBatch(date: string, where: Prisma.ScheduleEntryWhereInput): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const selected = await tx.scheduleEntry.findMany({
      where: { AND: [where, { deliveryDate: date, status: "PLANNED" }] },
      select: {
        id: true,
        consolidateGroupId: true,
        selectedVehicleJson: true,
        recommendedVehicleJson: true,
      },
      orderBy: { id: "asc" },
    });
    if (!selected.length) return 0;

    const groupIds = [
      ...new Set(selected.map((entry) => entry.consolidateGroupId).filter(Boolean)),
    ] as string[];
    const siblings = groupIds.length
      ? await tx.scheduleEntry.findMany({
          where: {
            deliveryDate: date,
            status: "PLANNED",
            consolidateGroupId: { in: groupIds },
          },
          select: {
            id: true,
            consolidateGroupId: true,
            selectedVehicleJson: true,
            recommendedVehicleJson: true,
          },
        })
      : [];

    const byId = new Map(selected.map((entry) => [entry.id, entry]));
    for (const sibling of siblings) {
      byId.set(sibling.id, sibling);
    }
    const candidates = [...byId.values()];

    const blockedGroups = new Set<string>();
    for (const entry of candidates) {
      if (!entry.consolidateGroupId) continue;
      if (!scheduleEntryHasAssignedVehicle(entry)) {
        blockedGroups.add(entry.consolidateGroupId);
      }
    }

    const confirmedIds: string[] = [];
    for (const entry of candidates) {
      if (entry.consolidateGroupId && blockedGroups.has(entry.consolidateGroupId)) continue;
      if (!scheduleEntryHasAssignedVehicle(entry)) continue;
      const assigned = assignedScheduleVehicle(entry);
      const data: { status: "CONFIRMED"; selectedVehicleJson?: string } = { status: "CONFIRMED" };
      if (!entry.selectedVehicleJson?.trim() && assigned) {
        data.selectedVehicleJson = JSON.stringify(assigned);
      }
      const updated = await tx.scheduleEntry.updateMany({
        where: { id: entry.id, deliveryDate: date, status: "PLANNED" },
        data,
      });
      if (updated.count) confirmedIds.push(entry.id);
    }

    if (confirmedIds.length) {
      const batch: DispatchBatch = {
        id: randomUUID(),
        date,
        createdAt: new Date().toISOString(),
        entryIds: confirmedIds,
      };
      await tx.appSetting.create({
        data: { key: batchPrefix(date) + batch.id, value: JSON.stringify(batch) },
      });
    }
    return confirmedIds.length;
  });
}
