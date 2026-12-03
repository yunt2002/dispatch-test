import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import {
  buildTripScheduleWorkbook,
  formatPltOrLoose,
  groupTripSchedule,
  tripBucketForEntry,
} from "./trip-schedule-export";

test("차량명·물류로 1호·2호·용차 버킷을 나눈다", () => {
  assert.equal(
    tripBucketForEntry({
      deliveryDate: "2026-11-26",
      locationName: "광주",
      customerName: "BMC",
      selectedVehicleJson: JSON.stringify({ vehicleName: "1호차", vehicleTypeId: "v1", vehicleCount: 1 }),
    }),
    "1호차",
  );
  assert.equal(
    tripBucketForEntry({
      deliveryDate: "2026-11-26",
      locationName: "아산",
      customerName: "현담",
      logistics: "2호 차량(3.5t)",
    }),
    "2호차",
  );
  assert.equal(
    tripBucketForEntry({
      deliveryDate: "2026-11-26",
      locationName: "창원",
      customerName: "GMB",
      selectedVehicleJson: JSON.stringify({
        vehicleName: "용차",
        vehicleTypeId: "external:charter",
        vehicleCount: 1,
      }),
    }),
    "용차",
  );
  assert.equal(
    tripBucketForEntry({
      deliveryDate: "2026-11-26",
      locationName: "서울",
      customerName: "X",
      selectedVehicleJson: JSON.stringify({
        vehicleName: "택배",
        vehicleTypeId: "external:courier",
        vehicleCount: 1,
      }),
    }),
    null,
  );
});

test("PLT/낱개 표기와 가로 그룹핑", () => {
  assert.equal(formatPltOrLoose({ palletCount: 2, boxCount: 120 }), "2PLT");
  assert.equal(formatPltOrLoose({ palletCount: 0.67, boxCount: 40 }), "1PLT");
  assert.equal(formatPltOrLoose({ palletCount: 0, boxCount: 10 }), "낱개");
  const grouped = groupTripSchedule([
    {
      deliveryDate: "2026-11-26",
      locationName: "광주",
      customerName: "BMC",
      productName: "IDB2",
      boxCount: 48,
      palletCount: 1,
      deliveryAddress: "광주광역시 광산구 손재로287번길 153",
      selectedVehicleJson: JSON.stringify({ vehicleName: "1호차", vehicleTypeId: "v1", vehicleCount: 1 }),
    },
    {
      deliveryDate: "2026-11-26",
      locationName: "창원",
      customerName: "GMB",
      productName: "PURGE",
      boxCount: 50,
      palletCount: 1,
      charterFare: 500000,
      charterCompany: "금수레",
      deliveryAddress: "경상남도 창원시 성산구 웅남로 618",
      selectedVehicleJson: JSON.stringify({
        vehicleName: "용차",
        vehicleTypeId: "external:charter",
        vehicleCount: 1,
      }),
    },
  ]);
  assert.equal(grouped.own1.length, 1);
  assert.equal(grouped.own1[0].address, "광주광역시 광산구 손재로287번길 153");
  assert.equal(grouped.charter[0].fare, 500000);
  assert.equal(grouped.charter[0].charterCompany, "금수레");
  assert.equal(grouped.charter[0].address, "경상남도 창원시 성산구 웅남로 618");
});

test("가로형 납품일정 시트가 1호·2호·용차 헤더와 주소 열을 갖는다", async () => {
  const buffer = await buildTripScheduleWorkbook("2026-11-26", [
    {
      deliveryDate: "2026-11-26",
      locationName: "광주",
      customerName: "BMC",
      productName: "IDB2",
      boxCount: 48,
      palletCount: 1,
      deliveryAddress: "광주광역시 광산구 손재로287번길 153",
      selectedVehicleJson: JSON.stringify({ vehicleName: "1호차", vehicleTypeId: "v1", vehicleCount: 1 }),
    },
  ]);
  const wb = new ExcelJS.Workbook();
  // ExcelJS Buffer 타입이 Node Buffer와 충돌해 any로 로드한다.
  await wb.xlsx.load(buffer as never);
  const sheet = wb.getWorksheet("납품일정");
  assert.ok(sheet);
  assert.equal(String(sheet!.getCell(1, 1).value ?? ""), "1호차");
  assert.equal(String(sheet!.getCell(1, 8).value ?? ""), "2호차");
  assert.equal(String(sheet!.getCell(1, 15).value ?? ""), "용차");
  assert.equal(String(sheet!.getCell(2, 4).value ?? ""), "주소");
  assert.equal(String(sheet!.getCell(2, 23).value ?? ""), "용차업체명");
  assert.equal(String(sheet!.getCell(3, 3).value ?? ""), "BMC");
  assert.equal(String(sheet!.getCell(3, 4).value ?? ""), "광주광역시 광산구 손재로287번길 153");
});
