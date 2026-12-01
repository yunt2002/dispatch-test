import { matchProductLoading } from "@/lib/product-loading";

export type BoxLoadingMode = "unknown" | "shared" | "loose" | "pallet";
export const boxLoadingKey = (id: string) => `schedule_box_loading:${id}`;
export const boxLoadingTargetKey = (id: string) => `schedule_box_loading_target:${id}`;
export function capacityUnits(pallet: number | null | undefined, boxCount: number | null | undefined): number {
  if (boxCount != null && pallet == null) return 0;
  return pallet != null && pallet >= 0 ? pallet : 0;
}
export function isBoxLoadingMode(value: unknown): value is BoxLoadingMode {
  return value === "unknown" || value === "shared" || value === "loose" || value === "pallet";
}
export function boxLoadingPallets(mode: BoxLoadingMode, value: string): number | null {
  if (mode !== "pallet") return 0;
  const amount = Number(value);
  return value.trim() && Number.isInteger(amount) && amount > 0 ? amount : null;
}
export function boxLoadingLabel(mode: BoxLoadingMode | null): string {
  return mode === "shared" ? "기존 PLT 합적" : mode === "loose" ? "별도 박스 적재" : mode === "pallet" ? "별도 PLT 사용" : "적재 방식 확인 필요";
}

/**
 * 등록 시 박스 적재 기본값.
 * - PLT가 이미 있으면 설정 생략(확인 필요 경고 없음)
 * - 낱개(박스/PLT 없음) → loose
 * - 박스는 있으나 PLT 0 → shared(합적 가정)
 * - 그 외만 unknown
 */
export function inferDefaultBoxLoadingMode(input: {
  boxCount: number | null | undefined;
  palletCount: number | null | undefined;
  productCode?: string | null;
  productName?: string | null;
  boxesPerPallet?: number | null;
}): BoxLoadingMode | null {
  if (input.boxCount == null) return null;
  if (input.palletCount != null && input.palletCount > 0) return null;

  const boxesPerPallet =
    input.boxesPerPallet ??
    matchProductLoading(input.productCode ?? null, input.productName ?? null)?.boxesPerPallet ??
    null;

  if (boxesPerPallet == null) return "loose";
  if (input.palletCount === 0) return "shared";
  return "unknown";
}

/** 카드 경고: 박스가 있는데 PLT도 없고 적재 방식도 미확정일 때만. */
export function needsBoxLoadingReview(
  boxCount: number | null | undefined,
  palletCount: number | null | undefined,
  mode: BoxLoadingMode | null | undefined,
): boolean {
  if (boxCount == null) return false;
  if (palletCount != null && palletCount > 0) return false;
  return mode == null || mode === "unknown";
}
/** 기존 일정에 저장된 이전 계산 안내를 현재 확인 문구로 표시한다. */
export function currentLoadingWarning(value: string): string {
  return value
    .replace(
      /(?:낱개 적재 — PLT 환산 없음 · 자리 1칸으로 배정|낱개 박스 — PLT 환산 없음 · 별도 보관 · 자리 1칸)/g,
      "박스 적재 방식과 실제 공간 확인 필요 · 기존 PLT 값 확인",
    )
    .replace(
      /박스수량·중량이 없어 PLT를 계산할 수 없습니다\.?/g,
      "PLT 미계산 — 박스 수·중량 없음. 설정→상품 보강 또는 카드에서 적재 방식 지정",
    )
    .replace(
      /1PLT당 kg 기준이 없어 중량만으로는 PLT를 계산할 수 없습니다\.?/g,
      "PLT 미계산 — 1PLT당 kg 기준 없음. 설정→상품에서 확인",
    )
    .replace(
      /PLT 적재 기준\(품목별 박스\/PLT\)이 없고 중량도 없어 박스→PLT 환산을 하지 않습니다\.\s*\(임의 나눗셈 금지\)/g,
      "PLT 미계산 — 박스/PLT·중량 기준 없음. 설정→상품 보강 또는 카드에서 적재 방식 지정",
    );
}
