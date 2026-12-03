import { strict as assert } from "node:assert";
import { test } from "node:test";
import ExcelJS from "exceljs";
import {
  EXCEL_DAY_PRESERVED_STATUSES,
  EXCEL_DAY_REPLACE_WHERE,
  dedupeExcelDayRegisterRows,
  isExcelDayReplaceableEntry,
  logisticsIsTitleOnly,
  logisticsLooksLikePersonName,
  logisticsVehicleHint,
  missingLocationNames,
  missingProductNames,
  normalizeExcelDayLogisticsRow,
  palletCountFromProductLabel,
  parseExcelDayRegisterRows,
  recommendExcelDayRow,
  resolveExcelDayLocationName,
  summarizeExcelDayRegisterRows,
} from "./excel-day-register";
import { excelUploadError } from "./excel-upload";
import {
  extractNoteCharterCompany,
  extractNoteCharterFare,
  setNoteCharterCompany,
  setNoteCharterFare,
} from "./schedule-note-fields";
import { explicitScheduleVehicleReason } from "./schedule-vehicle-source";

test("물류 열을 자사 차량·용차·택배로 매핑한다", () => {
  assert.equal(logisticsVehicleHint("1호 차량(5t)"), "1호차");
  assert.equal(logisticsVehicleHint("2호차"), "2호차");
  assert.equal(logisticsVehicleHint("스타리아"), "스타리아");
  assert.equal(logisticsVehicleHint("용차"), "용차");
  assert.equal(logisticsVehicleHint("외부 차량"), "용차");
  assert.equal(logisticsVehicleHint("경동택배"), "택배");
  assert.equal(logisticsVehicleHint("택배"), "택배");
  assert.equal(logisticsVehicleHint(""), null);
  assert.equal(logisticsVehicleHint("미정"), null);
  assert.equal(logisticsLooksLikePersonName("본부장님"), true);
  assert.equal(logisticsIsTitleOnly("본부장님"), true);
  assert.equal(logisticsLooksLikePersonName("홍길동 과장"), true);
  assert.equal(logisticsIsTitleOnly("홍길동 과장"), false);
  assert.equal(logisticsLooksLikePersonName("1호 차량"), false);
  const titleOnly = normalizeExcelDayLogisticsRow({
    rowNumber: 1,
    deliveryDate: "2026-12-03",
    customerName: "BMC",
    locationName: "광주",
    productName: "A",
    productCode: "",
    quantity: 1,
    boxCount: 1,
    logistics: "본부장님",
    staff: null,
    address: null,
    vehicleHint: null,
  });
  assert.equal(titleOnly.logisticsMovedToStaff, false);
  assert.equal(titleOnly.staff, null);
  assert.equal(titleOnly.logistics, "");
  assert.equal(titleOnly.vehicleHint, null);
  const named = normalizeExcelDayLogisticsRow({
    rowNumber: 2,
    deliveryDate: "2026-12-03",
    customerName: "BMC",
    locationName: "광주",
    productName: "A",
    productCode: "",
    quantity: 1,
    boxCount: 1,
    logistics: "홍길동 과장",
    staff: null,
    address: null,
    vehicleHint: null,
  });
  assert.equal(named.logisticsMovedToStaff, true);
  assert.equal(named.staff, "홍길동 과장");
  assert.equal(named.logistics, "");
  assert.equal(palletCountFromProductLabel("EWP 트레이 제작분 수령 (3 PLTS)"), 3);
  assert.equal(palletCountFromProductLabel("일반 품목"), null);
});

test("선택한 납품일 행만 추출한다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow(["일자", "업체명", "업체위치", "품명", "수량 합계", "박스수량", "물류", "비고 / 개별화물 도착지"]);
  sheet.addRow(["11/25", "거래처A", "안양", "품목A", 10, 2, "1호 차량", "경기도 안양시 만안구 덕천로152번길 25"]);
  sheet.addRow(["11/25", "거래처B", "김해", "품목B", 5, null, "용차", null]);
  sheet.addRow(["11/26", "거래처C", "대구", "품목C", 3, 1, "2호 차량", null]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-11-25");
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.customerName),
    ["거래처A", "거래처B"],
  );
  assert.equal(rows[0].vehicleHint, "1호차");
  assert.equal(rows[0].address, "경기도 안양시 만안구 덕천로152번길 25");
  assert.equal(rows[1].vehicleHint, "용차");
  const options = { vehicles: [], regions: new Map() };
  const noBox = recommendExcelDayRow(rows[1], options);
  assert.deepEqual([noBox.quantity, noBox.boxCount, noBox.palletCount], [5, null, null]);
  const withBox = recommendExcelDayRow(rows[0], options);
  assert.deepEqual([withBox.quantity, withBox.boxCount, withBox.palletCount], [10, 2, 0]);
});

test("기간·전체 납품일을 읽을 수 있다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow(["일자", "업체명", "업체위치", "품명", "수량 합계", "박스수량", "물류"]);
  sheet.addRow(["11/25", "거래처A", "안양", "품목A", 10, 2, "1호 차량"]);
  sheet.addRow(["11/26", "거래처C", "대구", "품목C", 3, 1, "2호 차량"]);
  sheet.addRow(["11/27", "거래처D", "광주", "품목D", 4, 1, "용차"]);
  const all = parseExcelDayRegisterRows(workbook, {});
  assert.equal(all.length, 3);
  const ranged = parseExcelDayRegisterRows(workbook, { start: "2026-11-26", end: "2026-11-27" });
  assert.deepEqual(
    ranged.map((row) => row.deliveryDate),
    ["2026-11-26", "2026-11-27"],
  );
});

test("같은 일자·업체에서 물류 빈 칸은 앞 행 값을 이어 받는다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow(["일자", "업체명", "업체위치", "품명", "수량 합계", "박스수량", "물류"]);
  sheet.addRow(["11/25", "거래처A", "안양", "품목A", 10, 2, "1호 차량"]);
  sheet.addRow(["11/25", "거래처A", "안양", "품목B", 5, 1, null]);
  sheet.addRow(["11/25", "거래처B", "김해", "품목C", 3, 1, null]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-11-25");
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.vehicleHint, "1호차");
  assert.equal(rows[1]?.vehicleHint, "1호차");
  assert.equal(rows[1]?.logistics, "1호 차량");
  assert.equal(rows[2]?.logistics, "");
  assert.equal(rows[2]?.vehicleHint, null);
});

test("개정안 PLT·용차비용 헤더에서 PLT만 읽고 수량합계는 PLT로 쓰지 않는다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow([
    "일자",
    "업체명",
    "업체위치",
    "품번",
    "품명",
    "거래명세서",
    "FCL",
    "상세 Lot, 수량",
    "수량 합계",
    "박스수량",
    "박스/개입",
    "PLT",
    "물류",
    "납품직원",
    "용차비용",
    "비고 / 개별화물 도착지",
  ]);
  sheet.addRow(["11/26", "DY AUTO", "창원", "P1", "AY/QY", null, null, null, 704700, 243, null, 5, "용차 (동해화물)", "강명석 계장", 500000, null]);
  sheet.addRow(["11/26", "현담산업", "아산", "P2", "DM 4545", null, null, null, 4800, 48, null, null, "2호 차량(3.5t)", null, null, null]);
  sheet.addRow(["11/26", "만도 평택공장", "평택", "P3", "MPS", null, null, null, 6912, 144, null, 1.5, "2호 차량(3.5t)", null, "MR438A0100", null]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-11-26");
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.staff, "강명석 계장");
  assert.deepEqual(
    rows.map((row) => [row.quantity, row.boxCount, row.palletCount, row.charterFare, row.vehicleHint]),
    [
      [704700, 243, 5, 500000, "용차"],
      [4800, 48, null, null, "2호차"],
      [6912, 144, 1.5, null, "2호차"],
    ],
  );
  const options = { vehicles: [], regions: new Map() };
  assert.deepEqual(
    rows.map((row) => {
      const { quantity, boxCount, palletCount } = recommendExcelDayRow(row, options);
      return [quantity, boxCount, palletCount];
    }),
    [
      [704700, 243, 5],
      [4800, 48, null],
      [6912, 144, 1.5],
    ],
  );
  assert.equal(rows[0]?.charterFare, 500000);
});

test("음수 수량·박스 조정행은 PLT를 적재 합산에 넣지 않는다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow(["일자", "업체명", "업체위치", "품명", "수량 합계", "박스수량", "PLT", "물류"]);
  sheet.addRow(["11/27", "현대엘리베이터", "충주", "GA160-N극", 2400, 50, 2, "1호 차량(4t)"]);
  sheet.addRow(["11/27", "현대엘리베이터", "충주", "GA160-N극", -2400, -50, 2, "1호 차량(4t)"]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-11-27");
  const options = { vehicles: [], regions: new Map() };
  assert.deepEqual(
    rows.map((row) => {
      const { quantity, boxCount, palletCount } = recommendExcelDayRow(row, options);
      return [quantity, boxCount, palletCount];
    }),
    [
      [2400, 50, 2],
      [-2400, null, null],
    ],
  );
});

test("PLT 채운 행과 빈 행이 같으면 PLT 있는 쪽으로 합친다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 12월");
  sheet.addRow(["일자", "업체명", "업체위치", "품번", "품명", "수량 합계", "박스수량", "PLT", "물류"]);
  sheet.addRow(["12/7", "BMC", "광주", "P1", "품목A", 100, 10, null, "1호 차량"]);
  sheet.addRow(["12/7", "BMC", "광주", "P1", "품목A", 100, 10, 2, "1호 차량"]);
  sheet.addRow(["12/7", "BMC", "광주", "P2", "품목B", 50, 5, null, "1호 차량"]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-12-07");
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => [row.productCode, row.palletCount, row.boxCount]),
    [
      ["P1", 2, 10],
      ["P2", null, 5],
    ],
  );
  assert.equal(dedupeExcelDayRegisterRows(rows).length, 2);
});

test("위치 빈칸과 폴백 위치는 같은 키로 합친다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 12월");
  sheet.addRow(["일자", "업체명", "업체위치", "품번", "품명", "수량 합계", "박스수량", "PLT", "물류"]);
  sheet.addRow(["12/7", "한온시스템", null, "H1", "품목H", 100, 10, null, "1호 차량"]);
  sheet.addRow(["12/7", "한온시스템", "광주", "H1", "품목H", 100, 10, 2, "1호 차량"]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-12-07");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.locationName, "광주");
  assert.equal(rows[0]?.palletCount, 2);
});

test("위치가 비어 있으면 거래처 마스터로 채운다", () => {
  assert.equal(
    resolveExcelDayLocationName({ locationName: "", customerName: "한온시스템" }),
    "광주",
  );
  assert.equal(
    resolveExcelDayLocationName({ locationName: "아산", customerName: "한온시스템" }),
    "아산",
  );
});

test("요약·신규 품명·지역·주소 건수를 집계한다", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("26년 11월");
  sheet.addRow(["일자", "업체명", "업체위치", "품명", "박스수량", "물류"]);
  sheet.addRow(["11/25", "A", "안양", "기존품", 1, "1호 차량"]);
  sheet.addRow(["11/25", "B", "신규지역", "신규품", 2, "알수없음"]);
  sheet.addRow(["11/25", "C", "김해", "품C", 1, "본부장님"]);
  const rows = parseExcelDayRegisterRows(workbook, "2026-11-25");
  const summary = summarizeExcelDayRegisterRows(rows);
  assert.equal(summary.count, 3);
  assert.equal(summary.byLogistics["1호 차량"], 1);
  assert.equal(summary.byLogistics["(물류 미입력)"], 1); // 본부장님 → 직함만 비움
  assert.equal(summary.unrecognizedLogistics, 1);
  assert.equal(summary.personLogisticsCount, 0);
  assert.ok(summary.missingAddressCount >= 1);
  assert.deepEqual(missingProductNames(rows, ["기존품"]), ["신규품", "품C"]);
  assert.deepEqual(missingLocationNames(rows, ["안양", "김해"]), ["신규지역"]);
});

test("엑셀 재등록은 엑셀 신청만 교체하고 확정·완료·취소·수동은 보존한다", () => {
  assert.deepEqual([...EXCEL_DAY_PRESERVED_STATUSES], ["DONE", "CANCELLED", "CONFIRMED"]);
  assert.deepEqual(EXCEL_DAY_REPLACE_WHERE, { source: "EXCEL", status: "PLANNED" });
  assert.equal(isExcelDayReplaceableEntry({ source: "EXCEL", status: "PLANNED" }), true);
  assert.equal(isExcelDayReplaceableEntry({ source: "EXCEL", status: "CONFIRMED" }), false);
  assert.equal(isExcelDayReplaceableEntry({ source: "MANUAL", status: "PLANNED" }), false);
  assert.equal(isExcelDayReplaceableEntry({ source: "MANUAL", status: "CONFIRMED" }), false);
  assert.equal(isExcelDayReplaceableEntry({ source: null, status: "PLANNED" }), false);
});

test("엑셀 지정과 AI 반영을 배차 재추천에서 고정한다", () => {
  const reason = "엑셀 물류 그대로 · 2호차";
  const simulation = "AI 시뮬 배정 (AI)";
  assert.equal(explicitScheduleVehicleReason({ source: "EXCEL", recommendationReason: `${reason}\n권역 추천` }), reason);
  assert.equal(explicitScheduleVehicleReason({ source: "EXCEL", recommendationReason: "권역 추천" }), null);
  assert.equal(explicitScheduleVehicleReason({ source: "MANUAL", recommendationReason: reason }), null);
  assert.equal(explicitScheduleVehicleReason({ source: "EXCEL", recommendationReason: `${simulation}\n${reason}` }), simulation);
  assert.equal(explicitScheduleVehicleReason({ source: "MANUAL", recommendationReason: `기존 추천\n${simulation}` }), simulation);
});

test("엑셀 업로드는 내용이 있는 4 MB 이하 .xlsx 파일을 허용한다", () => {
  assert.equal(excelUploadError({ name: "일정.XLSX", size: 4_000_000 }), null);
  assert.match(excelUploadError({ name: "일정.xlsx", size: 4_000_001 }) ?? "", /4 MB/);
  assert.match(excelUploadError({ name: "일정.xlsx", size: 0 }) ?? "", /내용/);
  assert.match(excelUploadError({ name: "일정.xls", size: 100 }) ?? "", /\.xlsx/);
});

test("이관용 notes 헬퍼는 용차비·업체를 읽고 지운다", () => {
  assert.equal(extractNoteCharterFare("용차비: 250000"), 250000);
  assert.equal(extractNoteCharterFare("주소: A\n용차비: 500,000"), 500000);
  assert.equal(extractNoteCharterFare("일반 메모"), null);
  assert.equal(setNoteCharterFare("주소: A\n용차비: 200000", 180000), "주소: A\n용차비: 180000");
  assert.equal(setNoteCharterFare("용차비: 200000", null), null);
  assert.equal(extractNoteCharterCompany("용차업체: 금수레"), "금수레");
  assert.equal(setNoteCharterCompany("용차비: 1\n용차업체: A", "B"), "용차비: 1\n용차업체: B");
  assert.equal(setNoteCharterCompany("용차업체: A", null), null);
});
