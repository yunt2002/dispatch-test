import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { extractShipments, loadWorkbook } from "./delivery-excel";
import { parseExcelDayRegisterRows, recommendExcelDayRow } from "./excel-day-register";
import {
  DELIVERY_HEADERS,
  buildAllSheetsWorkbook,
  buildDateRangeWorkbook,
  buildDeliveryWorkbook,
  dateRangeLabel,
  deliveryMergeSpanMap,
  filterRowsByDateRange,
  formatSheetDate,
  logisticsFromEntry,
  monthSheetName,
  monthTitle,
  sortDeliveryRows,
} from "./delivery-export";

describe("delivery excel export", () => {
  it("날짜별로 1호·2호·스타리아·용차·택배를 모으고 같은 업체 품목을 붙인다", () => {
    const base = { deliveryDate: "2026-12-08", locationName: "인천" };
    const rows = sortDeliveryRows([
      { ...base, customerName: "가", productName: "택배", logistics: "경동택배" },
      { ...base, customerName: "다", productName: "2호", logistics: "2호차" },
      { ...base, customerName: "나", productName: "용차", logistics: "용차 (동해화물)" },
      { ...base, customerName: "가", productName: "1호-1", logistics: "1호 차량(4t)" },
      { ...base, customerName: "가", productName: "1호-2", logistics: "1호차" },
      { ...base, customerName: "가", productName: "스타리아", logistics: "스타리아" },
      { ...base, customerName: "가", productName: "기타", logistics: "별도 운송" },
      { ...base, customerName: "가", productName: "미정", logistics: "" },
      { ...base, deliveryDate: "2026-12-07", customerName: "나", productName: "전날 택배", logistics: "택배" },
    ]);
    assert.deepEqual(rows.map((row) => row.productName), ["전날 택배", "1호-1", "1호-2", "2호", "스타리아", "용차", "택배", "기타", "미정"]);
  });

  it("같은 업체의 다른 운송 수단은 업체·직원 셀을 합치지 않는다", () => {
    const rows = sortDeliveryRows([
      { deliveryDate: "2026-12-08", customerName: "가상 업체", locationName: "인천", logistics: "2호차", staff: "담당자" },
      { deliveryDate: "2026-12-08", customerName: "가상 업체", locationName: "인천", logistics: "1호차", staff: "담당자" },
      { deliveryDate: "2026-12-08", customerName: "가상 업체", locationName: "인천", logistics: "1호차", staff: "담당자" },
    ]);
    const spans = deliveryMergeSpanMap(rows);
    assert.deepEqual(spans.업체명, [2, 0, 1]);
    assert.deepEqual(spans.업체위치, [2, 0, 1]);
    assert.deepEqual(spans.납품직원, [2, 0, 1]);
  });

  it("merges same-day company location and logistics spans", () => {
    const rows = sortDeliveryRows([
      {
        deliveryDate: "2026-12-03",
        customerName: "만도브로제",
        locationName: "인천",
        productName: "품목A",
        logistics: "2호 차량(3.5t)",
      },
      {
        deliveryDate: "2026-12-03",
        customerName: "만도브로제",
        locationName: "인천",
        productName: "품목B",
        logistics: "2호 차량(3.5t)",
      },
      {
        deliveryDate: "2026-12-03",
        customerName: "만도브로제",
        locationName: "인천",
        productName: "품목C",
        logistics: "2호 차량(3.5t)",
      },
      {
        deliveryDate: "2026-12-03",
        customerName: "만도브로제",
        locationName: "인천",
        productName: "품목D",
        logistics: "2호 차량(3.5t)",
      },
      {
        deliveryDate: "2026-12-03",
        customerName: "고려전자",
        locationName: "김해",
        productName: "품목E",
        logistics: "1호 차량(4t)",
      },
    ]);
    const spans = deliveryMergeSpanMap(rows);
    // 한글 정렬: 고려전자 → 만도브로제
    assert.deepEqual(spans.일자, [5, 0, 0, 0, 0]);
    assert.deepEqual(spans.업체명, [1, 4, 0, 0, 0]);
    assert.deepEqual(spans.업체위치, [1, 4, 0, 0, 0]);
    assert.deepEqual(spans.물류, [1, 4, 0, 0, 0]);
    assert.equal(rows[1]?.customerName, "만도브로제");
  });

  it("uses the original month sheet name and title", () => {
    assert.equal(monthSheetName("2026-09-15"), "26년 09월");
    assert.equal(monthTitle("2026-09-15"), "9/1 ~ 9/30 납품 예상 일정표");
  });

  it("prints dates as 9/15(화) not Excel serial numbers", () => {
    assert.equal(formatSheetDate("2026-09-15"), "9/15(화)");
    assert.equal(formatSheetDate("2026-08-31"), "8/31(월)");
  });

  it("writes recommended vehicle into 물류 column", async () => {
    const buffer = await buildDeliveryWorkbook("2026-09-15", [
      {
        deliveryDate: "2026-09-15",
        customerName: "만도브로제",
        locationName: "인천",
        productCode: "P-001",
        productName: "로터",
        quantity: 5040,
        boxCount: 168,
        piecesPerBox: 30,
        recommendedVehicleJson: JSON.stringify({
          vehicleTypeId: "v2",
          vehicleName: "2호차",
          vehicleCount: 1,
          maxWeight: 3500,
        }),
      },
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
    const sheet = wb.getWorksheet("26년 09월");
    assert.ok(sheet);
    assert.equal(sheet.getCell(1, 1).value, "9/1 ~ 9/30 납품 예상 일정표");
    DELIVERY_HEADERS.forEach((label, index) => {
      assert.equal(sheet.getRow(2).getCell(index + 1).value, label);
    });
    assert.equal(sheet.getRow(3).getCell(2).value, "만도브로제");
    assert.equal(sheet.getRow(3).getCell(12).value, null); // PLT
    assert.equal(sheet.getRow(3).getCell(13).value, "2호 차량(3.5t)"); // 물류
    assert.equal(sheet.getRow(3).getCell(1).value, "9/15(화)");
    const headerFill = sheet.getRow(2).getCell(1).fill;
    assert.equal(headerFill.type === "pattern" ? headerFill.fgColor?.argb : undefined, "FFDBE5F1");
    assert.equal(sheet.getRow(3).getCell(10).value, 168);
    assert.equal(sheet.getRow(3).getCell(10).numFmt, "#,##0");
  });

  it("falls back to original logistics when no recommendation", () => {
    assert.equal(
      logisticsFromEntry({
        deliveryDate: "2026-09-15",
        customerName: "A",
        locationName: "울주",
        logistics: "용차",
      }),
      "용차",
    );
  });

  it("prefers manually edited logistics text over selected vehicle label", () => {
    assert.equal(
      logisticsFromEntry({
        deliveryDate: "2026-09-15",
        customerName: "A",
        locationName: "울주",
        logistics: "용차 (동해화물)",
        selectedVehicleJson: JSON.stringify({
          vehicleTypeId: "external:charter",
          vehicleName: "용차",
          vehicleCount: 1,
          maxWeight: 0,
        }),
      }),
      "용차 (동해화물)",
    );
  });

  it("내보낸 엑셀을 바로 읽어 EA·박스·PLT의 숫자와 빈 값을 보존한다", async () => {
    const date = "2026-09-15";
    const base = { deliveryDate: date, customerName: "가상 거래처", locationName: "인천", logistics: "1호차" };
    const input = [
      { ...base, productCode: "PLT", productName: "PLT 품목", quantity: null, boxCount: null, palletCount: 3.5 },
      { ...base, productCode: "BOX", productName: "박스 품목", quantity: 120, boxCount: 12, piecesPerBox: 10, palletCount: 0 },
      { ...base, productCode: "EA", productName: "낱개 품목", quantity: 58000, boxCount: null, palletCount: null },
      { ...base, productCode: "MIX", productName: "실측 박스 품목", quantity: 100, boxCount: 13, piecesPerBox: 10, palletCount: null },
    ];
    const workbook = await loadWorkbook(await buildDeliveryWorkbook(date, input));
    const options = { vehicles: [], regions: new Map() };
    const home = parseExcelDayRegisterRows(workbook, date).map((row) => {
      const { quantity, boxCount, palletCount } = recommendExcelDayRow(row, options);
      return [quantity, boxCount, palletCount];
    });
    const plan = extractShipments(workbook.getWorksheet("26년 09월")!).rows.map((row) => [
      row.quantity, row.boxCount, row.palletCount,
    ]);
    // 소수 PLT는 내보내기·재등록 모두 올림 정수로 맞춘다.
    const expected = [
      [null, null, 4],
      [120, 12, 0],
      [58000, null, null],
      [100, 13, null],
    ];
    assert.deepEqual(home, expected);
    assert.deepEqual(plan, expected);
  });

  it("내보낸 엑셀에 PLT와 용차비용 열이 개정안 순서로 실린다", async () => {
    const date = "2026-11-26";
    const buffer = await buildDeliveryWorkbook(date, [
      {
        deliveryDate: date,
        customerName: "씨앤엠 김해",
        locationName: "김해",
        productName: "CNM SBW",
        quantity: 59400,
        boxCount: 27,
        palletCount: 1,
        logistics: "용차",
        charterFare: 200000,
        deliveryAddress: "김해시 상동로 504",
      },
      {
        deliveryDate: date,
        customerName: "씨앤엠 김해",
        locationName: "김해",
        productName: "CNM ETRS",
        quantity: 47400,
        boxCount: 30,
        palletCount: 1,
        logistics: "용차",
        charterFare: 200000,
      },
      {
        deliveryDate: date,
        customerName: "고려전자",
        locationName: "충주",
        productName: "자차 품목",
        quantity: 100,
        boxCount: 10,
        palletCount: 2,
        logistics: "1호 차량(4t)",
      },
    ]);
    const workbook = await loadWorkbook(buffer);
    const sheet = workbook.getWorksheet("26년 11월")!;
    const headers = sheet.getRow(2).values as Array<string | null | undefined>;
    assert.ok(headers.includes("용차비용"));
    assert.ok(headers.includes("PLT"));
    assert.equal(headers.indexOf("PLT"), 12);
    assert.equal(headers.indexOf("물류"), 13);
    const fareCol = headers.findIndex((value) => value === "용차비용");
    const merges = sheet.model.merges ?? [];
    assert.ok(
      merges.some((range) => {
        const match = String(range).match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
        if (!match || match[1] !== match[3]) return false;
        const col = match[1].split("").reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
        return col === fareCol && Number(match[4]) - Number(match[2]) >= 1;
      }),
      `용차비용 병합 없음: ${JSON.stringify(merges)}`,
    );
    const rows = parseExcelDayRegisterRows(workbook, date);
    assert.deepEqual(
      rows.map((row) => [row.customerName, row.palletCount, row.charterFare, row.vehicleHint]),
      [
        ["고려전자", 2, null, "1호차"],
        ["씨앤엠 김해", 1, 200000, "용차"],
        ["씨앤엠 김해", 1, 200000, "용차"],
      ],
    );
  });

  it("writes one original-style sheet per month", async () => {
    const buffer = await buildAllSheetsWorkbook(
      [
        {
          deliveryDate: "2026-09-16",
          customerName: "만도브로제",
          locationName: "인천",
          boxCount: 10,
        },
        {
          deliveryDate: "2026-10-02",
          customerName: "만도브로제",
          locationName: "인천",
          boxCount: 8,
        },
      ],
      "2026-09-16",
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
    assert.deepEqual(
      wb.worksheets.map((sheet) => sheet.name),
      ["26년 09월", "26년 10월"],
    );
    assert.equal(wb.getWorksheet("26년 09월")?.getCell(1, 1).value, "9/1 ~ 9/30 납품 예상 일정표");
    assert.equal(wb.getWorksheet("26년 10월")?.getCell(1, 1).value, "10/1 ~ 10/31 납품 예상 일정표");
    assert.equal(wb.getWorksheet("26년 10월")?.getRow(3).getCell(1).value, "10/2(금)");
  });

  it("filters and builds a date-range workbook", async () => {
    const rows = [
      {
        deliveryDate: "2026-12-01",
        customerName: "A",
        locationName: "인천",
        boxCount: 1,
      },
      {
        deliveryDate: "2026-12-03",
        customerName: "B",
        locationName: "아산",
        boxCount: 2,
      },
      {
        deliveryDate: "2026-12-10",
        customerName: "C",
        locationName: "창원",
        boxCount: 3,
      },
    ];
    assert.deepEqual(
      filterRowsByDateRange(rows, "2026-12-02", "2026-12-09").map((row) => row.deliveryDate),
      ["2026-12-03"],
    );
    assert.equal(dateRangeLabel("2026-12-01", "2026-12-07"), "12/1(화)~12/7(월)");
    const buffer = await buildDateRangeWorkbook("2026-12-01", "2026-12-07", rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
    assert.equal(wb.worksheets.length, 1);
    assert.equal(wb.worksheets[0]?.rowCount, 4); // title + header + 2 data rows in range? 12/1 and 12/3
  });
});
