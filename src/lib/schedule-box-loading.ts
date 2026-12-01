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
