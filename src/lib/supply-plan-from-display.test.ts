import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parseSupplyPlanFromDisplay, supplyPlanRowsToExcelDayRows } from "@/lib/daily-supply-plan";
import { loadWorkbook } from "@/lib/delivery-excel";
import {
  addSupplyPlanDateColumn,
  extractSupplyPlanDisplay,
  hydrateSupplyPlanIsoDates,
  patchSupplyPlanCell,
  removeSupplyPlanDateColumn,
} from "@/lib/supply-plan-display";

const fixture = path.resolve("fixtures/daily-supply-plan_261130.xlsx");

test("화면 스냅샷에서 공급 수량을 읽어 납품예상 행을 만든다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const parsed = parseSupplyPlanFromDisplay(snapshot, {});
  assert.ok(parsed.rows.length > 0);
  const dayRows = supplyPlanRowsToExcelDayRows(parsed);
  assert.equal(dayRows.length, parsed.rows.length);
  assert.ok(dayRows.every((row) => row.deliveryDate && row.customerName && row.productName));
});

test("날짜 열을 추가하면 공급 행에 편집 칸이 생긴다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  let snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  snapshot = addSupplyPlanDateColumn(snapshot, "2026-12-25");
  const hyundam = snapshot.sheets.find((sheet) => sheet.name.includes("현담"));
  assert.ok(hyundam);
  assert.ok(hyundam.rows.some((row) => row.some((cell) => cell.isoDate === "2026-12-25")));
  assert.ok(
    hyundam.rows.some((row) =>
      row.some((cell) => cell.role === "supply" && cell.editable && cell.text === ""),
    ),
  );
});

test("새 날짜 열은 기존 날짜 사이에 날짜 순으로 끼워 넣는다", () => {
  const snapshot = addSupplyPlanDateColumn(
    {
      fileName: "test.xlsx",
      savedAt: new Date().toISOString(),
      dateFrom: "2026-12-31",
      dateTo: "2027-01-05",
      sheets: [
        {
          name: "테스트",
          skipped: false,
          colWidths: [10, 10, 10, 10],
          rows: [
            [
              { text: "날짜", role: "metric" },
              { text: "12/31(목)", role: "date", isoDate: "2026-12-31" },
              { text: "1/5(월)", role: "date", isoDate: "2027-01-05" },
              { text: "" },
            ],
            [
              { text: "공급", role: "metric" },
              { text: "10", role: "supply", editable: true },
              { text: "20", role: "supply", editable: true },
              { text: "" },
            ],
          ],
        },
      ],
    },
    "2027-01-02",
  );
  const header = snapshot.sheets[0]!.rows[0]!;
  assert.deepEqual(
    header.map((cell) => cell.isoDate ?? null),
    [null, "2026-12-31", "2027-01-02", "2027-01-05", null],
  );
  assert.equal(header[2]?.text.includes("1/2"), true);
  assert.equal(snapshot.sheets[0]!.rows[1]![2]?.role, "supply");
  assert.equal(snapshot.sheets[0]!.colWidths?.length, 5);

  const removed = removeSupplyPlanDateColumn(snapshot, "2027-01-02");
  assert.deepEqual(
    removed.sheets[0]!.rows[0]!.map((cell) => cell.isoDate ?? null),
    [null, "2026-12-31", "2027-01-05", null],
  );
  assert.equal(removed.sheets[0]!.colWidths?.length, 4);
});

test("날짜 열 추가는 해당 달력 블록만 바꾸고 짧은 헤더 블록은 그대로 둔다", () => {
  const snapshot = addSupplyPlanDateColumn(
    {
      fileName: "test.xlsx",
      savedAt: new Date().toISOString(),
      dateFrom: "2026-10-11",
      dateTo: "2026-10-20",
      sheets: [
        {
          name: "어긋난달력",
          skipped: false,
          rows: [
            [
              { text: "날짜", role: "metric" },
              { text: "10/11", role: "date", isoDate: "2026-10-11" },
              { text: "10/20", role: "date", isoDate: "2026-10-20" },
            ],
            [
              { text: "공급", role: "metric" },
              { text: "1", role: "supply", editable: true },
              { text: "2", role: "supply", editable: true },
            ],
            [
              { text: "라벨" },
              { text: "라벨2" },
              { text: "라벨3" },
              { text: "10/20", role: "date", isoDate: "2026-10-20" },
            ],
            [
              { text: "공급", role: "metric" },
              { text: "" },
              { text: "" },
              { text: "9", role: "supply", editable: true },
            ],
          ],
        },
      ],
    },
    "2026-10-15",
  );
  const rows = snapshot.sheets[0]!.rows;
  assert.equal(rows[0]![2]?.isoDate, "2026-10-15");
  assert.equal(rows[0]![2]?.role, "date");
  // 범위가 다른(짧은) 헤더 블록은 열을 밀지 않는다.
  assert.equal(rows[2]!.length, 4);
  assert.equal(rows[2]![3]?.isoDate, "2026-10-20");
  assert.equal(rows[3]![3]?.role, "supply");
});

test("날짜 열 추가는 sheetName을 주면 그 시트만 바꾼다", () => {
  const snapshot = addSupplyPlanDateColumn(
    {
      fileName: "test.xlsx",
      savedAt: new Date().toISOString(),
      dateFrom: "2026-12-01",
      dateTo: "2026-12-03",
      sheets: [
        {
          name: "A",
          skipped: false,
          rows: [
            [
              { text: "날짜", role: "metric" },
              { text: "12/1", role: "date", isoDate: "2026-12-01" },
              { text: "12/3", role: "date", isoDate: "2026-12-03" },
            ],
            [
              { text: "공급", role: "metric" },
              { text: "1", role: "supply", editable: true },
              { text: "2", role: "supply", editable: true },
            ],
          ],
        },
        {
          name: "B",
          skipped: false,
          rows: [
            [
              { text: "날짜", role: "metric" },
              { text: "12/1", role: "date", isoDate: "2026-12-01" },
              { text: "12/3", role: "date", isoDate: "2026-12-03" },
            ],
            [
              { text: "공급", role: "metric" },
              { text: "3", role: "supply", editable: true },
              { text: "4", role: "supply", editable: true },
            ],
          ],
        },
      ],
    },
    "2026-12-02",
    "A",
  );
  assert.ok(snapshot.sheets[0]!.rows[0]!.some((cell) => cell.isoDate === "2026-12-02"));
  assert.equal(
    snapshot.sheets[1]!.rows[0]!.some((cell) => cell.isoDate === "2026-12-02"),
    false,
  );
});

test("요일 있는 1월 날짜는 파일명 연도가 아니라 요일에 맞는 연도로 복구한다", () => {
  const snapshot = hydrateSupplyPlanIsoDates({
    fileName: "일일 공급 계획_261130.xlsx",
    savedAt: new Date().toISOString(),
    dateFrom: "2026-10-07",
    dateTo: "2027-01-30",
    sheets: [
      {
        name: "비엠씨",
        skipped: false,
        rows: [
          [
            { text: "날짜", role: "metric" },
            { text: "12/31(목)", role: "date", isoDate: "2026-12-31" },
            { text: "1/8(금)" },
          ],
        ],
      },
    ],
  });
  // 2026-01-08은 목요일, 2027-01-08은 금요일
  assert.equal(snapshot.sheets[0]!.rows[0]![2]!.isoDate, "2027-01-08");
  assert.equal(snapshot.sheets[0]!.rows[0]![2]!.role, "date");
});

test("날짜 헤더가 아닌 행의 MM/DD 텍스트는 날짜로 승격하지 않는다", () => {
  const snapshot = hydrateSupplyPlanIsoDates({
    fileName: "일일 공급 계획_261130.xlsx",
    savedAt: new Date().toISOString(),
    dateFrom: "2026-10-07",
    dateTo: "2026-12-31",
    sheets: [
      {
        name: "비엠씨",
        skipped: false,
        rows: [
          [
            { text: "" },
            { text: "" },
            { text: "1/8(금)" },
            { text: "16,128" },
          ],
        ],
      },
    ],
  });
  assert.equal(snapshot.sheets[0]!.rows[0]![2]!.isoDate, undefined);
  assert.equal(snapshot.sheets[0]!.rows[0]![2]!.role, undefined);
});

test("수량으로 오인된 2009년 isoDate는 파일명 연도로 복구한다", () => {
  const snapshot = hydrateSupplyPlanIsoDates({
    fileName: "일일 공급 계획_261130.xlsx",
    savedAt: new Date().toISOString(),
    dateFrom: "2009-01-04",
    dateTo: "2009-12-30",
    sheets: [
      {
        name: "테스트(O)",
        skipped: false,
        rows: [
          [
            { text: "날짜", role: "metric" },
            { text: "1/4", role: "date", isoDate: "2009-01-04" },
            { text: "12/3", role: "date", isoDate: "2026-12-03" },
          ],
        ],
      },
    ],
  });
  assert.equal(snapshot.sheets[0].rows[0][1].isoDate, "2026-01-04");
  assert.equal(snapshot.sheets[0].rows[0][2].isoDate, "2026-12-03");
  assert.equal(snapshot.dateFrom, "2026-01-04");
});

test("isoDate 없는 예전 스냅샷도 hydrate 한다", () => {
  const snapshot = hydrateSupplyPlanIsoDates({
    fileName: "일일 공급 계획_261130.xlsx",
    savedAt: new Date().toISOString(),
    dateFrom: null,
    dateTo: null,
    sheets: [
      {
        name: "테스트(O)",
        skipped: false,
        rows: [
          [
            { text: "품목" },
            { text: "날짜", role: "metric" },
            { text: "12/3", role: "date" },
          ],
          [
            { text: "품목" },
            { text: "공급", role: "metric" },
            { text: "1000" },
          ],
        ],
      },
    ],
  });
  assert.equal(snapshot.sheets[0].rows[0][2].isoDate, "2026-12-03");
  assert.equal(snapshot.sheets[0].rows[1][2].role, "supply");
  assert.equal(snapshot.sheets[0].rows[1][2].editable, true);
});

test("원본 엑셀 병합·열너비·요일 날짜를 보존한다", async () => {
  const wb = await loadWorkbook(await readFile(fixture));
  const snapshot = extractSupplyPlanDisplay(wb, "일일 공급 계획_261130.xlsx");
  const lgit = snapshot.sheets.find((sheet) => sheet.name.includes("LGIT"));
  assert.ok(lgit);
  assert.ok((lgit.colWidths?.length || 0) > 10);
  assert.ok((lgit.stickyCols || 0) >= 4);
  const title = lgit.rows.flat().find((cell) => cell.role === "title");
  assert.ok(title?.colSpan && title.colSpan > 5);
  assert.ok(lgit.rows.flat().some((cell) => cell.mergeSlave));
  const date = lgit.rows.flat().find((cell) => cell.role === "date" && cell.isoDate);
  assert.ok(date?.text.includes("("));
  const qty = lgit.rows.flat().find((cell) => cell.role === "supply" && /\d/.test(cell.text));
  assert.ok(qty && (qty.text.includes(",") || Number(qty.text.replace(/,/g, "")) > 0));
});

test("칸 수정 시 역할·날짜 ISO를 유지한다", () => {
  const date = patchSupplyPlanCell(
    { text: "12/3", role: "date", isoDate: "2026-12-03" },
    "12/4",
    2026,
  );
  assert.equal(date.role, "date");
  assert.equal(date.isoDate, "2026-12-04");
  assert.equal(date.text, "12/4(금)");
  const broken = patchSupplyPlanCell(
    { text: "12/4(금)", role: "date", isoDate: "2026-12-04" },
    "12/",
    2026,
  );
  assert.equal(broken.role, "date");
  assert.equal(broken.isoDate, undefined);
  assert.equal(broken.text, "12/");

  const label = patchSupplyPlanCell({ text: "삼현", role: undefined }, "삼현모터스", 2026);
  assert.equal(label.text, "삼현모터스");
  assert.equal(label.role, undefined);

  const supply = patchSupplyPlanCell({ text: "100", role: "supply", editable: true }, "250", 2026);
  assert.equal(supply.role, "supply");
  assert.equal(supply.text, "250");
});
