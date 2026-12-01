import {
  groupTripSchedule,
  type TripScheduleEntry,
  type TripScheduleRow,
} from "@/lib/trip-schedule-export";
import { formatSheetDate } from "@/lib/format";

function cell(value: string | number | null | undefined) {
  if (value == null || value === "") return "";
  return value;
}

function padRows(groups: TripScheduleRow[][], length: number) {
  return Array.from({ length }, (_, index) => groups.map((rows) => rows[index] ?? null));
}

export function tripScheduleMeta(date: string, entries: TripScheduleEntry[]): string {
  const { own1, own2, charter, unassigned } = groupTripSchedule(entries);
  return `${formatSheetDate(date)} · 1호 ${own1.length} · 2호 ${own2.length} · 용차 ${charter.length}${
    unassigned.length ? ` · 미배정 ${unassigned.length}` : ""
  }`;
}

export function TripSchedulePreview({
  date,
  entries,
  embedded = false,
  panel = false,
}: {
  date: string;
  entries: TripScheduleEntry[];
  /** 배차 신청 내역 본문으로 쓸 때 */
  embedded?: boolean;
  panel?: boolean;
}) {
  const { own1, own2, charter, unassigned } = groupTripSchedule(entries);
  const rowCount = Math.max(own1.length, own2.length, charter.length, 1);
  const lines = padRows([own1, own2, charter], rowCount);

  return (
    <div
      className={`trip-schedule-preview${embedded ? " is-embedded" : ""}${panel ? " is-panel" : ""}`}
      id="trip-schedule"
    >
      <div className={panel ? "trip-schedule-head is-panel" : "trip-schedule-head"}>
        {!panel ? (
          <div>
            <h2>{embedded ? "호차별 납품일정" : "납품일정 미리보기"}</h2>
            <p>{tripScheduleMeta(date, entries)}</p>
          </div>
        ) : (
          <div />
        )}
        <a className="dispatch-secondary-button" href={`/api/schedule/trip-export?date=${encodeURIComponent(date)}`}>
          납품일정 엑셀
        </a>
      </div>
      {unassigned.length ? (
        <p className="dispatch-route-note-warn">
          1호·2호·용차로 나뉘지 않은 품목이 {unassigned.length}건 있습니다. 확정·완료 탭에서 호차를 지정하세요.
        </p>
      ) : null}
      <div className="trip-schedule-sheet-wrap">
        <table className="trip-schedule-sheet">
          <thead>
            <tr className="trip-schedule-group-row">
              <th colSpan={6}>1호차</th>
              <th colSpan={6}>2호차</th>
              <th colSpan={8}>용차</th>
            </tr>
            <tr>
              <th>일정</th>
              <th>지역</th>
              <th>업체명</th>
              <th>제품</th>
              <th>박스수량</th>
              <th>PLT/낱개</th>
              <th>일정</th>
              <th>지역</th>
              <th>업체명</th>
              <th>제품</th>
              <th>박스수량</th>
              <th>PLT/낱개</th>
              <th>일정</th>
              <th>지역</th>
              <th>업체명</th>
              <th>제품</th>
              <th>박스수량</th>
              <th>PLT/낱개</th>
              <th>비용</th>
              <th>용차업체명</th>
            </tr>
          </thead>
          <tbody>
            {own1.length + own2.length + charter.length === 0 ? (
              <tr>
                <td colSpan={20} className="trip-schedule-empty">
                  표시할 납품이 없습니다. 엑셀을 등록하거나 호차를 지정하세요.
                </td>
              </tr>
            ) : (
              lines.map((line, index) => {
                const [r1, r2, rc] = line;
                return (
                  <tr key={`trip-row-${index}`}>
                    <td>{r1 ? formatSheetDate(r1.date) : ""}</td>
                    <td>{cell(r1?.location)}</td>
                    <td>{cell(r1?.customer)}</td>
                    <td>{cell(r1?.product)}</td>
                    <td>{cell(r1?.boxes)}</td>
                    <td>{cell(r1?.pltLabel)}</td>
                    <td>{r2 ? formatSheetDate(r2.date) : ""}</td>
                    <td>{cell(r2?.location)}</td>
                    <td>{cell(r2?.customer)}</td>
                    <td>{cell(r2?.product)}</td>
                    <td>{cell(r2?.boxes)}</td>
                    <td>{cell(r2?.pltLabel)}</td>
                    <td>{rc ? formatSheetDate(rc.date) : ""}</td>
                    <td>{cell(rc?.location)}</td>
                    <td>{cell(rc?.customer)}</td>
                    <td>{cell(rc?.product)}</td>
                    <td>{cell(rc?.boxes)}</td>
                    <td>{cell(rc?.pltLabel)}</td>
                    <td>
                      {rc?.fare != null ? Math.round(rc.fare).toLocaleString("ko-KR") : ""}
                    </td>
                    <td>{cell(rc?.charterCompany)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
