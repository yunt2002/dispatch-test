import { saveScheduleTransportFee } from "@/app/schedule/actions";

/** 확정 보드 비용 입력. 용차는 charterFare, 그 외는 transportFee. */
export function ScheduleTransportFee({
  id,
  date,
  vehicleId,
  value,
  productName,
  company = null,
  feeKind = "auto",
  openHint = false,
}: {
  id: string;
  date: string;
  vehicleId: string;
  value: string | null;
  productName?: string | null;
  company?: string | null;
  feeKind?: "auto" | "charter" | "transport";
  /** 미입력 용차비로 스크롤할 때 앵커 */
  openHint?: boolean;
}) {
  const isCharter =
    feeKind === "charter" || (feeKind === "auto" && vehicleId === "external:charter");
  const label = isCharter ? "용차비 (원)" : "운송 금액 (원)";
  const title = productName ? `${productName} · ${label}` : label;

  return (
    <form
      action={saveScheduleTransportFee}
      className="dispatch-transport-fee"
      id={openHint ? "charter-fee" : undefined}
    >
      <input type="hidden" name="returnTo" value="confirm" />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="vehicleId" value={vehicleId} />
      <input type="hidden" name="feeKind" value={isCharter ? "charter" : "transport"} />
      <label htmlFor={`fee-${id}`}>{title}</label>
      <div>
        <input
          className="dispatch-input"
          id={`fee-${id}`}
          name="amount"
          type="number"
          min="0"
          max="1000000000"
          step="1"
          defaultValue={value ?? ""}
          placeholder="금액 미입력"
        />
        {isCharter ? (
          <input
            className="dispatch-input"
            name="charterCompany"
            defaultValue={company ?? ""}
            placeholder="용차업체명"
            aria-label="용차업체명"
          />
        ) : null}{" "}
        <button type="submit" className="dispatch-secondary-button">
          저장
        </button>
      </div>
      {isCharter ? (
        <p className="dispatch-form-note">합차 묶음이면 같은 운행의 용차비가 함께 맞춰집니다. 메인 요약·엑셀 용차비용과 같은 칸입니다.</p>
      ) : null}
    </form>
  );
}
