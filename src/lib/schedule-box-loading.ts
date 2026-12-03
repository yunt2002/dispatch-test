import { normalizeWholeCount } from "@/lib/format";
import { matchProductLoading } from "@/lib/product-loading";

export type BoxLoadingMode = "unknown" | "shared" | "loose" | "pallet";
export const boxLoadingKey = (id: string) => `schedule_box_loading:${id}`;
export const boxLoadingTargetKey = (id: string) => `schedule_box_loading_target:${id}`;
export function capacityUnits(pallet: number | null | undefined, boxCount: number | null | undefined): number {
  if (boxCount != null && pallet == null) return 0;
  const whole = normalizeWholeCount(pallet);
  return whole != null && whole >= 0 ? whole : 0;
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
 * - 낱개(박스/PLT 기준 없음) → loose
 * - 박스는 있으나 PLT 0·미확정(null) → shared(합적 가정)
 * - unknown은 수동/레거시 전용(등록 경로에서는 쓰지 않음)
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
  return "shared";
}

/** 카드 경고: 박스가 있는데 PLT도 없고 적재 방식도 미확정일 때만. */
export function needsBoxLoadingReview(
  boxCount: number | null | undefined,
  palletCount: number | null | undefined,
  mode: BoxLoadingMode | null | undefined,
): boolean {
  if (boxCount == null || boxCount <= 0) return false;
  if (palletCount != null && palletCount > 0) return false;
  return mode == null || mode === "unknown";
}

function isResolvedBoxLoadingNoise(warning: string): boolean {
  return (
    /PLT 미확정\s*—\s*박스만 있음/.test(warning) ||
    /카드「박스 적재」에서 합적/.test(warning) ||
    /박스 적재 방식과 실제 공간 확인 필요/.test(warning) ||
    /박스 적재 공간·방식 확인 필요/.test(warning) ||
    /낱개 적재 — PLT 환산 없음/.test(warning) ||
    /낱개 박스 — PLT 환산 없음/.test(warning) ||
    /추가 PLT 미확정/.test(warning) ||
    /PLT 미계산\s*—\s*박스 수·중량/.test(warning) ||
    /PLT 미계산\s*—\s*박스\/PLT·중량/.test(warning) ||
    /PLT 미계산 품목\s*\d+건/.test(warning) ||
    /^-\s*:\s*PLT 미계산/.test(warning)
  );
}

/** 등록·저장 시 shared/loose/pallet이면 PLT 미확정·확인 안내를 남기지 않는다. */
export function filterResolvedBoxLoadingWarnings(
  warnings: string[],
  mode: BoxLoadingMode | null | undefined,
): string[] {
  if (mode !== "shared" && mode !== "loose" && mode !== "pallet") return warnings;
  return warnings.filter((warning) => !isResolvedBoxLoadingNoise(warning));
}

/**
 * 화면에 올릴 때 쓰는 경고 정리.
 * DB에 남은 옛 물류·PLT 잔상을 숨기고, 사람 이름이 물류에 들어간 경고도 뺀다.
 */
export function filterDisplayedScheduleWarnings(
  warnings: string[],
  options: {
    mode?: BoxLoadingMode | null;
    palletCount?: number | null;
    isPersonLogisticsWarning?: (quoted: string) => boolean;
  } = {},
): string[] {
  const modeFiltered = filterResolvedBoxLoadingWarnings(warnings, options.mode);
  return modeFiltered.filter((warning) => {
    if (options.palletCount != null && options.palletCount > 0 && /PLT 미계산|PLT 미확정/.test(warning)) {
      return false;
    }
    const person = warning.match(/물류 「([^」]+)」/);
    if (person && options.isPersonLogisticsWarning?.(person[1]!)) return false;
    if (/물류 열 사람 이름/.test(warning)) return false;
    if (/1차 MVP는 자사 차량을 강제하지 않습니다/.test(warning)) return false;
    return true;
  });
}

/** 품목별 박스/PLT 없이 잠정 kg/PLT로 환산한 경고인지. */
export function isProvisionalPltWarning(warning: string): boolean {
  return /잠정\s*\d+(?:\.\d+)?\s*kg\/PLT|품목별 박스\/PLT 미등록|그룹 총중량.+kg\/PLT로 추정/.test(
    warning,
  );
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
    )
    .replace(
      /품목별 박스\/PLT 미등록 — 잠정 (\d+(?:\.\d+)?)kg\/PLT로 중량 환산(?:\s*\(TODO: 실무 확정\))?/g,
      "품목별 박스/PLT 미등록 — 잠정 $1kg/PLT 중량 환산 · 잔여 PLT는 참고용",
    )
    .replace(
      /PLT 일부\/전체는 잠정 (\d+(?:\.\d+)?)kg\/PLT 중량 환산 사용(?:\s*\(TODO: 확정\))?/g,
      "PLT 일부/전체는 잠정 $1kg/PLT 중량 환산 · 잔여 PLT는 참고용",
    )
    .replace(
      /용차\/택배 검토 필요 — 1차 MVP는 자사 차량을 강제하지 않습니다\.?/g,
      "용차/택배 검토 필요",
    );
}
