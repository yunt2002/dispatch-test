"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { bool, text } from "@/lib/form";
import { parseCostMethod, parseKgPerPallet, saveDispatchSettings } from "@/lib/settings";

export async function updateDispatchSettings(formData: FormData) {
  const kgPerPallet = parseKgPerPallet(text(formData, "kgPerPallet"));
  if (kgPerPallet == null) {
    redirect("/settings?error=" + encodeURIComponent("1PLT당 kg는 0보다 큰 숫자로 입력하세요."));
  }

  try {
    await saveDispatchSettings({
      costMethod: parseCostMethod(text(formData, "costMethod")),
      kgPerPallet,
      kgPerPalletConfirmed: bool(formData, "kgPerPalletConfirmed"),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "배차 기준을 저장하지 못했습니다.";
    redirect("/settings?error=" + encodeURIComponent(message));
  }

  revalidatePath("/");
  revalidatePath("/settings");
  redirect("/settings?ok=" + encodeURIComponent("배차 기준을 저장했습니다."));
}
