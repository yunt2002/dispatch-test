import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { formatSheetDate, normalizeWholeCount, parseJson } from "@/lib/format";
import {
  deliveryRemarkText,
  resolveCharterFare,
} from "@/lib/schedule-entry-extras";

export { formatSheetDate, normalizeWholeCount };

/** 개정안(20261126) 월 시트 헤더 순서 그대로 */
export const DELIVERY_HEADERS = [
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
  "성적서",
] as const;

export type DeliveryExportRow = {
  /** 화면 수정용. 엑셀 export에는 안 씀 */
  id?: string;
  deliveryDate: string;
  customerName: string | null;
  locationName: string;
  productCode?: string | null;
  productName?: string | null;
  quantity?: number | null;
  boxCount?: number | null;
  piecesPerBox?: number | null;
  palletCount?: number | null;
  /** ScheduleEntry.charterFare 컬럼 */
  charterFare?: number | null;
  /** ScheduleEntry.deliveryAddress 컬럼 */
  deliveryAddress?: string | null;
  logistics?: string | null;
  recommendedVehicleJson?: string | null;
  selectedVehicleJson?: string | null;
  staff?: string | null;
  notes?: string | null;
  status?: string | null;
};

export function monthSheetName(date: string): string {
  const [year, month] = date.split("-");
  return `${year.slice(2)}년 ${month}월`;
}

export function monthTitle(date: string): string {
  const month = Number(date.slice(5, 7));
  const last = new Date(Number(date.slice(0, 4)), month, 0).getDate();
  return `${month}/1 ~ ${month}/${last} 납품 예상 일정표`;
}

export function monthRange(date: string): { start: string; end: string } {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const last = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, "0");
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(last).padStart(2, "0")}`,
  };
}

export function logisticsFromEntry(row: DeliveryExportRow): string {
  // 사람이 고친 물류 문구를 우선한다. 없으면 선택·추천 차량 표기.
  const fromField = row.logistics?.trim();
  if (fromField) return fromField;
  const selected = parseVehicle(row.selectedVehicleJson);
  const recommended = parseVehicle(row.recommendedVehicleJson);
  const pick = selected ?? recommended;
  if (pick) return formatVehicleLogistics(pick);
  return "";
}

export function formatVehicleLogistics(pick: {
  vehicleName?: string | null;
  vehicleCount?: number | null;
  maxWeight?: number | null;
}): string {
  const name = pick.vehicleName?.trim();
  if (!name) return "";
  let label = name;
  const ho = name.match(/^(\d+)호차$/);
  if (ho) {
    const tons = pick.maxWeight && pick.maxWeight > 0 ? pick.maxWeight / 1000 : null;
    label = tons
      ? `${ho[1]}호 차량(${trimNum(tons)}t)`
      : `${ho[1]}호 차량`;
  }
  const count = pick.vehicleCount ?? 1;
  return count > 1 ? `${label} ×${count}` : label;
}

function trimNum(n: number): string {
  return String(Number(n.toFixed(1)));
}

export function parseVehicle(raw?: string | null): VehicleRecommendation | null {
  const parsed = parseJson<VehicleRecommendation | null>(raw, null);
  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.vehicleName !== "string" || !parsed.vehicleName.trim()) return null;
  return parsed;
}

/**
 * 연속 동일 키 구간의 rowspan.
 * - 0: 위 셀에 합쳐져 그리지 않음
 * - 1 이상: 그 행에서 시작할 rowspan (빈 키는 병합하지 않음)
 */
export function deliveryMergeRowSpans(
  rows: DeliveryExportRow[],
  keyOf: (row: DeliveryExportRow) => string,
): number[] {
  const spans = Array.from({ length: rows.length }, () => 1);
  let runStart = 0;
  for (let i = 1; i <= rows.length; i++) {
    const prevKey = keyOf(rows[i - 1]!);
    const nextKey = i < rows.length ? keyOf(rows[i]!) : null;
    if (!prevKey || nextKey !== prevKey) {
      const length = i - runStart;
      if (prevKey && length > 1) {
        spans[runStart] = length;
        for (let j = runStart + 1; j < i; j++) spans[j] = 0;
      }
      runStart = i;
    }
  }
  return spans;
}

export function logisticsMergeKey(row: DeliveryExportRow): string {
  return `${row.deliveryDate}|${row.customerName || ""}|${logisticsFromEntry(row)}`;
}

/** 화면에 보이는 물류 표기를 기준으로 날짜 안에서 운송 수단을 모은다. */
function logisticsSortRank(row: DeliveryExportRow): number {
  const text = logisticsFromEntry(row).replace(/\s+/g, "");
  if (!text) return 6;
  if (/택배|경동|로젠|한진|대한통운|쿠팡/i.test(text)) return 4;
  if (/용차|외부차|차대/.test(text)) return 3;
  if (/^1호(?:차|차량)?(?:$|[^0-9])/.test(text)) return 0;
  if (/^2호(?:차|차량)?(?:$|[^0-9])/.test(text)) return 1;
  if (/스타리아|스타리|staria/i.test(text)) return 2;
  return 5;
}

/** 화면·엑셀 공통: 일자/업체/위치/물류·직원·용차비 병합 span */
export function deliveryMergeSpanMap(rows: DeliveryExportRow[]): Partial<
  Record<(typeof DELIVERY_HEADERS)[number], number[]>
> {
  return {
    일자: deliveryMergeRowSpans(rows, (row) => row.deliveryDate),
    업체명: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${logisticsSortRank(row)}|${row.customerName || ""}`,
    ),
    업체위치: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${logisticsSortRank(row)}|${row.customerName || ""}|${row.locationName || ""}`,
    ),
    물류: deliveryMergeRowSpans(rows, logisticsMergeKey),
    납품직원: deliveryMergeRowSpans(
      rows,
      (row) => `${row.deliveryDate}|${logisticsSortRank(row)}|${row.customerName || ""}|${row.staff ?? ""}`,
    ),
    용차비용: deliveryMergeRowSpans(rows, (row) => {
      const fare = resolveCharterFare(row);
      return fare == null ? "" : `${logisticsMergeKey(row)}|${Math.round(fare)}`;
    }),
  };
}

export function sortDeliveryRows(rows: DeliveryExportRow[]): DeliveryExportRow[] {
  return [...rows].sort((a, b) => {
    const byDate = a.deliveryDate.localeCompare(b.deliveryDate);
    if (byDate !== 0) return byDate;
    const byTransport = logisticsSortRank(a) - logisticsSortRank(b);
    if (byTransport !== 0) return byTransport;
    const byCustomer = (a.customerName || "").localeCompare(b.customerName || "", "ko");
    if (byCustomer !== 0) return byCustomer;
    const byLocation = (a.locationName || "").localeCompare(b.locationName || "", "ko");
    if (byLocation !== 0) return byLocation;
    return logisticsFromEntry(a).localeCompare(logisticsFromEntry(b), "ko");
  });
}

/** 메일에서는 같은 물류·직원의 업체들을 인접하게 모은다. */
export function sortPeriodMailRows(rows: DeliveryExportRow[]): DeliveryExportRow[] {
  return sortDeliveryRows(rows).sort((a, b) =>
    a.deliveryDate.localeCompare(b.deliveryDate) ||
    logisticsSortRank(a) - logisticsSortRank(b) ||
    logisticsFromEntry(a).localeCompare(logisticsFromEntry(b), "ko") ||
    (a.staff ?? "").trim().localeCompare((b.staff ?? "").trim(), "ko"),
  );
}

/** 메일의 물류·직원은 날짜와 두 표기가 모두 같을 때만 함께 합친다. */
export function periodMailMergeSpanMap(rows: DeliveryExportRow[]) {
  const base = deliveryMergeSpanMap(rows);
  const groupSpans = deliveryMergeRowSpans(rows, (row) => {
    const logistics = logisticsFromEntry(row);
    const staff = (row.staff ?? "").trim();
    return logistics && staff ? JSON.stringify([row.deliveryDate, logistics, staff]) : "";
  });
  return { ...base, 물류: groupSpans, 납품직원: groupSpans };
}

/** 화면·엑셀 공통 행 값 (개정안 열 순서). */
export function deliveryRowValues(
  row: DeliveryExportRow,
  opts?: { qty?: number | null; perBox?: number | null; fare?: number | null },
): Array<string | number | null> {
  const qty = opts?.qty ?? row.quantity ?? null;
  const perBox = opts?.perBox ?? row.piecesPerBox ?? null;
  const fare = opts?.fare ?? resolveCharterFare(row);
  return [
    formatSheetDate(row.deliveryDate),
    row.customerName || null,
    row.locationName || null,
    row.productCode || null,
    row.productName || null,
    null,
    null,
    null,
    qty,
    normalizeWholeCount(row.boxCount),
    perBox,
    normalizeWholeCount(row.palletCount),
    logisticsFromEntry(row) || null,
    row.staff || null,
    fare,
    // 용차비는 전용 열, 주소는 컬럼·남은 자유 메모만 비고에.
    deliveryRemarkText(row),
    null,
  ];
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** 기간 라벨 (파일명·메일 제목용) */
export function dateRangeLabel(start: string, end: string): string {
  if (start === end) return formatSheetDate(start);
  return `${formatSheetDate(start)}~${formatSheetDate(end)}`;
}

export function filterRowsByDateRange(
  rows: DeliveryExportRow[],
  start: string,
  end: string,
): DeliveryExportRow[] {
  const from = start <= end ? start : end;
  const to = start <= end ? end : start;
  return rows.filter((row) => row.deliveryDate >= from && row.deliveryDate <= to);
}
