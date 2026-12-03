import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { parseJson } from "@/lib/format";

/** 확정에 쓸 차량: 선택 차량 우선, 없으면 추천 차량. */
export function assignedScheduleVehicle(
  entry: { selectedVehicleJson?: string | null; recommendedVehicleJson?: string | null },
): VehicleRecommendation | null {
  return (
    parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null) ??
    parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null)
  );
}

export function scheduleEntryHasAssignedVehicle(
  entry: { selectedVehicleJson?: string | null; recommendedVehicleJson?: string | null },
): boolean {
  return Boolean(assignedScheduleVehicle(entry)?.vehicleTypeId);
}
