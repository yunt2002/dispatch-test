import "server-only";
import { prisma } from "@/lib/prisma";
import {
  hydrateSupplyPlanIsoDates,
  type SupplyPlanDisplaySnapshot,
} from "@/lib/supply-plan-display";

export const SUPPLY_PLAN_DISPLAY_KEY = "supply_plan_display:v1";

function parseSnapshot(value: string): SupplyPlanDisplaySnapshot | null {
  try {
    const data = JSON.parse(value) as SupplyPlanDisplaySnapshot;
    if (!data || !Array.isArray(data.sheets) || typeof data.savedAt !== "string") return null;
    return hydrateSupplyPlanIsoDates(data);
  } catch {
    return null;
  }
}

export async function readSupplyPlanDisplay(): Promise<SupplyPlanDisplaySnapshot | null> {
  const row = await prisma.appSetting.findUnique({
    where: { key: SUPPLY_PLAN_DISPLAY_KEY },
    select: { value: true },
  });
  return row ? parseSnapshot(row.value) : null;
}

export async function writeSupplyPlanDisplay(snapshot: SupplyPlanDisplaySnapshot): Promise<void> {
  const value = JSON.stringify(snapshot);
  await prisma.appSetting.upsert({
    where: { key: SUPPLY_PLAN_DISPLAY_KEY },
    create: { key: SUPPLY_PLAN_DISPLAY_KEY, value },
    update: { value },
  });
}
