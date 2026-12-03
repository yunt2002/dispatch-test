"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import type { RegionLookup } from "@/lib/delivery-excel";
import {
  loadingRateForPallets,
  recommendForQuantity,
  vehicleCountForPallets,
  type VehicleRecommendation,
} from "@/lib/dispatch-group";
import { optionalText, text } from "@/lib/form";
import { normalizeWholeCount, parseJson } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import {
  capacityUnits,
  consolidateEntries,
  splitConsolidateGroup,
} from "@/lib/consolidate";
import { resolveLocationFromCustomer } from "@/lib/delivery-customers";
import { resolveDefaultsFromProduct } from "@/lib/product-loading";
import { rebalanceDayFleet } from "@/lib/rebalance-day-fleet";
import { getDispatchSettings } from "@/lib/settings";
import { confirmDispatchBatch } from "@/lib/dispatch-batches";
import { scheduleEntryHasAssignedVehicle } from "@/lib/schedule-confirm-vehicle";
import { externalTransport, parseTransportFee } from "@/lib/external-transport";
import {
  boxLoadingPallets,
  filterResolvedBoxLoadingWarnings,
  inferDefaultBoxLoadingMode,
  isBoxLoadingMode,
} from "@/lib/schedule-box-loading";
import { deleteActiveScheduleEntriesAndSettings } from "@/lib/schedule-entry-settings";
import { transitionScheduleStatus } from "@/lib/schedule-status-transition";
import { findCustomProduct } from "@/lib/custom-product";
import { loadCustomProducts } from "@/lib/custom-product-server";
import { explicitScheduleVehicleReason } from "@/lib/schedule-vehicle-source";
import { logisticsVehicleHint } from "@/lib/excel-day-register";
import {
  resolveCharterCompany,
  resolveCharterFare,
  stripStructuredScheduleNotes,
} from "@/lib/schedule-entry-extras";
import { EXCEL_LOGISTICS_REASON_PREFIX } from "@/lib/schedule-vehicle-source";
import { simulationVehicleName } from "@/lib/simulation-vehicles";
import { planVisitOrderMove } from "@/lib/visit-order-move";

/**
 * 일반 폼 action용: 항상 redirect.
 * 인라인(fetch) 저장은 `updateDeliveryOpsFields`처럼 `{ ok }`를 반환하는 함수를 쓴다.
 * `<form action={updateDeliveryOpsFields}>` 로 연결하지 말 것.
 */
function go(formData: FormData, params: Record<string, string | undefined>): never {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) q.set(key, value);
  }
  const returnTo = String(formData.get("returnTo") ?? "");
  if (returnTo === "confirm") q.set("section", "board");
  else if (returnTo === "request") q.set("section", "delivery");
  else if (returnTo === "supply") q.set("section", "supply");
  // returnTo 없음·main → 메인(기본, section 없음)
  const qs = q.toString();
  revalidatePath("/");
  revalidatePath("/confirm");
  redirect(qs ? `/?${qs}` : "/");
}

export type ScheduleActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

function parsePositive(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 박스·PLT 수량은 올림 정수로만 저장한다. */
function parseWholeQuantity(raw: string | undefined): number | null {
  const n = parsePositive(raw);
  return n == null ? null : (normalizeWholeCount(n) ?? null);
}

async function loadRegions(): Promise<RegionLookup> {
  const regions = await prisma.regionMaster.findMany();
  return new Map(
    regions.map((region) => [
      region.locationName,
      {
        regionType: region.regionType,
        preferredVehicleTypeId: region.preferredVehicleTypeId,
      },
    ]),
  );
}

export async function updateBoxLoading(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const mode = text(formData, "loadingMode");
  if (!isBoxLoadingMode(mode)) go(formData, { date, error: "박스 적재 방식을 확인하세요." });
  const target = mode === "shared" ? text(formData, "loadingTarget") : "";
  if (target.length > 120) go(formData, { date, error: "합적 대상은 120자 이내로 입력하세요." });
  const pallets = boxLoadingPallets(mode, text(formData, "extraPallets"));
  if (pallets == null) go(formData, { date, error: "별도 PLT 수량은 1 이상의 정수로 입력하세요." });
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry || entry.boxCount == null || entry.status === "DONE" || entry.status === "CANCELLED") go(formData, { date, error: "수정 가능한 박스 납품을 확인하세요." });
  const members = entry.consolidateGroupId ? await prisma.scheduleEntry.findMany({ where: { consolidateGroupId: entry.consolidateGroupId, deliveryDate: entry.deliveryDate, status: { in: ["PLANNED", "CONFIRMED"] } } }) : [entry];
  const selected = parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null);
  const total = members.reduce((sum, member) => sum + (member.id === id ? pallets : capacityUnits(member.palletCount, member.boxCount)), 0);
  const count = selected ? vehicleCountForPallets(total, selected.maxPallet) : 1;
  const updated = selected ? { ...selected, vehicleCount: count, loadingRate: loadingRateForPallets(total, selected.maxPallet, count) } : null;
  const previousWarnings = parseJson<string[]>(entry.warningsJson, []);
  const warnings =
    mode === "unknown" ? previousWarnings : filterResolvedBoxLoadingWarnings(previousWarnings, mode);
  await prisma.$transaction([
    prisma.scheduleEntry.update({
      where: { id },
      data: {
        palletCount: pallets,
        warningsJson: JSON.stringify(warnings),
        boxLoadingMode: mode,
        boxLoadingTarget: target || null,
      },
    }),
    ...(updated ? [prisma.scheduleEntry.updateMany({ where: { id: { in: members.map((member) => member.id) } }, data: { selectedVehicleJson: JSON.stringify(updated) } })] : []),
  ]);
  await rebalanceDayFleet(entry.deliveryDate);
  revalidatePath("/");
  go(formData, { date: entry.deliveryDate, ok: "박스 적재 방식을 저장했습니다. 공간과 고정 상태를 확인하세요." });
}

/** 당일 차량별 잔여 PLT (한도 − 입력된 추가 PLT 합). */
async function remainingPalletsByVehicle(deliveryDate: string) {
  const [vehicles, entries] = await Promise.all([
    prisma.vehicleType.findMany({ where: { isActive: true } }),
    prisma.scheduleEntry.findMany({
      where: { deliveryDate, status: { notIn: ["CANCELLED", "DONE"] } },
    }),
  ]);
  const used = new Map<string, number>();
  for (const entry of entries) {
    const selected =
      parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null) ??
      parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
    if (!selected) continue;
    const units = capacityUnits(entry.palletCount, entry.boxCount);
    if (units <= 0) continue;
    used.set(selected.vehicleTypeId, (used.get(selected.vehicleTypeId) ?? 0) + units);
  }
  const remaining: Record<string, number> = {};
  for (const vehicle of vehicles) {
    const max = vehicle.maxPallet ?? 0;
    remaining[vehicle.id] = Math.max(0, max - (used.get(vehicle.id) ?? 0));
  }
  return remaining;
}

/** 지역·수량 입력 → 추천(또는 수동 차량) 후 일정 등록 */
export async function registerSchedule(formData: FormData) {
  const deliveryDate = text(formData, "deliveryDate");
  let locationName = optionalText(formData, "locationName");
  let customerName = optionalText(formData, "customerName");
  const productNames = formData.getAll("productName").map((value) => String(value).trim() || null);
  const quantities = formData.getAll("quantity").map((value) => parseWholeQuantity(String(value)));
  const qtyUnits = formData.getAll("qtyUnit").map((value) => String(value));
  const productName = productNames[0] ?? null;
  const notes = optionalText(formData, "notes");
  const vehicleTypeId = optionalText(formData, "vehicleTypeId");

  if (!deliveryDate) {
    go(formData, { error: "납품일은 필수입니다." });
  }
  if (!productNames.length || productNames.length !== quantities.length || quantities.length !== qtyUnits.length || quantities.some((quantity) => quantity == null) || qtyUnits.some((unit) => unit !== "box" && unit !== "plt")) {
    go(formData, {
      error: "모든 품목의 수량과 단위를 확인하세요.",
      date: deliveryDate,
    });
  }
  if (productNames.length > 1 && productNames.some((name) => !name)) {
    go(formData, { date: deliveryDate, error: "여러 품목을 등록할 때는 각 품명을 입력하세요." });
  }

  const customProducts = await loadCustomProducts();
  if (!locationName || !customerName) {
    const defaults = findCustomProduct(customProducts, productName) ?? resolveDefaultsFromProduct(productName);
    if (!locationName) locationName = defaults.locationName;
    if (!customerName) customerName = defaults.customerName;
  }

  // 거래처만 고른 경우 locationHint → 지역 보정
  if (!locationName && customerName) {
    locationName = resolveLocationFromCustomer(customerName);
  }

  if (productNames.length > 1 && !customerName) {
    go(formData, { date: deliveryDate, error: "여러 품목을 등록할 거래처를 선택하세요." });
  }

  if (!locationName) {
    go(formData, {
      error: "지역을 선택하거나, 거래처·품명으로 자동 매핑을 쓰세요.",
      date: deliveryDate,
    });
  }

  const resolvedLocation = locationName.trim();

  const [vehicles, regions, settings, remainingByVehicleId] = await Promise.all([
    prisma.vehicleType.findMany({ where: { isActive: true } }),
    loadRegions(),
    getDispatchSettings(),
    remainingPalletsByVehicle(deliveryDate),
  ]);

  const maxVisit = await prisma.scheduleEntry.aggregate({
    where: { deliveryDate },
    _max: { visitOrder: true },
  });
  const firstVisitOrder = (maxVisit._max.visitOrder ?? -1) + 1;
  const rows = productNames.map((itemName, index) => {
  const qtyUnit = qtyUnits[index];
  const quantity = quantities[index]!;
  const boxCount = qtyUnit === "box" ? quantity : null;
  const palletCount = qtyUnit === "plt" ? quantity : 0;
  const result = recommendForQuantity({
    customProduct: findCustomProduct(customProducts, itemName),
    locationName: resolvedLocation,
    customerName,
    boxCount,
    palletCount,
    productName: itemName,
    vehicles,
    regions,
    kgPerPallet: settings.kgPerPallet,
    remainingByVehicleId,
  });

  const storedPallet = palletCount;
  const recommended = result.recommended;
  let selected = recommended;
  let manualVehicle = false;

  if (vehicleTypeId) {
    const external = externalTransport(vehicleTypeId);
    const picked = vehicles.find((vehicle) => vehicle.id === vehicleTypeId);
    if (!picked && !external) {
      go(formData, { date: deliveryDate, error: "선택한 차량을 확인하세요." });
    }
    if (external) {
      selected = external;
      manualVehicle = true;
    } else if (picked) {
    const vehicleCount = vehicleCountForPallets(storedPallet, picked.maxPallet);
    selected = {
      vehicleTypeId: picked.id,
      vehicleName: picked.vehicleName,
      vehicleCount,
      maxPallet: picked.maxPallet,
      maxWeight: picked.maxWeight,
      loadingRate: loadingRateForPallets(storedPallet, picked.maxPallet, vehicleCount),
      primaryRegionType: picked.primaryRegionType,
      boxPreferred: picked.boxPreferred,
    };
    manualVehicle = Boolean(
      recommended && recommended.vehicleTypeId !== picked.id,
    );
    }
  }

  if (selected) {
    const used = capacityUnits(storedPallet, boxCount);
    remainingByVehicleId[selected.vehicleTypeId] = Math.max(0, (remainingByVehicleId[selected.vehicleTypeId] ?? 0) - used);
  }
  const boxLoadingMode = inferDefaultBoxLoadingMode({
    boxCount,
    palletCount: storedPallet,
    productName: itemName,
  });
  return { data: {
      id: randomUUID(),
      deliveryDate,
      locationName: resolvedLocation,
      regionType: result.regionType,
      customerName: customerName ?? null,
      productName: itemName,
      boxCount,
      palletCount: storedPallet,
      recommendedVehicleJson: recommended ? JSON.stringify(recommended) : null,
      selectedVehicleJson: selected ? JSON.stringify(selected) : null,
      recommendationReason: result.reasonLines.join("\n"),
      warningsJson: JSON.stringify(filterResolvedBoxLoadingWarnings(result.warnings, boxLoadingMode)),
      logistics: selected?.vehicleName ?? null,
      notes,
      boxLoadingMode,
      status: "PLANNED",
      visitOrder: firstVisitOrder + index,
    }, recommended, selected, manualVehicle };
  });

  const groupId = rows.length > 1 ? randomUUID() : null;
  const totalUnits = rows.reduce((sum, row) => sum + capacityUnits(row.data.palletCount, row.data.boxCount), 0);
  const chosen = rows[0].selected;
  const shared = groupId && chosen ? {
    ...chosen,
    vehicleCount: vehicleCountForPallets(totalUnits, chosen.maxPallet),
    loadingRate: loadingRateForPallets(totalUnits, chosen.maxPallet, vehicleCountForPallets(totalUnits, chosen.maxPallet)),
  } : null;
  await prisma.$transaction([
    prisma.scheduleEntry.createMany({ data: rows.map((row) => ({
      ...row.data,
      consolidateGroupId: groupId,
      ...(groupId ? { selectedVehicleJson: shared ? JSON.stringify(shared) : null, logistics: shared?.vehicleName ?? null } : {}),
    })) }),
    ...rows.map(({ recommended, selected, manualVehicle }) => prisma.appLog.create({ data: {
      userAction: "schedule_register",
      routeCode: deliveryDate,
      recommendation: recommended
        ? `${recommended.vehicleName}×${recommended.vehicleCount}`
        : "없음",
      selectedResult: selected
        ? `${selected.vehicleName}×${selected.vehicleCount}${manualVehicle ? " (수동)" : ""}`
        : null,
    } })),
  ]);

  revalidatePath("/");
  await rebalanceDayFleet(deliveryDate);
  const { selected, manualVehicle } = rows[0];
  const vehicleLabel = selected
    ? `${selected.vehicleName}${selected.vehicleCount > 1 ? ` ×${selected.vehicleCount}` : ""}${manualVehicle ? " (수동)" : ""}`
    : "차량 없음";
  go(formData, {
    date: deliveryDate,
    ok: rows.length > 1 ? `${rows.length}개 품목을 하나로 등록했습니다. 차량과 적재량을 확인하세요.` : `등록 · ${vehicleLabel}`,
  });
}

export async function changeScheduleVehicle(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const vehicleTypeId = text(formData, "vehicleTypeId");
  if (!vehicleTypeId) {
    go(formData, { date, error: "바꿀 차량을 선택하세요." });
  }

  const [entry, vehicle] = await Promise.all([
    prisma.scheduleEntry.findUnique({ where: { id } }),
    prisma.vehicleType.findUnique({ where: { id: vehicleTypeId } }),
  ]);
  const external = externalTransport(vehicleTypeId);
  if (!entry || (!vehicle && !external)) {
    go(formData, { date, error: "일정 또는 차량을 확인하세요." });
  }
  if (entry.status === "DONE" || entry.status === "CANCELLED") {
    go(formData, { date, error: "완료된 일정은 차량을 변경할 수 없습니다." });
  }

  const recommended = parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
  const groupmates = entry.consolidateGroupId
    ? await prisma.scheduleEntry.findMany({
        where: {
          consolidateGroupId: entry.consolidateGroupId,
          deliveryDate: entry.deliveryDate,
          status: { in: ["PLANNED", "CONFIRMED"] },
        },
      })
    : [entry];
  const totalPallets = groupmates.reduce(
    (sum, row) => sum + capacityUnits(row.palletCount, row.boxCount),
    0,
  );
  const vehicleCount = vehicleCountForPallets(
    totalPallets || entry.palletCount,
    vehicle?.maxPallet,
  );
  const selected: VehicleRecommendation = external ?? {
    vehicleTypeId: vehicle!.id,
    vehicleName: vehicle!.vehicleName,
    vehicleCount,
    maxPallet: vehicle!.maxPallet,
    maxWeight: vehicle!.maxWeight,
    loadingRate: loadingRateForPallets(
      totalPallets || entry.palletCount,
      vehicle!.maxPallet,
      vehicleCount,
    ),
    primaryRegionType: vehicle!.primaryRegionType,
    boxPreferred: vehicle!.boxPreferred,
  };

  await prisma.scheduleEntry.updateMany({
    where: { id: { in: groupmates.map((row) => row.id) } },
    data: {
      selectedVehicleJson: JSON.stringify(selected),
      logistics: selected.vehicleName,
    },
  });

  await prisma.appLog.create({
    data: {
      userAction: "schedule_vehicle_change",
      routeCode: date,
      recommendation: recommended?.vehicleName ?? null,
      selectedResult: entry.consolidateGroupId
        ? `${selected.vehicleName} (합차 ${groupmates.length}건)`
        : selected.vehicleName,
    },
  });

  await rebalanceDayFleet(entry.deliveryDate);
  revalidatePath("/");
  const countLabel = selected.vehicleCount > 1 ? ` ×${selected.vehicleCount}` : "";
  const groupLabel =
    entry.consolidateGroupId && groupmates.length > 1
      ? ` · 합차 ${groupmates.length}건`
      : "";
  go(formData, { date, ok: `${selected.vehicleName}${countLabel}${groupLabel}로 바꿨습니다.` });
}

export async function saveScheduleTransportFee(formData: FormData) {
  const id = text(formData, "id");
  const date = text(formData, "date");
  const vehicleId = text(formData, "vehicleId");
  const feeKindRaw = optionalText(formData, "feeKind");
  const raw = parseTransportFee(text(formData, "amount"));
  if (raw === null) {
    go(formData, {
      date,
      error: "금액은 0원 이상 10억 원 이하의 정수로 입력하세요.",
    });
  }
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  const selected =
    entry &&
    (parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null) ??
      parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null));
  if (
    !entry ||
    entry.deliveryDate !== date ||
    entry.status === "CANCELLED" ||
    !selected ||
    selected.vehicleTypeId !== vehicleId
  ) {
    go(formData, { date, error: "배차나 운송 수단이 변경되었습니다. 다시 확인하세요." });
  }
  const isCharter =
    feeKindRaw === "charter" ||
    vehicleId === "external:charter" ||
    selected.vehicleName === "용차";
  const amount = raw ? Number(raw) : null;

  if (isCharter) {
    const companyRaw = optionalText(formData, "charterCompany");
    const company =
      companyRaw === undefined ? undefined : companyRaw?.trim() ? companyRaw.trim() : null;
    const groupId = entry.consolidateGroupId?.trim();
    const targets = groupId
      ? await prisma.scheduleEntry.findMany({
          where: {
            deliveryDate: date,
            consolidateGroupId: groupId,
            status: { not: "CANCELLED" },
          },
          select: { id: true, selectedVehicleJson: true, recommendedVehicleJson: true },
        })
      : [{ id: entry.id, selectedVehicleJson: entry.selectedVehicleJson, recommendedVehicleJson: entry.recommendedVehicleJson }];
    const charterIds = targets
      .filter((row) => {
        const pick =
          parseJson<VehicleRecommendation | null>(row.selectedVehicleJson, null) ??
          parseJson<VehicleRecommendation | null>(row.recommendedVehicleJson, null);
        return pick?.vehicleTypeId === "external:charter" || pick?.vehicleName === "용차";
      })
      .map((row) => row.id);
    const ids = charterIds.length ? charterIds : [entry.id];
    await prisma.scheduleEntry.updateMany({
      where: { id: { in: ids } },
      data: {
        charterFare: amount,
        ...(company !== undefined ? { charterCompany: company } : {}),
      },
    });
    revalidatePath("/");
    go(formData, {
      date,
      ok: amount != null ? "용차비를 저장했습니다." : "용차비 입력을 지웠습니다.",
    });
  }

  await prisma.scheduleEntry.update({
    where: { id },
    data: { transportFee: amount },
  });
  revalidatePath("/");
  go(formData, {
    date,
    ok: amount != null ? "운송 금액을 저장했습니다." : "운송 금액 입력을 지웠습니다.",
  });
}

function sameQty(a: number | null | undefined, b: number | null): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return a === b;
}

/** 지역·수량·거래처 수정. 지역/수량이 바뀌면 추천을 다시 돌린다. */
export async function updateSchedule(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const locationName = text(formData, "locationName");
  const customerName = optionalText(formData, "customerName");
  const productName = optionalText(formData, "productName");
  const qtyUnit = text(formData, "qtyUnit") === "plt" ? "plt" : "box";
  const quantity = parseWholeQuantity(optionalText(formData, "quantity") ?? undefined);
  const editingCharterFare = formData.has("charterFare");
  const editingCharterCompany = formData.has("charterCompany");
  const editingAddress = formData.has("deliveryAddress");
  let nextCharterFare: number | null | undefined;
  if (editingCharterFare) {
    const raw = text(formData, "charterFare");
    if (!raw) nextCharterFare = null;
    else {
      const amount = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(amount) || amount < 0) {
        go(formData, { date, error: "용차비를 확인하세요." });
      }
      nextCharterFare = Math.round(amount);
    }
  }
  const nextCharterCompany = editingCharterCompany
    ? optionalText(formData, "charterCompany")
    : undefined;
  const nextDeliveryAddress = editingAddress
    ? optionalText(formData, "deliveryAddress")
    : undefined;

  if (!locationName) {
    go(formData, { date, error: "지역(위치)은 필수입니다." });
  }
  if (quantity == null) {
    go(formData, { date, error: "수량을 입력하세요." });
  }

  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry) {
    go(formData, { date, error: "일정을 확인하세요." });
  }
  if (entry.status === "DONE") {
    go(formData, { date, error: "완료된 일정은 완료 취소 후 수정하세요." });
  }

  // 박스·PLT가 같이 있는 용차 등은 수정 단위만 바꾸고 다른 쪽 수량을 유지한다(소수면 올림).
  const boxCount =
    qtyUnit === "box" ? quantity : normalizeWholeCount(entry.boxCount);
  const palletCount =
    qtyUnit === "plt" ? quantity : normalizeWholeCount(entry.palletCount);
  const locationChanged = locationName.trim() !== entry.locationName;
  const qtyChanged =
    qtyUnit === "plt" ? !sameQty(entry.palletCount, palletCount) : !sameQty(entry.boxCount, boxCount);
  const customerChanged = (customerName ?? null) !== (entry.customerName ?? null);
  const productChanged = (productName ?? null) !== (entry.productName ?? null);
  const currentFare = resolveCharterFare(entry);
  const currentCompany = resolveCharterCompany(entry);
  const currentAddress = entry.deliveryAddress?.trim() || null;
  const fareChanged = editingCharterFare && nextCharterFare !== currentFare;
  const companyChanged =
    editingCharterCompany && (nextCharterCompany ?? null) !== (currentCompany ?? null);
  const addressChanged =
    editingAddress && (nextDeliveryAddress ?? null) !== currentAddress;
  const charterChanged = fareChanged || companyChanged;
  const metaChanged = charterChanged || addressChanged;
  const cleanedNotes = metaChanged ? stripStructuredScheduleNotes(entry.notes) : undefined;
  const charterPatch = {
    ...(fareChanged ? { charterFare: nextCharterFare ?? null } : {}),
    ...(companyChanged ? { charterCompany: nextCharterCompany ?? null } : {}),
    ...(addressChanged ? { deliveryAddress: nextDeliveryAddress ?? null } : {}),
    ...(metaChanged && cleanedNotes !== entry.notes ? { notes: cleanedNotes } : {}),
  };
  const boxLoadingPatch =
    (entry.boxCount == null) !== (boxCount == null)
      ? {
          boxLoadingMode: inferDefaultBoxLoadingMode({
            boxCount,
            palletCount,
            productName: productName ?? entry.productName,
            productCode: entry.productCode,
          }),
          boxLoadingTarget: null as string | null,
        }
      : {};

  if (
    !locationChanged &&
    !qtyChanged &&
    !customerChanged &&
    !productChanged &&
    !charterChanged &&
    !addressChanged
  ) {
    go(formData, { date, ok: "변경된 내용이 없습니다." });
  }

  if (!locationChanged && !qtyChanged && !productChanged) {
    // 지역 필드는 그대로 제출된 값만 유지 (자동 매핑은 클라이언트에서 이미 반영)
    await prisma.scheduleEntry.update({
      where: { id },
      data: { customerName, ...charterPatch, ...boxLoadingPatch },
    });
    await prisma.appLog.create({
      data: {
        userAction: "schedule_update",
        routeCode: date,
        selectedResult: addressChanged
          ? `주소 ${nextDeliveryAddress ?? "삭제"}`
          : charterChanged
            ? `용차 ${fareChanged ? `비 ${nextCharterFare ?? "삭제"}` : ""}${companyChanged ? ` 업체 ${nextCharterCompany ?? "삭제"}` : ""}`.trim()
            : customerName,
      },
    });
    revalidatePath("/");
    go(formData, {
      date,
      ok:
        addressChanged && !customerChanged && !charterChanged
          ? "납품 주소를 수정했습니다."
          : charterChanged && !customerChanged
            ? companyChanged && !fareChanged
              ? "용차업체를 수정했습니다."
              : "용차 정보를 수정했습니다."
            : "거래처를 수정했습니다.",
    });
  }

  const deliveryDate = entry.deliveryDate;
  const [vehicles, regions, settings, remainingByVehicleId] = await Promise.all([
    prisma.vehicleType.findMany({ where: { isActive: true } }),
    loadRegions(),
    getDispatchSettings(),
    remainingPalletsByVehicle(deliveryDate),
  ]);

  const result = recommendForQuantity({
    customProduct: findCustomProduct(await loadCustomProducts(), productName),
    locationName,
    customerName,
    boxCount,
    palletCount,
    productCode: productChanged ? null : entry.productCode,
    productName,
    vehicles,
    regions,
    kgPerPallet: settings.kgPerPallet,
    remainingByVehicleId,
  });

  const nextPallet = palletCount;
  const oldRec = parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
  const oldSel = parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null);
  const explicitReason = explicitScheduleVehicleReason(entry);
  const confirmed = entry.status === "CONFIRMED";
  const manual = Boolean(
    oldSel &&
      (confirmed ||
        explicitReason ||
        externalTransport(oldSel.vehicleTypeId) ||
        !oldRec ||
        oldSel.vehicleTypeId !== oldRec.vehicleTypeId),
  );
  const recommendationReason = [explicitReason, ...result.reasonLines].filter(Boolean).join("\n");

  let selectedJson = result.recommended ? JSON.stringify(result.recommended) : null;
  let logistics = result.recommended?.vehicleName ?? null;
  let keptManualLabel: string | null = null;

  if (manual && oldSel) {
    const vehicle = vehicles.find((v) => v.id === oldSel.vehicleTypeId);
    if (vehicle) {
      const vehicleCount = vehicleCountForPallets(nextPallet, vehicle.maxPallet);
      const selected: VehicleRecommendation = {
        vehicleTypeId: vehicle.id,
        vehicleName: vehicle.vehicleName,
        vehicleCount,
        maxPallet: vehicle.maxPallet,
        maxWeight: vehicle.maxWeight,
        loadingRate: loadingRateForPallets(nextPallet, vehicle.maxPallet, vehicleCount),
        primaryRegionType: vehicle.primaryRegionType,
        boxPreferred: vehicle.boxPreferred,
      };
      selectedJson = JSON.stringify(selected);
      logistics = vehicle.vehicleName;
      keptManualLabel = `${vehicle.vehicleName}${vehicleCount > 1 ? ` ×${vehicleCount}` : ""}`;
    } else {
      // 용차·택배 등 외부 운송 또는 마스터에서 빠진 차량은 JSON·물류 문구를 유지
      selectedJson = entry.selectedVehicleJson;
      logistics = entry.logistics;
      keptManualLabel = oldSel.vehicleName;
    }
  } else if (confirmed) {
    // 확정인데 배정 JSON이 비어 있으면 추천으로 덮지 않는다.
    selectedJson = entry.selectedVehicleJson;
    logistics = entry.logistics;
  }

  if (entry.consolidateGroupId) {
    const members = await prisma.scheduleEntry.findMany({
      where: { consolidateGroupId: entry.consolidateGroupId, deliveryDate: entry.deliveryDate, status: { in: ["PLANNED", "CONFIRMED"] } },
    });
    const total = members.reduce((sum, member) => sum + (member.id === id ? capacityUnits(nextPallet, boxCount) : capacityUnits(member.palletCount, member.boxCount)), 0);
    const groupVehicle = oldSel ? vehicles.find((vehicle) => vehicle.id === oldSel.vehicleTypeId) : undefined;
    const groupCount = groupVehicle ? vehicleCountForPallets(total, groupVehicle.maxPallet) : 1;
    const shared = oldSel && groupVehicle ? {
      ...oldSel, vehicleCount: groupCount,
      loadingRate: loadingRateForPallets(total, groupVehicle.maxPallet, groupCount),
    } : oldSel;
    // 확정 묶음에서 배정이 비면 null로 전 멤버를 지우지 않는다.
    const groupVehiclePatch = shared
      ? { selectedVehicleJson: JSON.stringify(shared), logistics: shared.vehicleName ?? null }
      : confirmed
        ? {}
        : { selectedVehicleJson: null as string | null, logistics: null as string | null };
    await prisma.$transaction([
      prisma.scheduleEntry.update({ where: { id }, data: {
        locationName: locationName.trim(), regionType: result.regionType, customerName, productName,
        ...(productChanged ? { productCode: null } : {}), boxCount, palletCount: nextPallet,
        recommendedVehicleJson: result.recommended ? JSON.stringify(result.recommended) : null,
        recommendationReason, warningsJson: JSON.stringify(result.warnings),
        ...charterPatch,
        ...boxLoadingPatch,
      } }),
      ...(Object.keys(groupVehiclePatch).length
        ? [prisma.scheduleEntry.updateMany({ where: { id: { in: members.map((member) => member.id) } }, data: groupVehiclePatch })]
        : []),
    ]);
    await rebalanceDayFleet(entry.deliveryDate);
    revalidatePath("/");
    go(formData, { date, ok: "품목을 수정하고 묶음 적재량을 다시 계산했습니다." });
  }

  await prisma.scheduleEntry.update({
    where: { id },
    data: {
      locationName: locationName.trim(),
      regionType: result.regionType,
      customerName,
      productName,
      ...(productChanged ? { productCode: null } : {}),
      boxCount,
      palletCount: nextPallet,
      recommendedVehicleJson: result.recommended ? JSON.stringify(result.recommended) : null,
      selectedVehicleJson: selectedJson,
      recommendationReason,
      warningsJson: JSON.stringify(result.warnings),
      logistics,
      ...charterPatch,
      ...boxLoadingPatch,
    },
  });

  await prisma.appLog.create({
    data: {
      userAction: "schedule_update",
      routeCode: date,
      recommendation: result.recommended
        ? `${result.recommended.vehicleName}×${result.recommended.vehicleCount}`
        : "없음",
      selectedResult: keptManualLabel ? `수동유지 ${keptManualLabel}` : null,
    },
  });

  await rebalanceDayFleet(entry.deliveryDate);
  revalidatePath("/");
  if (keptManualLabel) {
    const recLabel = result.recommended
      ? `${result.recommended.vehicleName}${result.recommended.vehicleCount > 1 ? ` ×${result.recommended.vehicleCount}` : ""}`
      : "없음";
    go(formData, { date, ok: `수정 · 수동 차량 ${keptManualLabel} 유지 (추천 ${recLabel})` });
  }
  const vehicleLabel = result.recommended
    ? `${result.recommended.vehicleName}${result.recommended.vehicleCount > 1 ? ` ×${result.recommended.vehicleCount}` : ""}`
    : "추천 없음";
  go(formData, { date, ok: `수정 · 추천 ${vehicleLabel}` });
}

async function transitionSingleScheduleStatus(id: string, date: string | undefined, operation: "done" | "reopen") {
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry || (date && entry.deliveryDate !== date)) return null;
  return await transitionScheduleStatus(prisma.scheduleEntry, id, entry.deliveryDate, operation) ? entry : null;
}

export async function markScheduleDone(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const entry = await transitionSingleScheduleStatus(id, date, "done");
  if (!entry) {
    revalidatePath("/");
    go(formData, { date, error: "이미 처리되었거나 납품 상태가 변경되었습니다. 화면을 다시 확인하세요." });
  }
  await rebalanceDayFleet(entry.deliveryDate);
  revalidatePath("/");
  go(formData, { date, ok: "완료 처리했습니다." });
}

/** 묶음 카드의 현재 상태에 속한 일정만 함께 처리한다. */
export async function changeScheduleGroupStatus(formData: FormData) {
  const id = text(formData, "id");
  const date = text(formData, "date");
  const operation = text(formData, "operation");
  const transitions: Record<string, { from: string; to: string }> = {
    confirm: { from: "PLANNED", to: "CONFIRMED" },
    done: { from: "CONFIRMED", to: "DONE" },
    reopen: { from: "DONE", to: "CONFIRMED" },
  };
  const transition = transitions[operation];
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry || !entry.consolidateGroupId || entry.deliveryDate !== date || !transition || entry.status !== transition.from) {
    go(formData, { date, error: "묶음의 현재 상태를 확인해 주세요." });
  }
  if (operation === "confirm") {
    const members = await prisma.scheduleEntry.findMany({
      where: { consolidateGroupId: entry.consolidateGroupId, deliveryDate: date, status: "PLANNED" },
      select: { selectedVehicleJson: true, recommendedVehicleJson: true },
    });
    if (!members.length || members.some((member) => !scheduleEntryHasAssignedVehicle(member))) {
      go(formData, {
        date,
        error: "차량이 지정된 신청 일정만 확정할 수 있습니다. 호차·운송을 선택한 뒤 다시 시도하세요.",
      });
    }
  }
  const count = operation === "confirm"
    ? await confirmDispatchBatch(date, { consolidateGroupId: entry.consolidateGroupId })
    : (await prisma.scheduleEntry.updateMany({
      where: { consolidateGroupId: entry.consolidateGroupId, deliveryDate: date, status: transition.from },
      data: { status: transition.to },
    })).count;
  if (!count) {
    revalidatePath("/");
    go(formData, {
      date,
      error:
        operation === "confirm"
          ? "차량이 지정된 신청 일정만 확정할 수 있습니다. 호차·운송을 선택한 뒤 다시 시도하세요."
          : "이미 처리되었거나 묶음의 상태가 변경되었습니다. 화면을 다시 확인하세요.",
    });
  }
  if (operation !== "confirm") await rebalanceDayFleet(date);
  revalidatePath("/");
  go(formData, { date, ok: `${count}건을 ${operation === "confirm" ? "배차 확정" : operation === "done" ? "완료 처리" : "완료 취소"}했습니다.` });
}

export async function deleteScheduleGroup(formData: FormData) {
  const id = text(formData, "id");
  const date = text(formData, "date");
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry || !entry.consolidateGroupId || entry.deliveryDate !== date) go(formData, { date, error: "삭제할 묶음을 확인해 주세요." });
  const count = await deleteActiveScheduleEntriesAndSettings(prisma, {
    consolidateGroupId: entry.consolidateGroupId, deliveryDate: date, status: entry.status,
  });
  return finishScheduleDeletion(formData, date, count);
}

export async function confirmSchedule(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry) {
    go(formData, { date, error: "일정을 확인하세요." });
  }
  if (entry.status === "DONE") {
    go(formData, { date, error: "이미 완료된 일정입니다." });
  }

  const count = await confirmDispatchBatch(entry.deliveryDate, { id });
  if (!count) {
    go(formData, {
      date,
      error: "차량이 지정된 신청 일정만 확정할 수 있습니다. 호차·운송을 선택한 뒤 다시 시도하세요.",
    });
  }
  await prisma.appLog.create({
    data: {
      userAction: "schedule_confirm",
      routeCode: date,
      selectedResult: entry.logistics,
    },
  });
  revalidatePath("/");
  go(formData, { date, ok: "배차를 확정했습니다." });
}

export async function confirmSchedules(formData: FormData) {
  const date = optionalText(formData, "date") ?? undefined;
  const ids = [...new Set(formData.getAll("ids").map((value) => String(value).trim()).filter(Boolean))];
  if (!date || !ids.length) go(formData, { date, error: "확정할 납품을 선택하세요." });
  const count = await confirmDispatchBatch(date, { id: { in: ids } });
  if (count) {
    await prisma.appLog.create({ data: { userAction: "schedule_confirm_bulk", routeCode: date, selectedResult: `${count}건` } });
  }
  revalidatePath("/");
  go(formData, {
    date,
    ok: count ? `${count}건을 배차 확정했습니다.` : undefined,
    error: count
      ? undefined
      : "차량이 지정된 신청 일정만 확정할 수 있습니다. 호차·운송을 선택한 뒤 다시 시도하세요.",
  });
}

export async function reopenSchedule(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const entry = await transitionSingleScheduleStatus(id, date, "reopen");
  if (!entry) {
    revalidatePath("/");
    go(formData, { date, error: "이미 처리되었거나 납품 상태가 변경되었습니다. 화면을 다시 확인하세요." });
  }
  await rebalanceDayFleet(entry.deliveryDate);
  revalidatePath("/");
  go(formData, { date, ok: "완료를 취소했습니다." });
}

export async function deleteSchedule(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const entry = await prisma.scheduleEntry.findUnique({ where: { id } });
  if (!entry || (date && entry.deliveryDate !== date)) {
    go(formData, { date, error: "삭제할 일정을 찾지 못했습니다." });
  }
  const count = await deleteActiveScheduleEntriesAndSettings(prisma, { id, deliveryDate: entry.deliveryDate });
  return finishScheduleDeletion(formData, entry.deliveryDate, count);
}

async function finishScheduleDeletion(formData: FormData, date: string, count: number): Promise<never> {
  let rebalanceFailed = false;
  if (count) {
    try {
      await rebalanceDayFleet(date);
    } catch (error) {
      rebalanceFailed = true;
      console.error("납품 일정 삭제 후 자동 재배정 실패", date, error);
    }
  }
  revalidatePath("/");
  go(formData, {
    date,
    ok: count ? `${count}건을 삭제했습니다. 완료·취소 이력은 유지됩니다.${rebalanceFailed ? " 자동 재배정에 실패해 남은 일정의 차량을 확인해 주세요." : ""}` : undefined,
    error: count ? undefined : "삭제할 신청·확정 일정이 없습니다. 현재 상태를 확인해 주세요.",
  });
}

/** 선택 삭제 또는 해당 납품일 전체 삭제 */
export async function deleteSchedules(formData: FormData) {
  const date = optionalText(formData, "date") ?? undefined;
  const scope = text(formData, "scope") === "day" ? "day" : "selected";
  if (!date) go(formData, { error: "삭제할 납품일을 확인하세요." });
  const ids = [...new Set(formData
    .getAll("ids")
    .map((value) => String(value).trim())
    .filter(Boolean))];
  if (scope === "selected" && !ids.length) {
    go(formData, { date, error: "삭제할 항목을 선택하세요." });
  }
  const count = await deleteActiveScheduleEntriesAndSettings(prisma, {
    deliveryDate: date, ...(scope === "selected" ? { id: { in: ids } } : {}),
  });
  return finishScheduleDeletion(formData, date, count);
}

/** 선택한 납품을 한 대·한 운행으로 묶기 */
export async function consolidateSchedules(formData: FormData) {
  const date = optionalText(formData, "date") ?? undefined;
  const ids = formData
    .getAll("ids")
    .map((value) => String(value).trim())
    .filter(Boolean);
  if (!date) {
    go(formData, { error: "납품일이 필요합니다." });
  }
  const result = await consolidateEntries({ ids, date });
  if ("error" in result) {
    go(formData, { date, error: result.error });
  }
  await rebalanceDayFleet(date);
  revalidatePath("/");
  go(formData, { date, ok: result.ok });
}

/** 합차 그룹 해제 */
export async function splitConsolidateSchedules(formData: FormData) {
  const date = optionalText(formData, "date") ?? undefined;
  const groupId = text(formData, "groupId");
  if (!date) {
    go(formData, { error: "납품일이 필요합니다." });
  }
  const result = await splitConsolidateGroup({ groupId, date });
  if ("error" in result) {
    go(formData, { date, error: result.error });
  }
  await rebalanceDayFleet(date);
  revalidatePath("/");
  go(formData, { date, ok: result.ok });
}

/** 같은 차량 레인에서 방문 순서를 한 칸 위·아래로 옮긴다. 합차 묶음은 통째로 이동. */
export async function moveScheduleVisitOrder(formData: FormData) {
  const id = text(formData, "id");
  const date = optionalText(formData, "date") ?? undefined;
  const direction = text(formData, "direction") === "up" ? "up" : "down";
  if (!id || !date) go(formData, { date, error: "순서를 바꿀 일정을 확인하세요." });

  const rows = await prisma.scheduleEntry.findMany({
    where: { deliveryDate: date },
    select: {
      id: true,
      visitOrder: true,
      consolidateGroupId: true,
      selectedVehicleJson: true,
      status: true,
    },
  });
  const planned = planVisitOrderMove(
    rows.map((row) => ({
      id: row.id,
      visitOrder: row.visitOrder,
      consolidateGroupId: row.consolidateGroupId,
      vehicleTypeId: parseJson<VehicleRecommendation | null>(row.selectedVehicleJson, null)?.vehicleTypeId ?? null,
      status: row.status,
    })),
    { id, direction },
  );
  if (!planned.ok) go(formData, { date, error: planned.error });
  if (!planned.updates.length) go(formData, { date, ok: "순서가 이미 반영되어 있습니다." });

  await prisma.$transaction(
    planned.updates.map((item) =>
      prisma.scheduleEntry.update({
        where: { id: item.id },
        data: { visitOrder: item.visitOrder },
      }),
    ),
  );
  revalidatePath("/");
  go(formData, { date, ok: "방문 순서를 바꿨습니다." });
}

export type DeliveryOpsField = "logistics" | "staff" | "charterFare";

async function resolveLogisticsVehicle(
  logistics: string,
  palletCount: number | null | undefined,
): Promise<VehicleRecommendation | null> {
  const hint = logisticsVehicleHint(logistics);
  if (hint === "용차") return externalTransport("external:charter");
  if (hint === "택배") return externalTransport("external:courier");
  const vehicles = await prisma.vehicleType.findMany({ where: { isActive: true } });
  const byHint =
    hint === "1호차" || hint === "2호차" || hint === "스타리아"
      ? vehicles.find((row) => row.vehicleName === hint)
      : null;
  const byName =
    byHint ||
    vehicles.find((row) => logistics.includes(row.vehicleName)) ||
    vehicles.find((row) => {
      const sim = simulationVehicleName(logistics);
      return sim != null && row.vehicleName === sim;
    });
  if (!byName) return null;
  const vehicleCount = vehicleCountForPallets(palletCount, byName.maxPallet);
  return {
    vehicleTypeId: byName.id,
    vehicleName: byName.vehicleName,
    vehicleCount,
    maxPallet: byName.maxPallet,
    maxWeight: byName.maxWeight,
    loadingRate: loadingRateForPallets(palletCount, byName.maxPallet, vehicleCount),
    primaryRegionType: byName.primaryRegionType,
    boxPreferred: byName.boxPreferred,
  };
}

/**
 * 납품예상 일정표의 물류·납품직원·용차비용 인라인 수정 (fetch 전용, redirect 없음).
 * 병합 셀이면 ids에 같은 그룹 행을 모두 넣는다.
 */
export async function updateDeliveryOpsFields(
  formData: FormData,
): Promise<ScheduleActionResult> {
  const date = optionalText(formData, "date");
  const field = text(formData, "field") as DeliveryOpsField;
  const value = String(formData.get("value") ?? "");
  const ids = String(formData.get("ids") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: "납품일을 확인하세요." };
  }
  if (!ids.length) return { ok: false, error: "수정할 행을 확인하세요." };
  if (field !== "logistics" && field !== "staff" && field !== "charterFare") {
    return { ok: false, error: "수정 항목을 확인하세요." };
  }

  const entries = await prisma.scheduleEntry.findMany({
    where: { id: { in: ids }, deliveryDate: date },
  });
  if (!entries.length) return { ok: false, error: "일정을 찾지 못했습니다." };
  const editable = entries.filter((row) => row.status !== "DONE" && row.status !== "CANCELLED");
  if (!editable.length) {
    return { ok: false, error: "완료·취소 건은 납품예상에서 수정할 수 없습니다." };
  }

  if (field === "staff") {
    const staff = value.replace(/\s+/g, " ").trim() || null;
    await prisma.scheduleEntry.updateMany({
      where: { id: { in: editable.map((row) => row.id) } },
      data: { staff },
    });
    await prisma.appLog.create({
      data: {
        userAction: "delivery_ops_staff",
        routeCode: date,
        selectedResult: `${editable.length}건 · ${staff ?? "(비움)"}`,
      },
    });
    revalidatePath("/");
    return { ok: true, message: staff ? "납품직원을 저장했습니다." : "납품직원을 비웠습니다." };
  }

  if (field === "charterFare") {
    const raw = value.replace(/,/g, "").trim();
    let fare: number | null = null;
    if (raw) {
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0) {
        return { ok: false, error: "용차비용은 0 이상 숫자로 입력하세요." };
      }
      fare = Math.round(amount);
    }
    await prisma.scheduleEntry.updateMany({
      where: { id: { in: editable.map((row) => row.id) } },
      data: { charterFare: fare },
    });
    for (const entry of editable) {
      const cleaned = stripStructuredScheduleNotes(entry.notes);
      if (cleaned !== entry.notes) {
        await prisma.scheduleEntry.update({
          where: { id: entry.id },
          data: { notes: cleaned },
        });
      }
    }
    await prisma.appLog.create({
      data: {
        userAction: "delivery_ops_charter_fare",
        routeCode: date,
        selectedResult: `${editable.length}건 · ${fare ?? "삭제"}`,
      },
    });
    revalidatePath("/");
    return { ok: true, message: fare != null ? "용차비용을 저장했습니다." : "용차비용을 비웠습니다." };
  }

  const logistics = value.replace(/\s+/g, " ").trim();
  let unmatched = 0;
  for (const entry of editable) {
    const selected = logistics
      ? await resolveLogisticsVehicle(logistics, entry.palletCount)
      : null;
    if (logistics && !selected) unmatched += 1;
    const reasonLines = (entry.recommendationReason ?? "").split("\n").filter(Boolean);
    const withoutExcel = reasonLines.filter((line) => !line.startsWith(EXCEL_LOGISTICS_REASON_PREFIX));
    const nextReason = selected
      ? [`${EXCEL_LOGISTICS_REASON_PREFIX}${logistics || selected.vehicleName}`, ...withoutExcel].join("\n")
      : withoutExcel.join("\n") || null;
    const confirmed = entry.status === "CONFIRMED";
    // 인식 실패·비움: 확정 건의 배정 차량은 유지. 신청 건만 표·카드 맞춤을 위해 차량을 비운다.
    const nextSelectedJson = selected
      ? JSON.stringify(selected)
      : confirmed
        ? entry.selectedVehicleJson
        : null;
    await prisma.scheduleEntry.update({
      where: { id: entry.id },
      data: {
        logistics: logistics || null,
        selectedVehicleJson: nextSelectedJson,
        recommendedVehicleJson: entry.recommendedVehicleJson,
        recommendationReason: nextReason,
      },
    });
  }
  await prisma.appLog.create({
    data: {
      userAction: "delivery_ops_logistics",
      routeCode: date,
      selectedResult: `${editable.length}건 · ${logistics || "(비움)"}${unmatched ? ` · 미인식 ${unmatched}` : ""}`,
    },
  });
  try {
    await rebalanceDayFleet(date);
  } catch (error) {
    console.error("납품예상 물류 수정 후 재배정 실패", date, error);
  }
  revalidatePath("/");
  if (!logistics) return { ok: true, message: "물류를 비웠습니다." };
  if (unmatched) {
    return {
      ok: true,
      message: `물류를 저장했습니다. 차량으로 인식되지 않은 문구 ${unmatched}건은 표·카드에 같은 문구로만 표시됩니다.`,
    };
  }
  return { ok: true, message: "물류를 저장했습니다. 보드 차량도 맞춰 두었습니다." };
}
