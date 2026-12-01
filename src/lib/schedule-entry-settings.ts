import type { Prisma } from "@prisma/client";
import { boxLoadingKey, boxLoadingTargetKey } from "@/lib/schedule-box-loading";
import { transportFeeKeyPrefix } from "@/lib/external-transport";

/** 일정 id에 묶인 AppSetting 키(박스 적재·타깃 + 운임 prefix). */
export function scheduleEntryAppSettingKeys(entryIds: string[]): string[] {
  return entryIds.flatMap((id) => [boxLoadingKey(id), boxLoadingTargetKey(id)]);
}

export async function deleteScheduleEntryAppSettings(
  appSetting: {
    deleteMany(args: { where: Prisma.AppSettingWhereInput }): Promise<{ count: number }>;
  },
  entryIds: string[],
): Promise<number> {
  const unique = [...new Set(entryIds.map((id) => id.trim()).filter(Boolean))];
  if (!unique.length) return 0;

  const exactKeys = scheduleEntryAppSettingKeys(unique);
  const result = await appSetting.deleteMany({
    where: {
      OR: [
        { key: { in: exactKeys } },
        ...unique.map((id) => ({ key: { startsWith: transportFeeKeyPrefix(id) } })),
      ],
    },
  });
  return result.count;
}

/**
 * 신청·확정 일정을 지우고 해당 id의 박스적재·운임 AppSetting도 함께 제거한다.
 */
export async function deleteActiveScheduleEntriesAndSettings(
  db: {
    scheduleEntry: {
      findMany(args: {
        where: Prisma.ScheduleEntryWhereInput;
        select: { id: true };
      }): Promise<{ id: string }[]>;
      deleteMany(args: { where: Prisma.ScheduleEntryWhereInput }): Promise<{ count: number }>;
    };
    appSetting: {
      deleteMany(args: { where: Prisma.AppSettingWhereInput }): Promise<{ count: number }>;
    };
  },
  where: Prisma.ScheduleEntryWhereInput,
): Promise<number> {
  const rows = await db.scheduleEntry.findMany({
    where: { AND: [where, { status: { in: ["PLANNED", "CONFIRMED"] } }] },
    select: { id: true },
  });
  const ids = rows.map((row) => row.id);
  if (!ids.length) return 0;

  const deleted = await db.scheduleEntry.deleteMany({ where: { id: { in: ids } } });
  if (deleted.count) await deleteScheduleEntryAppSettings(db.appSetting, ids);
  return deleted.count;
}
