import { prisma } from "@/lib/prisma";

export type CostMethod = "fixed" | "distance";

export type DispatchSettings = {
  costMethod: CostMethod;
  /** 1PLT당 kg. 현장 기준 600kg/PLT. */
  kgPerPallet: number;
  kgPerPalletConfirmed: boolean;
};

export const DEFAULT_DISPATCH_SETTINGS: DispatchSettings = {
  costMethod: "fixed",
  kgPerPallet: 600,
  kgPerPalletConfirmed: true,
};

const SETTING_KEYS = ["cost_method", "kg_per_pallet", "kg_per_pallet_confirmed"] as const;

export function parseKgPerPallet(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const kg = Number(String(raw).replace(/,/g, "").trim());
  if (!Number.isFinite(kg) || kg <= 0 || kg > 100000) return null;
  return kg;
}

export function parseCostMethod(raw: string | null | undefined): CostMethod {
  return raw === "distance" ? "distance" : "fixed";
}

export async function getDispatchSettings(): Promise<DispatchSettings> {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: [...SETTING_KEYS] } },
  });
  const map = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    costMethod: parseCostMethod(map.cost_method),
    kgPerPallet: parseKgPerPallet(map.kg_per_pallet) ?? DEFAULT_DISPATCH_SETTINGS.kgPerPallet,
    kgPerPalletConfirmed: map.kg_per_pallet_confirmed === "true",
  };
}

export async function saveDispatchSettings(input: {
  costMethod: CostMethod;
  kgPerPallet: number;
  kgPerPalletConfirmed: boolean;
}): Promise<DispatchSettings> {
  const kgPerPallet = parseKgPerPallet(String(input.kgPerPallet));
  if (kgPerPallet == null) {
    throw new Error("1PLT당 kg는 0보다 크고 100000 이하인 숫자여야 합니다.");
  }
  const costMethod = parseCostMethod(input.costMethod);
  const kgPerPalletConfirmed = Boolean(input.kgPerPalletConfirmed);
  const rows = [
    { key: "cost_method", value: costMethod },
    { key: "kg_per_pallet", value: String(kgPerPallet) },
    { key: "kg_per_pallet_confirmed", value: kgPerPalletConfirmed ? "true" : "false" },
  ];
  await Promise.all(
    rows.map((row) =>
      prisma.appSetting.upsert({
        where: { key: row.key },
        create: row,
        update: { value: row.value },
      }),
    ),
  );
  return { costMethod, kgPerPallet, kgPerPalletConfirmed };
}
