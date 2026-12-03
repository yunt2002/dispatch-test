import { DateSwitcher } from "@/components/date-switcher";
import { ScheduleEntryCard } from "@/components/schedule-entry-card";
import { ScheduleGroupCard } from "@/components/schedule-group-card";
import { ScheduleRegisterDialog } from "@/components/schedule-register-dialog";
import { DaySchedulesDeleteForm, ScheduleSelectionRoot } from "@/components/schedule-selection";
import { Alert, ErrorText, SuccessText } from "@/components/ui";
import { retryExcelDayFollowUp } from "@/app/schedule/register-excel-day";
import { consolidateLabel } from "@/lib/consolidate-label";
import type { VehicleRecommendation } from "@/lib/dispatch-group";
import { formatNumber, formatSheetDate, normalizeWholeCount, parseJson, todayISO } from "@/lib/format";
import { reasonOneLine, regionTypeLabel } from "@/lib/labels";
import { prisma } from "@/lib/prisma";
import { computeShipmentWeightKg } from "@/lib/pallet-weight";
import { matchProductLoading } from "@/lib/product-loading";
import { findCustomProduct, readCustomProduct } from "@/lib/custom-product";
import { HIDDEN_PRODUCT_PREFIX } from "@/lib/product-visibility";
import { applyProductLoadingIfNeeded } from "@/lib/product-loading-apply";
import { getDispatchSettings } from "@/lib/settings";
import { matchRouteZone } from "@/lib/route-master";
import { summarizeVehicleWeight } from "@/lib/vehicle-weight-summary";
import { groupScheduleCards } from "@/lib/schedule-card-groups";
import { EXTERNAL_TRANSPORTS, externalTransport } from "@/lib/external-transport";
import { summarizeCharterEntries } from "@/lib/charter-summary";
import { TripSchedulePreview } from "@/components/trip-schedule-preview";
import { DeliverySchedulePreview } from "@/components/delivery-schedule-preview";
import { deliveryScheduleMeta } from "@/lib/delivery-schedule-meta";
import { SupplyPlanSheetPreview } from "@/components/supply-plan-sheet-preview";
import { DispatchSectionTabs } from "@/components/dispatch-section-tabs";
import { SupplyPlanFlushLink } from "@/components/supply-plan-flush-link";
import { SupplyPlanSyncProvider } from "@/components/supply-plan-sync";
import { PeriodSharePanel } from "@/components/period-share-panel";
import { ExportMenu } from "@/components/export-menu";
import { listSupplyPlanDates, supplyPlanMeta } from "@/lib/supply-plan-display";
import { readSupplyPlanDisplay } from "@/lib/supply-plan-display-store";
import { logisticsLooksLikePersonName } from "@/lib/excel-day-register";
import {
  currentLoadingWarning,
  filterDisplayedScheduleWarnings,
  isProvisionalPltWarning,
  needsBoxLoadingReview,
} from "@/lib/schedule-box-loading";
import {
  migrateScheduleEntryAddressIfNeeded,
  migrateScheduleEntryExtrasIfNeeded,
  migrateScheduleEntryOpsCleanupIfNeeded,
  resolveBoxLoadingMode,
  resolveCharterCompany,
  resolveCharterFare,
  resolveDeliveryAddress,
  resolveTransportFee,
} from "@/lib/schedule-entry-extras";
import {
  visitOrderDisplayRank,
  visitOrderMoveFlags,
  type VisitOrderEntry,
} from "@/lib/visit-order-move";

type ScheduleEntry = Awaited<ReturnType<typeof loadEntries>>[number];

export type DispatchBoardSearchParams = {
  date?: string;
  error?: string;
  ok?: string;
  batch?: string;
  notice?: string;
  excelRetry?: string;
  /** (없음|main)=메인, supply=일일 공급, delivery=납품예상, board=확정·완료 */
  section?: string;
  /** period = 기간 공유 패널 열기 */
  share?: string;
};

async function loadEntries(date: string) {
  return prisma.scheduleEntry.findMany({
    where: { deliveryDate: date, status: { not: "CANCELLED" } },
    // visitOrder·id로 고정. createdAt만 쓰면 수정 직후 같은 시각 행이 맨 위로 튀는 경우가 있다.
    orderBy: [{ visitOrder: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
  });
}

function selectedVehicle(entry: ScheduleEntry) {
  return (
    parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null) ??
    parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null)
  );
}

export default async function HomePage({
  searchParams,
  view,
}: {
  searchParams: Promise<DispatchBoardSearchParams>;
  view: "main" | "supply" | "delivery" | "confirm";
}) {
  const params = await searchParams;

  await applyProductLoadingIfNeeded();
  await migrateScheduleEntryExtrasIfNeeded(prisma);
  await migrateScheduleEntryAddressIfNeeded(prisma);
  await migrateScheduleEntryOpsCleanupIfNeeded(prisma);

  const loadSupply = view === "supply" || view === "delivery";
  const [regions, scheduleDates, vehicles, settings, customProducts, hiddenProducts, supplyPlanSnapshot] = await Promise.all([
    prisma.regionMaster.findMany({ orderBy: { locationName: "asc" } }),
    prisma.scheduleEntry.findMany({
      distinct: ["deliveryDate"],
      select: { deliveryDate: true },
      orderBy: { deliveryDate: "desc" },
    }),
    prisma.vehicleType.findMany({
      where: { isActive: true },
      orderBy: { vehicleName: "asc" },
    }),
    getDispatchSettings(),
    prisma.product.findMany({ where: { productCode: { startsWith: "USER-" } }, select: { productName: true, specialLoadingCondition: true, isActive: true }, orderBy: { productName: "asc" } }),
    prisma.appSetting.findMany({ where: { key: { startsWith: HIDDEN_PRODUCT_PREFIX } }, select: { value: true } }),
    loadSupply ? readSupplyPlanDisplay() : Promise.resolve(null),
  ]);

  const knownDates = [...new Set(scheduleDates.map((item) => item.deliveryDate))].sort((a, b) =>
    b.localeCompare(a),
  );
  const today = todayISO();
  const date = params.date || (knownDates.includes(today) ? today : knownDates[0]) || today;
  const entries = await loadEntries(date);
  const customInfo = customProducts.map(readCustomProduct);

  const reviewEntries = entries.filter((entry) => entry.status === "PLANNED");
  const confirmedEntries = entries.filter((entry) => entry.status === "CONFIRMED");
  const doneEntries = entries.filter((entry) => entry.status === "DONE");
  const activeEntries = entries.filter((entry) => entry.status !== "DONE");
  const visitOrderEntries: VisitOrderEntry[] = entries.map((entry) => ({
    id: entry.id,
    visitOrder: entry.visitOrder,
    consolidateGroupId: entry.consolidateGroupId,
    vehicleTypeId: parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null)?.vehicleTypeId ?? null,
    status: entry.status,
  }));

  const looseBoxEntries = activeEntries.filter((entry) =>
    needsBoxLoadingReview(entry.boxCount, entry.palletCount, resolveBoxLoadingMode(entry)),
  );
  const looseBoxCount = looseBoxEntries.reduce(
    (sum, entry) => sum + (normalizeWholeCount(entry.boxCount) ?? 0),
    0,
  );

  const vehicleUsage = vehicles.map((vehicle) => {
    const assigned = activeEntries
      .map((entry) => ({ entry, selected: selectedVehicle(entry) }))
      .filter(({ selected }) => selected?.vehicleTypeId === vehicle.id);
    const pallets = assigned.reduce(
      (sum, { entry }) => sum + (normalizeWholeCount(entry.palletCount) ?? 0),
      0,
    );
    const boxes = assigned.reduce(
      (sum, { entry }) => sum + (normalizeWholeCount(entry.boxCount) ?? 0),
      0,
    );
    const maxTripCount = assigned.reduce(
      (max, { selected }) => Math.max(max, selected?.vehicleCount ?? 1),
      1,
    );
    const maxPallet = vehicle.maxPallet ?? 0;
    // 분모·잔여는 항상 "차량 1대 한도"(1·2호 8 PLT). 대수 곱해서 16처럼 키우지 않는다.
    const neededTrucks =
      maxPallet > 0 && pallets > 0
        ? Math.max(maxTripCount, Math.ceil(pallets / maxPallet))
        : maxTripCount;
    const capacity = maxPallet;
    const remaining = maxPallet > 0 ? Math.max(0, maxPallet - pallets) : 0;
    const weights = assigned.map(({ entry }) => {
      const custom = findCustomProduct(customInfo, entry.productName);
      const family = custom ? null : matchProductLoading(entry.productCode, entry.productName);
      const weight = computeShipmentWeightKg({
        boxCount: entry.boxCount,
        palletCount: entry.palletCount,
        boxWeightG: custom ? (custom.boxWeightKg == null ? null : custom.boxWeightKg * 1000) : family?.boxWeightG,
        kgPerPallet: custom ? custom.palletWeightKg : family?.kgPerPallet,
        fallbackKgPerPallet: settings.kgPerPallet,
      });
      return weight;
    });
    const weight = summarizeVehicleWeight(weights, vehicle.maxWeight);
    return {
      id: vehicle.id,
      name: vehicle.vehicleName,
      region: regionTypeLabel(vehicle.primaryRegionType),
      count: assigned.length,
      boxes,
      pallets,
      maxPallet,
      capacity,
      neededTrucks,
      remaining,
      weight,
    };
  });

  const charterSummary = summarizeCharterEntries(
    activeEntries.map((entry) => {
      const selected = selectedVehicle(entry);
      const isCharter =
        selected?.vehicleTypeId === "external:charter" ||
        /용차/.test(selected?.vehicleName ?? entry.logistics ?? "");
      return {
        id: entry.id,
        consolidateGroupId: entry.consolidateGroupId,
        palletCount: entry.palletCount,
        charterFare: resolveCharterFare(entry),
        isCharter,
      };
    }),
  );

  const zoneHints = [
    ...new Set(
      activeEntries
        .map((entry) => matchRouteZone({
          locationName: entry.locationName,
          customerName: entry.customerName,
        })?.label)
        .filter((label): label is string => Boolean(label)),
    ),
  ].slice(0, 4);

  const missingAddressEntries = activeEntries.filter(
    (entry) => !resolveDeliveryAddress(entry),
  );
  const missingAddressCount = missingAddressEntries.length;
  const missingAddressLabelAll = [
    ...new Set(
      missingAddressEntries.map((entry) => {
        const customer = entry.customerName?.trim();
        const location = entry.locationName?.trim();
        if (customer && location && customer !== location) return `${customer}(${location})`;
        return customer || location || "업체 미상";
      }),
    ),
  ].sort((a, b) => a.localeCompare(b, "ko"));
  const missingAddressLabels = missingAddressLabelAll.slice(0, 6);

  const entryDisplayWarnings = (entry: ScheduleEntry) =>
    filterDisplayedScheduleWarnings(
      parseJson<string[]>(entry.warningsJson, []).map(currentLoadingWarning),
      {
        mode: resolveBoxLoadingMode(entry),
        palletCount: entry.palletCount,
        isPersonLogisticsWarning: logisticsLooksLikePersonName,
      },
    );

  const provisionalPltEntries = activeEntries.filter((entry) =>
    entryDisplayWarnings(entry).some(isProvisionalPltWarning),
  );
  const provisionalPltCount = provisionalPltEntries.length;
  const provisionalPltProducts = [
    ...new Set(
      provisionalPltEntries
        .map((entry) => entry.productName?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ]
    .sort((a, b) => a.localeCompare(b, "ko"))
    .slice(0, 6);

  const warnings = [
    ...new Set(
      activeEntries.flatMap((entry) =>
        entryDisplayWarnings(entry).filter((warning) => !isProvisionalPltWarning(warning)),
      ),
    ),
  ].slice(0, 4);
  // 박스 적재 방식(합적·낱개·별도 PLT)이 이미 잡힌 건은「PLT 미계산」안내에서 뺀다.
  const pltUnknownEntries = activeEntries.filter((entry) => {
    if (entry.palletCount != null) return false;
    const mode = resolveBoxLoadingMode(entry);
    return mode !== "shared" && mode !== "loose" && mode !== "pallet";
  });
  const pltUnknownCount = pltUnknownEntries.length;
  const pltUnknownProducts = [
    ...new Set(
      pltUnknownEntries
        .map((entry) => entry.productName?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ]
    .sort((a, b) => a.localeCompare(b, "ko"))
    .slice(0, 6);
  const hasNoticeItems =
    zoneHints.length > 0 ||
    looseBoxCount > 0 ||
    missingAddressCount > 0 ||
    provisionalPltCount > 0 ||
    pltUnknownCount > 0 ||
    warnings.length > 0;
  const vehicleOptions = [...vehicles.map((vehicle) => ({
    id: vehicle.id,
    vehicleName: vehicle.vehicleName,
  })), ...EXTERNAL_TRANSPORTS];

  function qtyLabelFor(entry: Pick<ScheduleEntry, "boxCount" | "palletCount">) {
    const parts: string[] = [];
    const boxes = normalizeWholeCount(entry.boxCount);
    const pallets = normalizeWholeCount(entry.palletCount);
    if (boxes != null) parts.push(`${formatNumber(boxes)} 박스`);
    if (pallets != null && (pallets > 0 || entry.boxCount == null)) {
      parts.push(`${formatNumber(pallets)} PLT`);
    }
    return parts.join(" · ") || "PLT·박스 미확인";
  }

  const actionReturnTo = view === "confirm" ? "confirm" : "request";

  function card(entry: ScheduleEntry) {
    const recommended = parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
    const selected = selectedVehicle(entry);
    const qtyUnit = entry.palletCount != null && entry.boxCount == null ? "plt" : "box";
    const quantity =
      qtyUnit === "plt"
        ? (normalizeWholeCount(entry.palletCount) ?? 0)
        : (normalizeWholeCount(entry.boxCount) ?? 0);
    const qtyLabel = qtyLabelFor(entry);
    const moveFlags = visitOrderMoveFlags(visitOrderEntries, entry.id);
    const visitRank = visitOrderDisplayRank(visitOrderEntries, entry.id);
    const boxLoadingMode = resolveBoxLoadingMode(entry);

    return (
      <ScheduleEntryCard
        consolidateGroupId={entry.consolidateGroupId}
        consolidateLabel={consolidateLabel(entry.consolidateGroupId)}
        customerName={entry.customerName}
        date={date}
        id={entry.id}
        key={entry.id}
        locationName={entry.locationName}
        visitOrderRank={visitRank}
        logistics={entry.logistics}
        productName={entry.productName}
        qtyLabel={qtyLabel}
        qtyUnit={qtyUnit}
        boxLoadingMode={boxLoadingMode}
        boxPallets={normalizeWholeCount(entry.palletCount)}
        boxLoadingTarget={entry.boxLoadingTarget ?? ""}
        quantity={quantity}
        reason={selected?.vehicleTypeId === "external:charter" ? "용차 · 회사에서 납품지까지 편도 경로 확인 가능" : externalTransport(selected?.vehicleTypeId) ? "택배 · 차량 경로에서 제외" : reasonOneLine(entry.recommendationReason)}
        recommendedName={recommended?.vehicleName ?? null}
        recommendedVehicleTypeId={recommended?.vehicleTypeId ?? null}
        regionTypeLabel={regionTypeLabel(entry.regionType)}
        selectedCount={selected?.vehicleCount ?? 1}
        selectedName={selected?.vehicleName ?? null}
        selectedVehicleTypeId={selected?.vehicleTypeId ?? null}
        status={entry.status}
        transportFee={selected ? resolveTransportFee(entry) : null}
        charterFare={resolveCharterFare(entry)}
        charterCompany={resolveCharterCompany(entry)}
        deliveryAddress={resolveDeliveryAddress(entry)}
        vehicles={vehicleOptions}
        canMoveUp={moveFlags.canMoveUp}
        canMoveDown={moveFlags.canMoveDown}
        warnings={[...new Set([
          ...filterDisplayedScheduleWarnings(
            parseJson<string[]>(entry.warningsJson, []).map(currentLoadingWarning),
            {
              mode: boxLoadingMode,
              palletCount: entry.palletCount,
              isPersonLogisticsWarning: logisticsLooksLikePersonName,
            },
          ),
          ...(needsBoxLoadingReview(entry.boxCount, entry.palletCount, boxLoadingMode)
            ? ["박스 적재 공간·방식 확인 필요"]
            : []),
        ])]}
        returnTo={actionReturnTo}
        allowConfirm={view === "confirm" && Boolean(selected?.vehicleTypeId)}
      />
    );
  }

  function cards(list: ScheduleEntry[]) {
    return groupScheduleCards(list).map((group) => {
      const first = group[0];
      const allMembers = first.consolidateGroupId ? entries.filter((entry) => entry.consolidateGroupId === first.consolidateGroupId) : [];
      if (!first.consolidateGroupId || allMembers.length < 2) return card(first);
      const selected = selectedVehicle(first);
      const totalPallets = group.reduce(
        (sum, entry) => sum + (normalizeWholeCount(entry.palletCount) ?? 0),
        0,
      );
      const unknownPallets = group.filter((entry) => entry.palletCount == null).length;
      const warnings = [...new Set(group.flatMap((entry) =>
        filterDisplayedScheduleWarnings(
          parseJson<string[]>(entry.warningsJson, []).map(currentLoadingWarning),
          {
            mode: resolveBoxLoadingMode(entry),
            palletCount: entry.palletCount,
            isPersonLogisticsWarning: logisticsLooksLikePersonName,
          },
        ),
      ))];
      if (
        group.some((entry) =>
          needsBoxLoadingReview(entry.boxCount, entry.palletCount, resolveBoxLoadingMode(entry)),
        )
      ) {
        warnings.push("박스 적재 방식·공간 확인 필요. 카드「박스 적재」에서 지정하세요.");
      }
      if (new Set(group.map((entry) => selectedVehicle(entry)?.vehicleTypeId ?? "")).size > 1) warnings.push("묶음 내 차량 배정이 서로 다릅니다. 차량을 확인하세요.");
      if (allMembers.some((entry) => entry.status !== first.status)) warnings.push("이 묶음의 일부 품목이 다른 상태에 있습니다. 다른 상태 칸도 확인하세요.");
      const boxReview = group.some((entry) =>
        needsBoxLoadingReview(entry.boxCount, entry.palletCount, resolveBoxLoadingMode(entry)),
      );
      const groupHasVehicle = group.every((entry) => Boolean(selectedVehicle(entry)?.vehicleTypeId));
      const moveFlags = visitOrderMoveFlags(visitOrderEntries, first.id);
      const visitRank = visitOrderDisplayRank(visitOrderEntries, first.id);
      return <ScheduleGroupCard
        key={`${first.consolidateGroupId}-${first.status}`}
        date={date} groupId={first.consolidateGroupId} label={consolidateLabel(first.consolidateGroupId) ?? "합차"}
        status={first.status} selectedVehicleId={selected?.vehicleTypeId ?? null}
        returnTo={actionReturnTo} allowConfirm={view === "confirm" && groupHasVehicle}
        canMoveUp={moveFlags.canMoveUp} canMoveDown={moveFlags.canMoveDown}
        visitOrderRank={visitRank}
        vehicleName={selected?.vehicleName ?? null} vehicleCount={selected?.vehicleCount ?? 1} vehicles={vehicleOptions} warnings={warnings}
        totalLabel={unknownPallets || boxReview ? `적재 ${formatNumber(totalPallets)} PLT · 확인 필요` : `적재 ${formatNumber(totalPallets)} PLT`}
        items={group.map((entry) => {
          const itemVehicle = selectedVehicle(entry);
          const qtyUnit = entry.palletCount != null && entry.boxCount == null ? "plt" as const : "box" as const;
          return {
            id: entry.id,
            locationName: entry.locationName,
            customerName: entry.customerName,
            productName: entry.productName,
            vehicleId: itemVehicle?.vehicleTypeId ?? null,
            boxLoadingMode: resolveBoxLoadingMode(entry),
            boxPallets: normalizeWholeCount(entry.palletCount),
            boxLoadingTarget: entry.boxLoadingTarget ?? "",
            transportFee: itemVehicle ? resolveTransportFee(entry) : null,
            charterFare: resolveCharterFare(entry),
            charterCompany: resolveCharterCompany(entry),
            quantity:
              qtyUnit === "plt"
                ? (normalizeWholeCount(entry.palletCount) ?? 0)
                : (normalizeWholeCount(entry.boxCount) ?? 0),
            qtyUnit,
            qtyLabel: qtyLabelFor(entry),
          };
        })}
      />;
    });
  }

  const mainHref = `/?date=${encodeURIComponent(date)}`;
  const deliveryHref = `/?section=delivery&date=${encodeURIComponent(date)}`;
  const boardHref = `/?section=board&date=${encodeURIComponent(date)}`;
  const reviewHref =
    view === "delivery" ? "#review-consolidate" : `${deliveryHref}#review-consolidate`;
  const sectionTab =
    view === "confirm"
      ? "board"
      : view === "supply"
        ? "supply"
        : view === "delivery"
          ? "delivery"
          : "main";

  const deliveryEntries = entries.map((entry) => ({
    id: entry.id,
    deliveryDate: entry.deliveryDate,
    customerName: entry.customerName,
    locationName: entry.locationName,
    productCode: entry.productCode,
    productName: entry.productName,
    quantity: entry.quantity,
    boxCount: entry.boxCount,
    piecesPerBox: entry.piecesPerBox,
    palletCount: entry.palletCount,
    logistics: entry.logistics,
    recommendedVehicleJson: entry.recommendedVehicleJson,
    selectedVehicleJson: entry.selectedVehicleJson,
    staff: entry.staff,
    notes: entry.notes,
    charterFare: resolveCharterFare(entry),
    charterCompany: resolveCharterCompany(entry),
    deliveryAddress: resolveDeliveryAddress(entry),
    status: entry.status,
  }));
  const logisticsOptions = [
    ...vehicles.map((vehicle) => vehicle.vehicleName),
    "용차",
    "경동택배",
  ];
  const tripEntries = entries.map((entry) => ({
    deliveryDate: entry.deliveryDate,
    customerName: entry.customerName,
    locationName: entry.locationName,
    productName: entry.productName,
    boxCount: entry.boxCount,
    palletCount: entry.palletCount,
    logistics: entry.logistics,
    recommendedVehicleJson: entry.recommendedVehicleJson,
    selectedVehicleJson: entry.selectedVehicleJson,
    notes: entry.notes,
    charterFare: resolveCharterFare(entry),
    charterCompany: resolveCharterCompany(entry),
    deliveryAddress: resolveDeliveryAddress(entry),
  }));

  const headCopy =
    view === "main"
      ? "당일 호차 요약과 호차별 납품일정을 한눈에 확인합니다."
      : view === "supply"
        ? "일일 공급 계획 수량을 확인하고 납품예상으로 반영합니다."
        : view === "delivery"
          ? "납품예상 표를 확인하고 합차한 뒤 확정으로 이어갑니다."
          : "신청·확정·완료 내역을 한 화면에서 관리합니다.";

  return (
    <div className="dispatch-page">
      <header className="dispatch-page-head">
        <div>
          <p className="dispatch-eyebrow">DAILY DELIVERY BOARD</p>
          <h1>배차 관리</h1>
          <p>{headCopy}</p>
        </div>
        <div className="dispatch-head-actions">
          <ScheduleRegisterDialog date={date} />
          <ExportMenu date={date} />
        </div>
      </header>

      <PeriodSharePanel boardDate={date} />

      <ErrorText message={params.error} />
      <SuccessText message={params.ok} />
      {params.notice && params.excelRetry ? (
        <Alert variant="warn" title="후처리 확인 필요">
          <p>{params.notice}</p>
          <form action={retryExcelDayFollowUp} className="mt-2">
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="retry" value={params.excelRetry} />
            <button type="submit" className="dispatch-secondary-button">실패한 후처리 다시 실행</button>
          </form>
        </Alert>
      ) : params.notice ? (
        <Alert variant="warn" title="확인">{params.notice}</Alert>
      ) : null}

      <SupplyPlanSyncProvider>
      <div className="dispatch-control-row">
        <DateSwitcher
          basePath="/"
          dates={knownDates}
          value={date}
          extraParams={{
            ...(view === "confirm"
              ? { section: "board" }
              : view === "supply"
                ? { section: "supply" }
                : view === "delivery"
                  ? { section: "delivery" }
                  : {}),
            ...(params.share === "period" ? { share: "period" } : {}),
          }}
        />
        <div className="dispatch-summary" aria-label={`${formatSheetDate(date)} 일정 요약`}>
          <div><span>전체</span><strong>{entries.length}</strong></div>
          <div><span>확정</span><strong>{confirmedEntries.length}</strong></div>
          <div><span>완료</span><strong>{doneEntries.length}</strong></div>
        </div>
      </div>

        <DispatchSectionTabs
          date={date}
          section={sectionTab}
          share={params.share === "period" ? "period" : undefined}
        />

      <section className="dispatch-workflow" aria-label="업무 흐름">
        <b>업무 흐름</b>
        <SupplyPlanFlushLink href={mainHref} className="dispatch-workflow-step">
          <i>1</i> 요약·호차
        </SupplyPlanFlushLink>
        <SupplyPlanFlushLink
          href={reviewHref}
          className={`dispatch-workflow-step ${reviewEntries.length ? "dispatch-workflow-step-active" : ""}`}
        >
          <i>2</i> 신청 합차 · {reviewEntries.length}건
        </SupplyPlanFlushLink>
        <SupplyPlanFlushLink
          href={boardHref}
          className={`dispatch-workflow-step ${confirmedEntries.length ? "dispatch-workflow-step-active" : ""}`}
        >
          <i>3</i> 배차 확정 · {confirmedEntries.length}건
        </SupplyPlanFlushLink>
        <SupplyPlanFlushLink
          href={boardHref}
          className={`dispatch-workflow-step ${doneEntries.length ? "dispatch-workflow-step-active" : ""}`}
        >
          <i>4</i> 납품 완료 · {doneEntries.length}건
        </SupplyPlanFlushLink>
      </section>

      <datalist id="location-options">
        {regions.map((region) => <option key={region.id} value={region.locationName} />)}
      </datalist>

      {view === "main" ? (
        <>
          <section className="dispatch-request-summary" aria-label={`${formatSheetDate(date)} 배차 요약`}>
            <div className="dispatch-request-summary-head">
              <div>
                <h2>{formatSheetDate(date)} 요약</h2>
                <p>
                  호차 적재·용차비·확인 사항입니다. 아래 호차별 납품일정을 본 뒤{" "}
                  <a href={deliveryHref}>납품예상</a>에서 합차하거나{" "}
                  <a href={boardHref}>확정·완료</a>로 이어가세요.
                </p>
              </div>
              <div className="dispatch-request-summary-actions">
                {reviewEntries.length ? (
                  <a className="dispatch-secondary-button" href={reviewHref}>
                    신청 {reviewEntries.length}건 합차
                  </a>
                ) : null}
                <a className="dispatch-secondary-button" href="#trip-schedule">
                  호차별 납품일정
                </a>
                <DaySchedulesDeleteForm
                  date={date}
                  returnTo="main"
                  dayDeletableCount={reviewEntries.length + confirmedEntries.length}
                />
              </div>
            </div>

            <div className="dispatch-request-summary-grid">
              <div className="dispatch-request-loads" aria-label="호차별 잔여 PLT">
                {vehicleUsage.map((vehicle) => {
                  const maxPallet = vehicle.maxPallet ?? 0;
                  const overOneTruck = maxPallet > 0 && vehicle.pallets > maxPallet;
                  const weightAlert = vehicle.weight.overSingleVehicle;
                  return (
                    <article
                      className={`dispatch-request-load${overOneTruck || weightAlert ? " is-alert" : ""}`}
                      key={vehicle.id}
                    >
                      <strong>{vehicle.name}</strong>
                      <span>{vehicle.region || "—"}</span>
                      <b>
                        {vehicle.count
                          ? `${vehicle.count}건 · ${formatNumber(vehicle.pallets)}/${formatNumber(maxPallet)} PLT`
                          : `0/${formatNumber(maxPallet)} PLT`}
                      </b>
                      <small>
                        잔여 {formatNumber(vehicle.remaining)} PLT
                        {vehicle.neededTrucks > 1 ? ` · ${vehicle.neededTrucks}대 필요` : ""}
                        {overOneTruck ? " · 한도 초과" : ""}
                        {weightAlert ? " · 중량 초과" : ""}
                        {vehicle.weight.unknownCount > 0 ? ` · 중량미확인 ${vehicle.weight.unknownCount}` : ""}
                      </small>
                    </article>
                  );
                })}
                <a
                  href={
                    charterSummary.missingFareCount > 0
                      ? `${boardHref}#charter-fee`
                      : boardHref
                  }
                  className={`dispatch-request-load dispatch-request-load-charter${
                    charterSummary.count > 0 && charterSummary.missingFareCount > 0 ? " is-alert" : ""
                  }`}
                  aria-label="용차 요약 · 확정·완료에서 용차비 입력"
                >
                  <strong>용차</strong>
                  <span>
                    {charterSummary.count
                      ? `${formatNumber(charterSummary.count)}건 · ${formatNumber(charterSummary.pallets)} PLT`
                      : "배정 없음"}
                  </span>
                  <b>
                    {charterSummary.totalFare > 0
                      ? `합계 ${formatNumber(charterSummary.totalFare)}원`
                      : charterSummary.count > 0
                        ? "비용 미입력"
                        : "0원"}
                  </b>
                  <small>
                    {charterSummary.tripCount > 0
                      ? `운행 ${formatNumber(charterSummary.tripCount)}`
                      : "운행 0"}
                    {charterSummary.missingFareCount > 0
                      ? ` · 미입력 ${formatNumber(charterSummary.missingFareCount)} · 용차비 입력`
                      : charterSummary.count > 0
                        ? " · 확정·완료에서 확인"
                        : ""}
                  </small>
                </a>
              </div>

              <div className="dispatch-request-notices" aria-label="확인 사항">
                <h3>확인 사항</h3>
                {zoneHints.length ? <p>권역: {zoneHints.join(" · ")}</p> : null}
                {missingAddressCount > 0 ? (
                  <p>
                    주소 미입력 {formatNumber(missingAddressCount)}건
                    {missingAddressLabels.length
                      ? ` · ${missingAddressLabels.join(", ")}${
                          missingAddressLabelAll.length > missingAddressLabels.length ? "…" : ""
                        }`
                      : ""}{" "}
                    — 카드「수정」또는 호차별 납품일정에서 확인
                  </p>
                ) : null}
                {looseBoxCount > 0 ? (
                  <p>추가 PLT 없는 박스 {formatNumber(looseBoxCount)}개 · 적재·고정 확인</p>
                ) : null}
                {provisionalPltCount > 0 ? (
                  <p>
                    잠정 kg/PLT 환산 {formatNumber(provisionalPltCount)}건
                    {provisionalPltProducts.length
                      ? ` · ${provisionalPltProducts.join(", ")}${
                          provisionalPltCount > provisionalPltProducts.length ? "…" : ""
                        }`
                      : ""}{" "}
                    — 잔여 PLT는 참고용 ·{" "}
                    <a href="/products">설정→상품</a>
                    에 박스/PLT 등록
                  </p>
                ) : null}
                {pltUnknownCount > 0 ? (
                  <p>
                    PLT 미계산 {formatNumber(pltUnknownCount)}건
                    {pltUnknownProducts.length
                      ? ` · ${pltUnknownProducts.join(", ")}${pltUnknownCount > pltUnknownProducts.length ? "…" : ""}`
                      : ""}{" "}
                    —{" "}
                    <a href="/products">설정→상품</a>
                    (박스/PLT·중량) 보강 또는 카드「박스 적재」에서 지정
                  </p>
                ) : null}
                {warnings.length
                  ? warnings.map((warning) => <p key={warning}>{warning}</p>)
                  : null}
                {!hasNoticeItems ? (
                  <p className="dispatch-no-warning">확인이 필요한 경고가 없습니다.</p>
                ) : null}
              </div>
            </div>
          </section>

          <section className="dispatch-trip-section" aria-label={`${formatSheetDate(date)} 호차별 납품일정`}>
            <TripSchedulePreview date={date} entries={tripEntries} embedded />
          </section>
        </>
      ) : view === "supply" ? (
        <section className="request-plan-panels" aria-label="일일 공급 계획">
          <div className="request-plan-panels-head">
            <div>
              <h2>일일 공급 계획</h2>
              <p>{supplyPlanMeta(supplyPlanSnapshot)}</p>
            </div>
            <SupplyPlanFlushLink className="dispatch-secondary-button" href={deliveryHref}>
              납품예상으로
            </SupplyPlanFlushLink>
          </div>
          <SupplyPlanSheetPreview panel snapshot={supplyPlanSnapshot} boardDate={date} />
        </section>
      ) : view === "delivery" ? (
        <>
          <section className="request-plan-panels" aria-label="납품예상 일정표">
            <div className="request-plan-panels-head">
              <div>
                <h2>납품예상 일정표</h2>
                <p>{deliveryScheduleMeta(date, deliveryEntries)}</p>
              </div>
              <a className="dispatch-secondary-button" href={mainHref}>
                메인 요약
              </a>
            </div>
            <DeliverySchedulePreview
              panel
              date={date}
              entries={deliveryEntries}
              supplyDates={listSupplyPlanDates(supplyPlanSnapshot)}
              logisticsOptions={logisticsOptions}
            />
          </section>

          <section
            className="dispatch-request-review"
            id="review-consolidate"
            aria-label="신청 확인 · 합차"
          >
            <div className="dispatch-request-review-head">
              <div>
                <h2>신청 확인 · 합차</h2>
                <p>
                  같은 차량·가까운 납품을 선택해 합차하세요. 합차가 끝나면 아래 버튼으로
                  확정·완료 탭에서 배차 확정하세요.
                </p>
              </div>
              <b>{reviewEntries.length}</b>
            </div>
            {reviewEntries.length ? (
              <ScheduleSelectionRoot
                date={date}
                returnTo="request"
                allowConfirm={false}
                entryIds={reviewEntries.map((entry) => entry.id)}
                confirmableEntryIds={[]}
                dayDeletableCount={reviewEntries.length + confirmedEntries.length}
              >
                <div className="dispatch-card-list dispatch-request-review-cards">
                  {cards(reviewEntries)}
                </div>
              </ScheduleSelectionRoot>
            ) : (
              <p className="dispatch-column-empty">확인할 신청이 없습니다. 납품을 등록하면 여기에 나타납니다.</p>
            )}
            {reviewEntries.length ? (
              <div className="dispatch-request-handoff">
                <a className="dispatch-primary-button" href={`${boardHref}#review-consolidate`}>
                  확정·완료에서 신청 {reviewEntries.length}건 확정하기
                </a>
                <p>차량·합차를 확인한 뒤 확정 탭 왼쪽 「신청」 칸에서 배차 확정합니다.</p>
              </div>
            ) : null}
          </section>
        </>
      ) : (
        <div className="dispatch-workspace dispatch-workspace-confirm">
          <ScheduleSelectionRoot
            date={date}
            returnTo="confirm"
            allowConfirm
            entryIds={activeEntries.map((entry) => entry.id)}
            confirmableEntryIds={reviewEntries
              .filter((entry) => Boolean(selectedVehicle(entry)?.vehicleTypeId))
              .filter((entry) => {
                if (!entry.consolidateGroupId) return true;
                // 합차 그룹은 전원이 차량 있을 때만 선택 확정 가능
                return reviewEntries
                  .filter((peer) => peer.consolidateGroupId === entry.consolidateGroupId)
                  .every((peer) => Boolean(selectedVehicle(peer)?.vehicleTypeId));
              })
              .map((entry) => entry.id)}
            dayDeletableCount={reviewEntries.length + confirmedEntries.length}
          >
            <section className="dispatch-board dispatch-board-confirm" aria-label={`${formatSheetDate(date)} 배차 보드`}>
              <section className="dispatch-column dispatch-column-review" id="review-consolidate">
                <div className="dispatch-column-head">
                  <div>
                    <i />
                    <strong>신청</strong>
                    <span>차량과 납품 확인 · 합차</span>
                  </div>
                  <b>{reviewEntries.length}</b>
                </div>
                <div className="dispatch-card-list">
                  {reviewEntries.length ? cards(reviewEntries) : <p className="dispatch-column-empty">확인할 신청이 없습니다.</p>}
                </div>
              </section>
              <section className="dispatch-column dispatch-column-confirmed">
                <div className="dispatch-column-head">
                  <div>
                    <i />
                    <strong>배차 확정</strong>
                    <span>출발 예정</span>
                  </div>
                  <b>{confirmedEntries.length}</b>
                </div>
                <div className="dispatch-card-list">
                  {confirmedEntries.length ? cards(confirmedEntries) : <p className="dispatch-column-empty">확정된 배차가 없습니다.</p>}
                </div>
                <div className="dispatch-column-head dispatch-completed-head">
                  <div>
                    <i />
                    <strong>납품 완료</strong>
                    <span>처리 종료</span>
                  </div>
                  <b>{doneEntries.length}</b>
                </div>
                <div className="dispatch-card-list">
                  {doneEntries.length ? cards(doneEntries) : <p className="dispatch-column-empty">완료된 납품이 없습니다.</p>}
                </div>
              </section>
            </section>
          </ScheduleSelectionRoot>
        </div>
      )}
      </SupplyPlanSyncProvider>
    </div>
  );
}
