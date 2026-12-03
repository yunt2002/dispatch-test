"use client";

import { useMemo, useState } from "react";
import {
  changeScheduleVehicle,
  confirmSchedule,
  deleteSchedule,
  markScheduleDone,
  moveScheduleVisitOrder,
  reopenSchedule,
  splitConsolidateSchedules,
  updateSchedule,
} from "@/app/schedule/actions";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { ConfirmSubmit } from "@/components/confirm-submit";
import type { ScheduleVehicleOption } from "@/components/schedule-entry-row";
import { ScheduleSelectCheckbox } from "@/components/schedule-selection";
import { ScheduleTransportFee } from "@/components/schedule-transport-fee";
import { ScheduleBoxLoading } from "@/components/schedule-box-loading";
import { needsBoxLoadingReview, type BoxLoadingMode } from "@/lib/schedule-box-loading";
import {
  DELIVERY_CUSTOMERS,
  resolveLocationFromCustomer,
} from "@/lib/delivery-customers";

export function ScheduleEntryCard({
  id,
  date,
  locationName,
  regionTypeLabel,
  customerName,
  productName,
  qtyLabel,
  quantity,
  qtyUnit,
  status,
  selectedName,
  selectedCount,
  selectedVehicleTypeId,
  recommendedName,
  recommendedVehicleTypeId,
  logistics,
  reason,
  warnings,
  vehicles,
  consolidateGroupId,
  consolidateLabel,
  returnTo = "request",
  allowConfirm = true,
  transportFee = null,
  charterFare = null,
  charterCompany = null,
  deliveryAddress = null,
  boxLoadingMode,
  boxPallets,
  boxLoadingTarget,
  canMoveUp = false,
  canMoveDown = false,
  visitOrderRank = null,
}: {
  id: string;
  date: string;
  locationName: string;
  regionTypeLabel: string;
  customerName: string | null;
  productName: string | null;
  qtyLabel: string;
  quantity: number;
  qtyUnit: "box" | "plt";
  status: string;
  selectedName: string | null;
  selectedCount: number;
  selectedVehicleTypeId: string | null;
  recommendedName: string | null;
  recommendedVehicleTypeId: string | null;
  logistics: string | null;
  reason: string | null;
  warnings: string[];
  vehicles: ScheduleVehicleOption[];
  consolidateGroupId?: string | null;
  consolidateLabel?: string | null;
  returnTo?: "request" | "confirm";
  allowConfirm?: boolean;
  transportFee?: string | null;
  /** 엑셀에서 읽은 용차 운임(원). 운행 1회 기준이며 품목 행에 반복될 수 있다. */
  charterFare?: number | null;
  charterCompany?: string | null;
  deliveryAddress?: string | null;
  boxLoadingMode: BoxLoadingMode | null;
  boxPallets: number | null;
  boxLoadingTarget: string;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  visitOrderRank?: number | null;
}) {
  const [editing, setEditing] = useState(false);
  const [editCustomer, setEditCustomer] = useState(customerName ?? "");
  const [editLocation, setEditLocation] = useState(locationName);
  const customerOptions = useMemo(
    () => DELIVERY_CUSTOMERS.map((c) => c.name),
    [],
  );
  const done = status === "DONE";
  const confirmed = status === "CONFIRMED";
  const showBoxLoading =
    qtyUnit === "box" &&
    !done &&
    needsBoxLoadingReview(quantity, boxPallets, boxLoadingMode);
  const changed = Boolean(
    selectedVehicleTypeId &&
      recommendedVehicleTypeId &&
      selectedVehicleTypeId !== recommendedVehicleTypeId,
  );
  // 납품예상 표의 물류 문구와 맞춘다. 선택 차량명만 있으면 그걸 쓴다.
  const vehicleLabel = logistics?.trim()
    ? logistics.trim()
    : selectedName
      ? `${selectedName}${selectedCount > 1 ? ` ×${selectedCount}` : ""}`
      : "차량 미지정";
  const vehicleShort = selectedName === "스타리아" ? "S" : selectedName?.replace("차", "") || "—";
  const showCharterFareEdit =
    selectedVehicleTypeId === "external:charter" ||
    selectedName === "용차" ||
    /용차/.test(logistics ?? "") ||
    charterFare != null;

  if (editing) {
    return (
      <article className="dispatch-job dispatch-job-editing">
        <form action={updateSchedule} id={`edit-${id}`}>
          <input type="hidden" name="returnTo" value={returnTo} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="date" value={date} />
          <div className="dispatch-edit-grid">
            <div className="dispatch-field">
              <label htmlFor={`customer-${id}`}>거래처</label>
              <input
                className="dispatch-input"
                id={`customer-${id}`}
                list={`customer-options-${id}`}
                name="customerName"
                onChange={(event) => {
                  const next = event.target.value;
                  setEditCustomer(next);
                  const mapped = resolveLocationFromCustomer(next);
                  if (mapped) setEditLocation(mapped);
                }}
                value={editCustomer}
              />
              <datalist id={`customer-options-${id}`}>
                {customerOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="dispatch-field">
              <label htmlFor={`location-${id}`}>지역</label>
              <input
                className="dispatch-input"
                id={`location-${id}`}
                list="location-options"
                name="locationName"
                onChange={(event) => setEditLocation(event.target.value)}
                required
                value={editLocation}
              />
            </div>
            <div className="dispatch-field dispatch-field-wide">
              <label htmlFor={`product-${id}`}>품명</label>
              <input
                className="dispatch-input"
                defaultValue={productName ?? ""}
                id={`product-${id}`}
                name="productName"
              />
            </div>
            <div className="dispatch-field dispatch-field-wide">
              <label htmlFor={`quantity-${id}`}>수량</label>
              <div className="dispatch-quantity-row">
                <input
                  className="dispatch-input"
                  defaultValue={quantity}
                  id={`quantity-${id}`}
                  inputMode="decimal"
                  name="quantity"
                  required
                />
                <select className="dispatch-select" defaultValue={qtyUnit} name="qtyUnit">
                  <option value="box">박스</option>
                  <option value="plt">PLT</option>
                </select>
              </div>
            </div>
            <div className="dispatch-field dispatch-field-wide">
              <label htmlFor={`address-${id}`}>납품 주소</label>
              <input
                className="dispatch-input"
                defaultValue={deliveryAddress ?? ""}
                id={`address-${id}`}
                name="deliveryAddress"
                placeholder="도로명·지번 주소"
              />
            </div>
            {showCharterFareEdit ? (
              <>
                <div className="dispatch-field">
                  <label htmlFor={`charter-fare-${id}`}>용차비 (원)</label>
                  <input
                    className="dispatch-input"
                    defaultValue={charterFare ?? ""}
                    id={`charter-fare-${id}`}
                    inputMode="numeric"
                    min={0}
                    name="charterFare"
                    placeholder="비우면 용차비 삭제"
                    step={1}
                    type="number"
                  />
                </div>
                <div className="dispatch-field">
                  <label htmlFor={`charter-company-${id}`}>용차업체명</label>
                  <input
                    className="dispatch-input"
                    defaultValue={charterCompany ?? ""}
                    id={`charter-company-${id}`}
                    name="charterCompany"
                    placeholder="예: 금수레"
                  />
                </div>
              </>
            ) : null}
          </div>
          <div className="dispatch-card-actions">
            <button className="dispatch-primary-button dispatch-card-action" type="submit">저장</button>
            <button
              className="dispatch-secondary-button dispatch-card-action"
              onClick={() => setEditing(false)}
              type="button"
            >
              취소
            </button>
          </div>
        </form>
      </article>
    );
  }

  return (
    <article className={`dispatch-job${done ? " dispatch-job-done" : ""}`}>
      <div className="dispatch-job-top">
        <div className="dispatch-job-top-main">
          {!done ? <ScheduleSelectCheckbox id={id} /> : null}
          <div>
            <strong>{locationName}</strong>
            <span>{regionTypeLabel}</span>
            {visitOrderRank != null ? (
              <em className="dispatch-visit-order" title="같은 차량 방문 순서">
                순서 {visitOrderRank}
              </em>
            ) : null}
            {consolidateLabel ? (
              <em className="dispatch-consolidate-badge">{consolidateLabel}</em>
            ) : null}
          </div>
        </div>
      </div>
      <div className="dispatch-job-client">{customerName || "거래처 미입력"}</div>
      {deliveryAddress ? (
        <p className="dispatch-job-address" title="납품 주소">{deliveryAddress}</p>
      ) : !done ? (
        <p className="dispatch-job-address is-empty" title="납품 주소 미입력">
          주소 미입력 · 수정에서 입력
        </p>
      ) : null}
      <div className="dispatch-job-item"><span className="dispatch-job-product">{productName || "품명 미입력"}</span><b>{qtyLabel}</b></div>
      {charterFare != null || charterCompany ? (
        <p className="dispatch-job-charter-fare" title="용차 운임·업체">
          {charterFare != null ? (
            <>
              용차비 <strong>{Math.round(charterFare).toLocaleString("ko-KR")}원</strong>
            </>
          ) : null}
          {charterFare != null && charterCompany ? " · " : null}
          {charterCompany ? <>업체 <strong>{charterCompany}</strong></> : null}
        </p>
      ) : null}

      <div className="dispatch-vehicle-row">
        <span className="dispatch-vehicle-badge" aria-hidden="true">{vehicleShort}</span>
        <div className="dispatch-vehicle-copy">
          {done ? (
            <strong>{vehicleLabel}</strong>
          ) : (
            <form action={changeScheduleVehicle}>
              <input type="hidden" name="returnTo" value={returnTo} />
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="date" value={date} />
              <label className="dispatch-vehicle-field">
                <span className="dispatch-vehicle-label">호차 / 운송</span>
                <AutoSubmitSelect
                  aria-label="차량 변경"
                  className="dispatch-vehicle-select"
                  defaultValue={selectedVehicleTypeId ?? ""}
                  key={`${id}-${selectedVehicleTypeId ?? "none"}`}
                  name="vehicleTypeId"
                >
                  {!selectedVehicleTypeId ? <option value="">차량 선택</option> : null}
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>{vehicle.vehicleName}</option>
                  ))}
                </AutoSubmitSelect>
              </label>
            </form>
          )}
          {changed && recommendedName ? <span>원래 추천 {recommendedName}</span> : null}
          {reason ? <span title={reason}>{reason}</span> : null}
        </div>
      </div>

      {warnings.length ? (
        <details className="dispatch-warning">
          <summary>확인 사항 {warnings.length}개</summary>
          <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </details>
      ) : null}

      {returnTo === "confirm" && selectedVehicleTypeId ? (
        <details
          className="dispatch-group-edit"
          open={showCharterFareEdit && charterFare == null}
        >
          <summary>
            {showCharterFareEdit
              ? `용차비${charterFare != null ? ` · ${Math.round(charterFare).toLocaleString("ko-KR")}원` : " · 미입력"}`
              : `운송 금액${transportFee ? ` · ${transportFee}원` : " · 미입력"}`}
          </summary>
          <ScheduleTransportFee
            id={id}
            date={date}
            vehicleId={selectedVehicleTypeId}
            feeKind={showCharterFareEdit ? "charter" : "transport"}
            value={
              showCharterFareEdit
                ? charterFare != null
                  ? String(Math.round(charterFare))
                  : null
                : transportFee
            }
            company={charterCompany}
            openHint={showCharterFareEdit && charterFare == null}
          />
        </details>
      ) : null}
      {showBoxLoading ? (
        <ScheduleBoxLoading id={id} date={date} mode={boxLoadingMode} pallets={boxPallets} target={boxLoadingTarget} returnTo={returnTo} />
      ) : null}

      <div className="dispatch-card-actions">
        {!done && (canMoveUp || canMoveDown) ? (
          <div className="dispatch-order-actions">
            <form action={moveScheduleVisitOrder}>
              <input type="hidden" name="returnTo" value={returnTo} />
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="direction" value="up" />
              <button
                aria-label="방문 순서 위로"
                className="dispatch-secondary-button dispatch-card-action"
                disabled={!canMoveUp}
                type="submit"
              >
                ↑
              </button>
            </form>
            <form action={moveScheduleVisitOrder}>
              <input type="hidden" name="returnTo" value={returnTo} />
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="date" value={date} />
              <input type="hidden" name="direction" value="down" />
              <button
                aria-label="방문 순서 아래로"
                className="dispatch-secondary-button dispatch-card-action"
                disabled={!canMoveDown}
                type="submit"
              >
                ↓
              </button>
            </form>
          </div>
        ) : null}
        {done ? (
          <form action={reopenSchedule}>
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="date" value={date} />
            <button className="dispatch-secondary-button dispatch-card-action" type="submit">완료 취소</button>
          </form>
        ) : confirmed ? (
          <form action={markScheduleDone}>
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="date" value={date} />
            <button className="dispatch-flow-button dispatch-flow-button-blue" type="submit">완료 처리</button>
          </form>
        ) : allowConfirm ? (
          <form action={confirmSchedule}>
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="date" value={date} />
            <button className="dispatch-flow-button" type="submit">배차 확정</button>
          </form>
        ) : returnTo === "confirm" && !confirmed ? (
          <p className="dispatch-route-note-warn">차량을 선택한 뒤 확정할 수 있습니다.</p>
        ) : null}
        {!done ? (
          <details className="dispatch-card-more">
            <summary>더보기</summary>
            <div className="dispatch-card-more-actions">
              <button
                className="dispatch-secondary-button dispatch-card-action"
                onClick={() => {
                  setEditCustomer(customerName ?? "");
                  setEditLocation(locationName);
                  setEditing(true);
                }}
                type="button"
              >
                수정
              </button>
              {consolidateGroupId ? (
                <form
                  action={splitConsolidateSchedules}
                  onSubmit={(event) => {
                    if (!confirm("이 합차 그룹을 해제할까요? 차량은 그대로 둡니다.")) {
                      event.preventDefault();
                    }
                  }}
                >
                  <input type="hidden" name="date" value={date} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <input type="hidden" name="groupId" value={consolidateGroupId} />
                  <button className="dispatch-secondary-button dispatch-card-action" type="submit">
                    합차 해제
                  </button>
                </form>
              ) : null}
              <ConfirmSubmit
                action={deleteSchedule}
                buttonClassName="dispatch-delete-button dispatch-card-action"
                extraFields={{ date, returnTo }}
                id={id}
                message="이 일정을 삭제할까요?"
              />
            </div>
          </details>
        ) : null}
      </div>
    </article>
  );
}
