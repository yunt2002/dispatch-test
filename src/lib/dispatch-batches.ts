import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { DispatchBatch } from "@/lib/dispatch-batch-scope";

const batchPrefix = (date: string) => `dispatch_batch:${date}:`;

/** 실제로 확정된 일정과 배차 묶음을 한 트랜잭션으로 기록한다. */
export async function confirmDispatchBatch(date: string, where: Prisma.ScheduleEntryWhereInput): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const entries = await tx.scheduleEntry.findMany({ where: { AND: [where, { deliveryDate: date, status: "PLANNED" }] }, select: { id: true }, orderBy: { id: "asc" } });
    const confirmedIds: string[] = [];
    for (const entry of entries) {
      const updated = await tx.scheduleEntry.updateMany({ where: { id: entry.id, deliveryDate: date, status: "PLANNED" }, data: { status: "CONFIRMED" } });
      if (updated.count) confirmedIds.push(entry.id);
    }
    if (confirmedIds.length) {
      const batch: DispatchBatch = { id: randomUUID(), date, createdAt: new Date().toISOString(), entryIds: confirmedIds };
      await tx.appSetting.create({ data: { key: batchPrefix(date) + batch.id, value: JSON.stringify(batch) } });
    }
    return confirmedIds.length;
  });
}
