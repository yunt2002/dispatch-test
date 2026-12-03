import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignedScheduleVehicle,
  scheduleEntryHasAssignedVehicle,
} from "./schedule-confirm-vehicle";

test("선택·추천 차량이 없으면 확정 대상이 아니다", () => {
  assert.equal(scheduleEntryHasAssignedVehicle({}), false);
  assert.equal(
    scheduleEntryHasAssignedVehicle({ selectedVehicleJson: null, recommendedVehicleJson: null }),
    false,
  );
  assert.equal(
    scheduleEntryHasAssignedVehicle({ selectedVehicleJson: "{}", recommendedVehicleJson: null }),
    false,
  );
});

test("추천만 있어도 확정 가능하고, 선택이 있으면 선택을 쓴다", () => {
  const recommended = JSON.stringify({
    vehicleTypeId: "vehicle-1ho-4t",
    vehicleName: "1호차",
    vehicleCount: 1,
    maxPallet: 8,
    maxWeight: 4000,
    loadingRate: 50,
    primaryRegionType: "LOCAL",
    boxPreferred: false,
  });
  const selected = JSON.stringify({
    vehicleTypeId: "vehicle-2ho-3-5t",
    vehicleName: "2호차",
    vehicleCount: 1,
    maxPallet: 6,
    maxWeight: 3500,
    loadingRate: 40,
    primaryRegionType: "METROPOLITAN",
    boxPreferred: false,
  });
  assert.equal(
    scheduleEntryHasAssignedVehicle({ selectedVehicleJson: null, recommendedVehicleJson: recommended }),
    true,
  );
  assert.equal(
    assignedScheduleVehicle({ selectedVehicleJson: null, recommendedVehicleJson: recommended })?.vehicleName,
    "1호차",
  );
  assert.equal(
    assignedScheduleVehicle({ selectedVehicleJson: selected, recommendedVehicleJson: recommended })?.vehicleName,
    "2호차",
  );
});
