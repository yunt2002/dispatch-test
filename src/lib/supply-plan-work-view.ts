import {
  nearestSectionHint,
  resolveSupplyRowIdentity,
  sectionHintFromTitle,
  type SupplyPlanDisplayCell,
  type SupplyPlanDisplaySheet,
} from "@/lib/supply-plan-display";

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

export { nearestSectionHint, sectionHintFromTitle };

/** 공급계획 제목만 거래처로 쓴다. */
export function customerFromNearestSectionTitle(
  rows: SupplyPlanDisplayCell[][],
  rowIndex: number,
): string {
  const hint = nearestSectionHint(rows, rowIndex);
  return hint?.kind === "customer" ? hint.name : "";
}

function metricOf(row: SupplyPlanDisplayCell[]): string {
  return (
    row
      .slice(0, 8)
      .map((cell) => cell.text.replace(/\s+/g, ""))
      .find((text) => /^(소요량|공급|업체재고|계획|재고|과부족|날짜)$/.test(text)) ?? ""
  );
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
      // 날짜 헤더 역할만 모은다. 헤더 밖 Date→텍스트가 hydrate로 날짜가 되면 1월이 앞에 붙었다.
      if (cell.role === "date" && cell.isoDate) {
        cols.set(cell.isoDate, colIndex);
        allDates.add(cell.isoDate);
      }
    });
    if (cols.size >= 1) {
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

    const { customer, product, code } = resolveSupplyRowIdentity(sheet.rows, rowIndex);

    const quantities: Record<string, SupplyPlanWorkQty> = {};
    let hasQty = false;
    for (const [isoDate, colIndex] of dateMap.cols) {
      const text = row[colIndex]?.text ?? "";
      quantities[isoDate] = { rowIndex, colIndex, text };
      if (hasPositiveQty(text)) hasQty = true;
    }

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
