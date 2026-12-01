import type { SupplyPlanDisplayCell, SupplyPlanDisplaySheet } from "@/lib/supply-plan-display";

export type SupplyPlanWorkQty = {
  rowIndex: number;
  colIndex: number;
  text: string;
};

export type SupplyPlanWorkRow = {
  key: string;
  rowIndex: number;
  customer: string;
  product: string;
  code: string;
  /** 날짜 ISO → 공급 칸 */
  quantities: Record<string, SupplyPlanWorkQty>;
  /** 어느 날짜든 양수 수량이 있으면 true */
  hasQty: boolean;
};

export type SupplyPlanWorkView = {
  dates: string[];
  rows: SupplyPlanWorkRow[];
};

function metricOf(row: SupplyPlanDisplayCell[]): string {
  return (
    row
      .slice(0, 8)
      .map((cell) => cell.text.replace(/\s+/g, ""))
      .find((text) => /^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text)) ?? ""
  );
}

function blockLabel(rows: SupplyPlanDisplayCell[][], rowIndex: number): string {
  for (let r = rowIndex; r >= Math.max(0, rowIndex - 4); r--) {
    const row = rows[r]!;
    for (const cell of row.slice(0, 4)) {
      const text = cell.text.trim();
      if (!text) continue;
      if (/^(소요량|공급|업체재고|날짜|계획|재고|과부족|업체명|품명|품번)$/.test(text.replace(/\s+/g, ""))) {
        continue;
      }
      if (/네오\s*마그네틱|공급계획|공급수량/.test(text)) continue;
      return text.replace(/\s+/g, " ");
    }
  }
  return "";
}

function lgParts(row: SupplyPlanDisplayCell[]): { customer: string; product: string; code: string } | null {
  const customer = row[1]?.text.trim() ?? "";
  const productRaw = row[2]?.text.trim() ?? "";
  const code = row[3]?.text.trim() ?? "";
  const metric = (row[4]?.text ?? "").replace(/\s+/g, "");
  if (metric !== "공급") return null;
  if (!customer && !productRaw) return null;
  return {
    customer: customer || "미확인",
    product: productRaw.replace(/\s+/g, " "),
    code,
  };
}

function hasPositiveQty(text: string): boolean {
  const cleaned = text.replace(/,/g, "").trim();
  if (!cleaned) return false;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0;
}

/**
 * 엑셀 원본 시트에서 「공급」 행만 뽑아 품목×날짜 업무형 표로 만든다.
 * 칸 위치(row/col)를 유지해 수정이 원본 스냅샷에 바로 반영되게 한다.
 */
export function buildSupplyPlanWorkView(sheet: SupplyPlanDisplaySheet): SupplyPlanWorkView {
  const dateMaps: { row: number; cols: Map<string, number> }[] = [];
  const allDates = new Set<string>();

  sheet.rows.forEach((row, rowIndex) => {
    const cols = new Map<string, number>();
    row.forEach((cell, colIndex) => {
      if (cell.isoDate) {
        cols.set(cell.isoDate, colIndex);
        allDates.add(cell.isoDate);
      }
    });
    if (cols.size >= 1 && row.some((cell) => cell.role === "date" || cell.isoDate)) {
      dateMaps.push({ row: rowIndex, cols });
    }
  });

  const dates = [...allDates].sort();
  if (!dateMaps.length || !dates.length) return { dates: [], rows: [] };

  const rows: SupplyPlanWorkRow[] = [];

  sheet.rows.forEach((row, rowIndex) => {
    if (metricOf(row) !== "공급") return;
    const dateMap =
      [...dateMaps].reverse().find((map) => map.row < rowIndex) ?? dateMaps[dateMaps.length - 1]!;

    const lg = lgParts(row);
    const label = blockLabel(sheet.rows, rowIndex);
    const customer = lg?.customer || "";
    const product = lg?.product || label || `행 ${rowIndex + 1}`;
    const code = lg?.code || "";

    const quantities: Record<string, SupplyPlanWorkQty> = {};
    let hasQty = false;
    for (const [isoDate, colIndex] of dateMap.cols) {
      const text = row[colIndex]?.text ?? "";
      quantities[isoDate] = { rowIndex, colIndex, text };
      if (hasPositiveQty(text)) hasQty = true;
    }

    // 날짜 헤더에 있지만 이 블록 dateMap에 없는 날짜는 칸이 없을 수 있음 → 스킵
    rows.push({
      key: `${rowIndex}:${customer}:${product}:${code}`,
      rowIndex,
      customer,
      product,
      code,
      quantities,
      hasQty,
    });
  });

  return { dates, rows };
}
