"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma, type VehicleType } from "@prisma/client";
import {
  loadingRateForPallets,
  vehicleCountForPallets,
  type VehicleRecommendation,
} from "@/lib/dispatch-group";
import { loadCustomProducts } from "@/lib/custom-product-server";
import { findCustomProduct } from "@/lib/custom-product";
import {
  EXCEL_DAY_PRESERVED_STATUSES,
  extractNoteAddress,
  missingLocationNames,
  missingProductNames,
  isIsoDate,
  notesWithExcelDayMeta,
  normalizeProductKey,
  parseExcelDayRegisterRows,
  recommendExcelDayRow,
  summarizeExcelDayRegisterRows,
  type ExcelDateRange,
  type ExcelDayRegisterRow,
  type ExcelDayRegisterSummary,
  type LogisticsVehicleHint,
} from "@/lib/excel-day-register";
import {
  parseDailySupplyPlan,
  parseSupplyPlanDateFromFilename,
  parseSupplyPlanFromDisplay,
  summarizeSupplyPlan,
  supplyPlanRowsToExcelDayRows,
} from "@/lib/daily-supply-plan";
import {
  extractSupplyPlanDisplay,
  hydrateSupplyPlanIsoDates,
  isPlausibleSupplyPlanDate,
  refreshSupplyPlanDates,
  type SupplyPlanDisplaySnapshot,
} from "@/lib/supply-plan-display";
import { writeSupplyPlanDisplay } from "@/lib/supply-plan-display-store";
import { loadWorkbook, type RegionLookup } from "@/lib/delivery-excel";
import { excelUploadError } from "@/lib/excel-upload";
import { EXCEL_LOGISTICS_REASON_PREFIX } from "@/lib/schedule-vehicle-source";
import { excludePreservedImportRows, scheduleImportMatchSelect } from "@/lib/schedule-import-rows";
import { optionalText, text } from "@/lib/form";
import { listErpProductNames } from "@/lib/product-loading";
import { prisma } from "@/lib/prisma";
import { rebalanceDayFleet } from "@/lib/rebalance-day-fleet";
import {
  boxLoadingKey,
  boxLoadingTargetKey,
  inferDefaultBoxLoadingMode,
} from "@/lib/schedule-box-loading";
import { getDispatchSettings } from "@/lib/settings";
import { externalTransport } from "@/lib/external-transport";
import { confirmedSimulationAddress } from "@/lib/simulation-address";

function go(params: Record<string, string | undefined>): never {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) q.set(key, value);
  }
  const qs = q.toString();
  revalidatePath("/");
  revalidatePath("/products");
  redirect(qs ? `/?${qs}` : "/");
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

function vehicleFromHint(
  hint: LogisticsVehicleHint,
  logistics: string,
  vehicles: VehicleType[],
  palletCount: number | null,
): VehicleRecommendation | null {
  if (hint === "용차") return externalTransport("external:charter");
  if (hint === "택배") return externalTransport("external:courier");
  const wanted =
    hint ??
    (() => {
      const raw = logistics.replace(/\s+/g, " ").trim();
      return raw || null;
    })();
  if (!wanted) return null;
  const vehicle =
    vehicles.find((row) => row.vehicleName === wanted) ||
    vehicles.find((row) => row.vehicleName.replace(/\s+/g, "") === wanted.replace(/\s+/g, "")) ||
    vehicles.find((row) => logistics.includes(row.vehicleName)) ||
    vehicles.find((row) => row.vehicleName.includes(wanted.replace(/차$/, "")));
  if (!vehicle) return null;
  const vehicleCount = vehicleCountForPallets(palletCount, vehicle.maxPallet);
  return {
    vehicleTypeId: vehicle.id,
    vehicleName: vehicle.vehicleName,
    vehicleCount,
    maxPallet: vehicle.maxPallet,
    maxWeight: vehicle.maxWeight,
    loadingRate: loadingRateForPallets(palletCount, vehicle.maxPallet, vehicleCount),
    primaryRegionType: vehicle.primaryRegionType,
    boxPreferred: vehicle.boxPreferred,
  };
}

async function ensureMissingProducts(
  rows: ExcelDayRegisterRow[],
  knownNames: string[],
) {
  const missing = missingProductNames(rows, knownNames);
  for (const productName of missing) {
    const sample = rows.find((row) => normalizeProductKey(row.productName) === normalizeProductKey(productName));
    const key = normalizeProductKey(productName);
    const productCode = `USER-${createHash("sha256").update(key).digest("hex")}`;
    const defaultUnit = "box";
    const specialLoadingCondition = JSON.stringify({
      customerName: sample?.customerName || null,
      locationName: sample?.locationName || null,
      defaultUnit,
      boxWeightKg: null,
      palletWeightKg: null,
      boxesPerPallet: null,
    });
    const restored = await prisma.product.updateMany({
      where: { productCode, isActive: false },
      data: { productName, specialLoadingCondition, isActive: true },
    });
    if (!restored.count) {
      await prisma.product.upsert({
        where: { productCode },
        create: { productCode, productName, specialLoadingCondition },
        update: { productName, specialLoadingCondition, isActive: true },
      });
    }
  }
  return missing.length;
}

async function ensureMissingRegions(rows: ExcelDayRegisterRow[], knownLocations: string[]) {
  const missing = missingLocationNames(rows, knownLocations);
  for (const locationName of missing) {
    await prisma.regionMaster.upsert({
      where: { locationName },
      create: { locationName, regionType: "UNKNOWN", isConfirmed: false },
      update: {},
    });
  }
  return missing.length;
}

async function upsertCustomerAddress(customerName: string, address: string) {
  const existing = await prisma.customer.findFirst({
    where: { customerName, isActive: true },
    select: { id: true, address: true },
  });
  if (!existing) return;
  if (existing.address?.trim()) return;
  await prisma.customer.updateMany({ where: { id: existing.id, address: existing.address }, data: { address } });
}

type CustomerAddress = { customerName: string | null; address: string | null };

async function finishExcelDay(
  deliveryDate: string,
  loadAddresses: (() => CustomerAddress[] | Promise<CustomerAddress[]>) | null,
  rebalance: boolean,
) {
  let addressesFailed = false;
  if (loadAddresses) {
    try {
      for (const { customerName, address } of await loadAddresses()) {
        if (!customerName || !address) continue;
        try {
          await upsertCustomerAddress(customerName, address);
        } catch (error) {
          addressesFailed = true;
          console.error("엑셀 등록 후 거래처 주소 보강 실패", deliveryDate, error);
        }
      }
    } catch (error) {
      addressesFailed = true;
      console.error("엑셀 등록 후 주소 대상 조회 실패", deliveryDate, error);
    }
  }

  let fleetFailed = false;
  if (rebalance) {
    try {
      await rebalanceDayFleet(deliveryDate);
    } catch (error) {
      fleetFailed = true;
      console.error("엑셀 등록 후 차량 재배정 실패", deliveryDate, error);
    }
  }

  const excelRetry = addressesFailed ? fleetFailed ? "both" : "addresses" : fleetFailed ? "fleet" : undefined;
  const failedSteps = [addressesFailed ? "거래처 주소 보강" : null, fleetFailed ? "차량 재배정" : null].filter(Boolean);
  return {
    excelRetry,
    notice: excelRetry ? `일정은 저장됐습니다. ${failedSteps.join("·")}에 실패했습니다. 실패한 작업만 다시 실행할 수 있습니다.` : undefined,
  };
}

export async function retryExcelDayFollowUp(formData: FormData) {
  const date = text(formData, "date");
  const retry = text(formData, "retry");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (retry !== "addresses" && retry !== "fleet" && retry !== "both")) {
    go({ error: "다시 실행할 납품일과 작업을 확인하세요." });
  }
  const loadAddresses = retry === "fleet" ? null : async () => {
    const entries = await prisma.scheduleEntry.findMany({
      where: { deliveryDate: date, source: "EXCEL", status: { not: "CANCELLED" }, notes: { not: null } },
      select: { customerName: true, notes: true },
      orderBy: [{ visitOrder: "asc" }, { id: "asc" }],
    });
    return entries.map(({ customerName, notes }) => ({ customerName, address: extractNoteAddress(notes) }));
  };
  const response = await finishExcelDay(date, loadAddresses, retry !== "addresses");
  go({ date, ok: response.excelRetry ? undefined : "엑셀 등록 후처리를 완료했습니다.", ...response });
}

function readDateRange(formData: FormData): ExcelDateRange {
  const limitRange = formData.get("limitRange") === "on" || formData.get("limitRange") === "true";
  if (!limitRange) return {};
  const start = optionalText(formData, "dateStart");
  const end = optionalText(formData, "dateEnd");
  if (start && !isIsoDate(start)) throw new Error("시작일 형식을 확인하세요. (YYYY-MM-DD)");
  if (end && !isIsoDate(end)) throw new Error("종료일 형식을 확인하세요. (YYYY-MM-DD)");
  if (start && end && start > end) throw new Error("기간 시작일이 종료일보다 늦습니다.");
  if (!start && !end) throw new Error("기간을 쓰려면 시작일 또는 종료일을 입력하세요.");
  return { start, end };
}

/** 같은 날·거래처에 이미 있던 납품직원을 이어 받는다. */
function staffCarryMap(
  rows: { customerName: string | null; staff: string | null }[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) {
    const customer = row.customerName?.trim();
    const staff = row.staff?.trim();
    if (!customer || !staff || map.has(customer)) continue;
    map.set(customer, staff);
  }
  return map;
}

function resolveStaff(
  row: ExcelDayRegisterRow,
  previousByCustomer: Map<string, string>,
): string | null {
  const fromExcel = row.staff?.trim();
  if (fromExcel) return fromExcel;
  const customer = row.customerName?.trim();
  if (!customer) return null;
  return previousByCustomer.get(customer) ?? null;
}

async function readExcelDayRows(file: File, range: ExcelDateRange) {
  const fileError = excelUploadError(file);
  if (fileError) throw new Error(fileError);
  return parseExcelDayRegisterRows(await loadWorkbook(await file.arrayBuffer()), range);
}

async function finalizeExcelDayRegistration(
  rows: ExcelDayRegisterRow[],
  label: string,
  options?: { preferredDate?: string },
): Promise<never> {
  const dates = [...new Set(rows.map((row) => row.deliveryDate))].sort();
  const focusDate =
    options?.preferredDate && dates.includes(options.preferredDate)
      ? options.preferredDate
      : dates[0];
  const [vehicles, regionRows, settings, customProducts, existingProducts, existingStaffRows] =
    await Promise.all([
      prisma.vehicleType.findMany({ where: { isActive: true } }),
      prisma.regionMaster.findMany({ select: { locationName: true } }),
      getDispatchSettings(),
      loadCustomProducts(),
      prisma.product.findMany({
        where: { isActive: true },
        select: { productName: true },
      }),
      prisma.scheduleEntry.findMany({
        where: { deliveryDate: { in: dates }, staff: { not: null } },
        select: { deliveryDate: true, customerName: true, staff: true },
      }),
    ]);

  const knownProductNames = [
    ...listErpProductNames(),
    ...existingProducts.map((row) => row.productName),
    ...customProducts.map((row) => row.productName),
  ];
  const knownLocations = regionRows.map((row) => row.locationName);

  const addedProducts = await ensureMissingProducts(rows, knownProductNames);
  const addedRegions = await ensureMissingRegions(rows, knownLocations);
  const regions = await loadRegions();
  const refreshedCustoms = await loadCustomProducts();
  const previousStaffByDate = new Map<string, Map<string, string>>();
  for (const row of existingStaffRows) {
    const bucket = previousStaffByDate.get(row.deliveryDate) ?? new Map();
    if (!previousStaffByDate.has(row.deliveryDate)) previousStaffByDate.set(row.deliveryDate, bucket);
    const customer = row.customerName?.trim();
    const staff = row.staff?.trim();
    if (customer && staff && !bucket.has(customer)) bucket.set(customer, staff);
  }

  const visitOrderByDate = new Map<string, number>();
  const entryData = rows.map((row) => {
    const deliveryDate = row.deliveryDate;
    const visitOrder = visitOrderByDate.get(deliveryDate) ?? 0;
    visitOrderByDate.set(deliveryDate, visitOrder + 1);
    const locationName = row.locationName || "미확인";
    const customProduct = findCustomProduct(refreshedCustoms, row.productName);
    const { quantity, boxCount, palletCount, result } = recommendExcelDayRow(row, {
      customProduct,
      vehicles,
      regions,
      kgPerPallet: settings.kgPerPallet,
    });
    const fromLogistics = vehicleFromHint(row.vehicleHint, row.logistics, vehicles, palletCount);
    const selected = fromLogistics ?? result.recommended;
    const logisticsFallback = Boolean(row.logistics && !fromLogistics);
    const warnings = [...result.warnings];
    if (logisticsFallback) {
      warnings.push(
        row.vehicleHint
          ? `물류 「${row.logistics}」 차량을 찾지 못해 추천으로 대체`
          : `물류 「${row.logistics}」를 인식하지 못해 추천으로 대체`,
      );
    }
    if (!selected) warnings.push("차량을 배정하지 못함 · 홈에서 직접 선택하세요");

    const address =
      row.address ||
      confirmedSimulationAddress(row.customerName, row.locationName) ||
      null;
    const id = randomUUID();
    return {
      address,
      logisticsFallback,
      schedule: {
        id,
        deliveryDate,
        locationName,
        regionType: result.regionType,
        customerName: row.customerName || null,
        productCode: row.productCode || null,
        productName: row.productName || null,
        quantity,
        boxCount,
        palletCount,
        recommendedVehicleJson: result.recommended ? JSON.stringify(result.recommended) : null,
        selectedVehicleJson: selected ? JSON.stringify(selected) : null,
        recommendationReason: [
          fromLogistics ? `${EXCEL_LOGISTICS_REASON_PREFIX}${row.logistics || fromLogistics.vehicleName}` : null,
          ...result.reasonLines,
        ]
          .filter(Boolean)
          .join("\n"),
        warningsJson: JSON.stringify(warnings),
        logistics: selected?.vehicleName || row.logistics || null,
        staff: resolveStaff(row, previousStaffByDate.get(deliveryDate) ?? new Map()),
        notes: notesWithExcelDayMeta({
          address,
          charterFare:
            row.vehicleHint === "용차" || /용차/.test(row.logistics) ? row.charterFare : null,
        }),
        status: "PLANNED" as const,
        source: "EXCEL" as const,
        visitOrder,
      },
    };
  });

  // Neon 등에서 긴 interactive transaction이 끊기지 않도록 날짜별 짧게 처리한다.
  const replaceOneDay = (deliveryDate: string) =>
    prisma.$transaction(
      async (tx) => {
        const dayEntries = entryData.filter((item) => item.schedule.deliveryDate === deliveryDate);
        const existing = await tx.scheduleEntry.findMany({
          where: { deliveryDate },
          select: { id: true, status: true, ...scheduleImportMatchSelect },
        });
        const preserved = existing.filter((row) =>
          EXCEL_DAY_PRESERVED_STATUSES.some((status) => status === row.status),
        );
        const preservedIds = new Set(preserved.map((row) => row.id));
        const toCreate = excludePreservedImportRows(dayEntries, preserved, ({ schedule }) => schedule);
        const deleted = await tx.scheduleEntry.deleteMany({
          where: { deliveryDate, status: { notIn: [...EXCEL_DAY_PRESERVED_STATUSES] } },
        });
        const settingKeys = existing
          .filter(({ id }) => !preservedIds.has(id))
          .flatMap(({ id }) => [boxLoadingKey(id), boxLoadingTargetKey(id)]);
        if (settingKeys.length) await tx.appSetting.deleteMany({ where: { key: { in: settingKeys } } });
        if (toCreate.length) await tx.scheduleEntry.createMany({ data: toCreate.map(({ schedule }) => schedule) });
        const boxSettings = toCreate.flatMap(({ schedule }) => {
          const mode = inferDefaultBoxLoadingMode({
            boxCount: schedule.boxCount,
            palletCount: schedule.palletCount,
            productCode: schedule.productCode,
            productName: schedule.productName,
          });
          return mode ? [{ key: boxLoadingKey(schedule.id), value: mode }] : [];
        });
        if (boxSettings.length) await tx.appSetting.createMany({ data: boxSettings });
        return { removedCount: deleted.count, createdRows: toCreate };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );

  let replacement: { removedCount: number; createdRows: typeof entryData };
  const completedDates: string[] = [];
  try {
    let removedCount = 0;
    const createdRows: typeof entryData = [];
    for (const deliveryDate of dates) {
      const day = await replaceOneDay(deliveryDate);
      removedCount += day.removedCount;
      createdRows.push(...day.createdRows);
      completedDates.push(deliveryDate);
    }
    await prisma.appLog.create({
      data: {
        userAction: "schedule_register_excel_day",
        routeCode: dates.join(","),
        recommendation: `${createdRows.length}건 · ${label} · ${dates.length}일`,
        selectedResult: `삭제 ${removedCount} · 품명+${addedProducts} · 지역+${addedRegions}`,
      },
    });
    replacement = { removedCount, createdRows };
  } catch (error) {
    const partial =
      completedDates.length > 0
        ? ` · 이미 반영 ${completedDates.length}/${dates.length}일(${completedDates[0]}${
            completedDates.length > 1 ? `~${completedDates[completedDates.length - 1]}` : ""
          }). 같은 저장을 다시 누르면 남은 날짜부터 덮어씁니다`
        : "";
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      go({
        date: completedDates[completedDates.length - 1] ?? focusDate,
        error: `다른 작업과 동시에 일정이 변경되었습니다. 현재 일정을 확인한 뒤 다시 등록해 주세요.${partial}`,
      });
    }
    const message = error instanceof Error ? error.message : "";
    if (/Transaction not found|Transaction API error|P2028/i.test(message)) {
      go({
        date: completedDates[completedDates.length - 1] ?? focusDate,
        error: `등록 처리 중 DB 연결이 끊겼습니다. 다시 납품예상에 반영하면 됩니다.${partial}`,
      });
    }
    go({
      date: completedDates[completedDates.length - 1] ?? focusDate,
      error: message
        ? `일정 등록 중 오류: ${message.slice(0, 120)}${partial}`
        : `일정 등록 중 알 수 없는 오류가 발생했습니다.${partial}`,
    });
  }

  const { removedCount, createdRows } = replacement;
  const matchedPreservedCount = entryData.length - createdRows.length;
  // 보드 날짜에 생성 건이 없으면 실제 데이터가 있는 첫 날짜로 이동
  const createdDates = [...new Set(createdRows.map((item) => item.schedule.deliveryDate))].sort();
  const redirectDate = createdRows.some((item) => item.schedule.deliveryDate === focusDate)
    ? focusDate
    : createdDates[0] ?? focusDate;

  // 날짜마다 주소·차량 재배정을 돌리면(특히 공급계획 전체) 수 분 걸려 UI가 멈춘다.
  // 주소는 거래처 단위 1회, 차량 재배정은 이동할 일자만.
  const uniqueAddresses = new Map<string, string>();
  for (const item of createdRows) {
    const name = item.schedule.customerName?.trim();
    if (!name || !item.address?.trim()) continue;
    if (!uniqueAddresses.has(name)) uniqueAddresses.set(name, item.address.trim());
  }
  const followUp = await finishExcelDay(
    redirectDate,
    uniqueAddresses.size
      ? async () =>
          [...uniqueAddresses.entries()].map(([customerName, address]) => ({ customerName, address }))
      : null,
    true,
  );

  const warnCount = createdRows.filter(({ logisticsFallback }) => logisticsFallback).length;
  const dateLabel =
    dates.length === 1 ? dates[0] : `${dates[0]}~${dates[dates.length - 1]} (${dates.length}일)`;

  const parts = [
    `${dateLabel} ${label} ${createdRows.length}건 등록`,
    removedCount ? `기존 ${removedCount}건 덮어씀` : null,
    matchedPreservedCount ? `같은 완료·취소 ${matchedPreservedCount}건 유지` : null,
    addedProducts ? `신규 품명 ${addedProducts}` : null,
    addedRegions ? `신규 지역 ${addedRegions}` : null,
    warnCount ? `물류 미인식 ${warnCount}건(추천 대체)` : null,
    dates.length > 1 ? `차량 재배정은 ${redirectDate}만` : null,
  ].filter(Boolean);

  go({
    date: redirectDate,
    ok: parts.join(" · "),
    ...followUp,
  });
}

/** 엑셀 납품일을 물류 그대로 덮어쓴다. 기본은 파일 전체, 선택 시 기간만. DONE/CANCELLED 유지. */
export async function registerExcelDay(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    go({ error: "납품예상 일정표 엑셀 파일을 선택하세요." });
  }

  let range: ExcelDateRange;
  try {
    range = readDateRange(formData);
  } catch (error) {
    go({ error: error instanceof Error ? error.message : "기간을 확인하세요." });
  }

  let rows: ExcelDayRegisterRow[];
  try {
    rows = await readExcelDayRows(file, range);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 160) : "엑셀을 읽지 못했습니다.";
    go({ error: message });
  }

  if (!rows.length) {
    go({
      error: range.start || range.end
        ? "선택한 기간에 일정이 없습니다. 기간·월 시트를 확인하세요."
        : "엑셀에서 납품 일정을 찾지 못했습니다. 월 시트를 확인하세요.",
    });
  }

  return finalizeExcelDayRegistration(rows, "엑셀");
}

/** 일일 공급 계획 → 배차 신청 등록. 기본은 파일 전체 공급일, 선택 시 기간만. */
export async function registerSupplyPlan(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    go({ error: "일일 공급 계획 엑셀 파일을 선택하세요." });
  }

  let range: ExcelDateRange;
  try {
    range = readDateRange(formData);
  } catch (error) {
    go({ error: error instanceof Error ? error.message : "기간을 확인하세요." });
  }

  let rows: ExcelDayRegisterRow[];
  try {
    const fileError = excelUploadError(file);
    if (fileError) throw new Error(fileError);
    const workbook = await loadWorkbook(await file.arrayBuffer());
    const parsed = parseDailySupplyPlan(workbook, range);
    rows = supplyPlanRowsToExcelDayRows(parsed);
    // 원본 시트 화면 저장 — 배차 신청에서 엑셀 그대로 보여 주기
    await writeSupplyPlanDisplay(extractSupplyPlanDisplay(workbook, file.name));
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 160) : "공급 계획을 읽지 못했습니다.";
    go({ error: message });
  }

  if (!rows.length) {
    go({
      error: range.start || range.end
        ? "선택한 기간에 공급 수량이 없습니다."
        : "공급 수량이 없습니다. 파일의 「공급」 행을 확인하세요.",
    });
  }

  return finalizeExcelDayRegistration(rows, "공급계획");
}

/** 화면에서 수정한 일일 공급 계획을 저장하고 납품예상 일정으로 반영한다. */
export async function applyEditedSupplyPlan(formData: FormData) {
  const raw = formData.get("snapshot");
  if (typeof raw !== "string" || !raw.trim()) {
    go({ error: "공급 계획 내용이 없습니다." });
  }

  let snapshot: SupplyPlanDisplaySnapshot;
  try {
    snapshot = JSON.parse(raw) as SupplyPlanDisplaySnapshot;
    if (!snapshot || !Array.isArray(snapshot.sheets)) throw new Error("invalid");
  } catch {
    go({ error: "공급 계획 데이터를 읽지 못했습니다." });
  }

  const preferredDate = optionalText(formData, "date");
  snapshot = refreshSupplyPlanDates(
    hydrateSupplyPlanIsoDates({
      ...snapshot,
      savedAt: new Date().toISOString(),
      fileName: snapshot.fileName || "일일 공급 계획(수정)",
    }),
  );

  let rows: ExcelDayRegisterRow[];
  try {
    const parsed = parseSupplyPlanFromDisplay(snapshot, {});
    rows = supplyPlanRowsToExcelDayRows(parsed).filter((row) =>
      isPlausibleSupplyPlanDate(row.deliveryDate),
    );
  } catch (error) {
    go({
      date: preferredDate ?? undefined,
      error: error instanceof Error ? error.message.slice(0, 160) : "공급 계획을 반영하지 못했습니다.",
    });
  }

  if (!rows.length) {
    go({
      date: preferredDate ?? undefined,
      error:
        "유효한 공급 수량이 없습니다. 일일 공급 계획을 다시 업로드한 뒤 납품예상에 반영해 주세요.",
    });
  }

  // 파싱 성공 후에만 화면 스냅샷 저장 — 실패 시 오염본으로 덮어쓰지 않음
  await writeSupplyPlanDisplay(snapshot);

  return finalizeExcelDayRegistration(rows, "공급계획", {
    preferredDate: preferredDate ?? undefined,
  });
}

export type ApplySupplyPlanDayResult =
  | {
      ok: true;
      done: false;
      index: number;
      total: number;
      date: string;
      created: number;
      removed: number;
    }
  | {
      ok: true;
      done: true;
      index: number;
      total: number;
      date: string;
      created: number;
      removed: number;
      focusDate: string;
      message: string;
      excelRetry?: string;
      notice?: string;
    }
  | {
      ok: false;
      error: string;
      date?: string;
      index?: number;
      total?: number;
      completedBefore: number;
    };

/**
 * 공급 계획 → 납품예상을 날짜 단위로 반영한다. 클라이언트에서 진행률을 표시할 때 사용.
 * 첫 호출에 persistSnapshot=1, 마지막 호출에 runFollowUp=1.
 */
export async function applyEditedSupplyPlanDay(formData: FormData): Promise<ApplySupplyPlanDayResult> {
  const raw = formData.get("snapshot");
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "공급 계획 내용이 없습니다.", completedBefore: 0 };
  }

  const deliveryDate = optionalText(formData, "deliveryDate");
  if (!deliveryDate || !isIsoDate(deliveryDate)) {
    return { ok: false, error: "반영할 납품일을 확인하세요.", completedBefore: 0 };
  }

  const index = Number(formData.get("index"));
  const total = Number(formData.get("total"));
  if (!Number.isInteger(index) || index < 0 || !Number.isInteger(total) || total < 1 || index >= total) {
    return { ok: false, error: "진행 위치(index/total)가 올바르지 않습니다.", completedBefore: 0 };
  }

  const preferredDate = optionalText(formData, "date");
  const persistSnapshot = formData.get("persistSnapshot") === "1";
  const runFollowUp = formData.get("runFollowUp") === "1";
  const forceClear = formData.get("forceClear") === "1";

  let snapshot: SupplyPlanDisplaySnapshot;
  try {
    snapshot = JSON.parse(raw) as SupplyPlanDisplaySnapshot;
    if (!snapshot || !Array.isArray(snapshot.sheets)) throw new Error("invalid");
  } catch {
    return { ok: false, error: "공급 계획 데이터를 읽지 못했습니다.", completedBefore: index };
  }

  snapshot = refreshSupplyPlanDates(
    hydrateSupplyPlanIsoDates({
      ...snapshot,
      savedAt: snapshot.savedAt || new Date().toISOString(),
      fileName: snapshot.fileName || "일일 공급 계획(수정)",
    }),
  );

  let dayRows: ExcelDayRegisterRow[];
  try {
    const parsed = parseSupplyPlanFromDisplay(snapshot, {});
    dayRows = supplyPlanRowsToExcelDayRows(parsed).filter(
      (row) => row.deliveryDate === deliveryDate && isPlausibleSupplyPlanDate(row.deliveryDate),
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message.slice(0, 160) : "공급 계획을 반영하지 못했습니다.",
      date: deliveryDate,
      index,
      total,
      completedBefore: index,
    };
  }

  if (persistSnapshot) await writeSupplyPlanDisplay(snapshot);

  // 공급 수량이 없는 날짜: 기본은 기존 일정 유지. forceClear면 신청(PLANNED)만 비운다.
  if (!dayRows.length) {
    let removed = 0;
    if (forceClear) {
      try {
        const removable = await prisma.scheduleEntry.findMany({
          where: { deliveryDate, status: { notIn: [...EXCEL_DAY_PRESERVED_STATUSES] } },
          select: { id: true },
        });
        removed = (
          await prisma.scheduleEntry.deleteMany({
            where: { id: { in: removable.map((row) => row.id) } },
          })
        ).count;
        const settingKeys = removable.flatMap(({ id }) => [
          boxLoadingKey(id),
          boxLoadingTargetKey(id),
        ]);
        if (settingKeys.length) {
          await prisma.appSetting.deleteMany({ where: { key: { in: settingKeys } } });
        }
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message.slice(0, 160)
              : "공급이 사라진 날짜의 일정을 비우지 못했습니다.",
          date: deliveryDate,
          index,
          total,
          completedBefore: index,
        };
      }
    }
    if (!runFollowUp) {
      return { ok: true, done: false, index, total, date: deliveryDate, created: 0, removed };
    }
    const focusDate = preferredDate && isIsoDate(preferredDate) ? preferredDate : deliveryDate;
    const followUp = await finishExcelDay(focusDate, null, true);
    return {
      ok: true,
      done: true,
      index,
      total,
      date: deliveryDate,
      created: 0,
      removed,
      focusDate,
      message: forceClear
        ? `${total}일 반영 완료 · ${deliveryDate} 공급 삭제분 정리 · 차량 재배정은 ${focusDate}`
        : `${total}일 공급계획 반영 완료 · ${deliveryDate}에 공급 수량 없음 · 차량 재배정은 ${focusDate}`,
      ...followUp,
    };
  }

  try {
    const [vehicles, regionRows, settings, customProducts, existingProducts, existingStaffRows] =
      await Promise.all([
        prisma.vehicleType.findMany({ where: { isActive: true } }),
        prisma.regionMaster.findMany({ select: { locationName: true } }),
        getDispatchSettings(),
        loadCustomProducts(),
        prisma.product.findMany({ where: { isActive: true }, select: { productName: true } }),
        prisma.scheduleEntry.findMany({
          where: { deliveryDate, staff: { not: null } },
          select: { customerName: true, staff: true },
        }),
      ]);
    const knownProductNames = [
      ...listErpProductNames(),
      ...existingProducts.map((row) => row.productName),
      ...customProducts.map((row) => row.productName),
    ];
    const knownLocations = regionRows.map((row) => row.locationName);
    await ensureMissingProducts(dayRows, knownProductNames);
    await ensureMissingRegions(dayRows, knownLocations);
    const regions = await loadRegions();
    const refreshedCustoms = await loadCustomProducts();
    const previousStaff = staffCarryMap(existingStaffRows);

    let visitOrder = 0;
    const entryData = dayRows.map((row) => {
      const locationName = row.locationName || "미확인";
      const customProduct = findCustomProduct(refreshedCustoms, row.productName);
      const { quantity, boxCount, palletCount, result } = recommendExcelDayRow(row, {
        customProduct,
        vehicles,
        regions,
        kgPerPallet: settings.kgPerPallet,
      });
      const fromLogistics = vehicleFromHint(row.vehicleHint, row.logistics, vehicles, palletCount);
      const selected = fromLogistics ?? result.recommended;
      const logisticsFallback = Boolean(row.logistics && !fromLogistics);
      const warnings = [...result.warnings];
      if (logisticsFallback) {
        warnings.push(
          row.vehicleHint
            ? `물류 「${row.logistics}」 차량을 찾지 못해 추천으로 대체`
            : `물류 「${row.logistics}」를 인식하지 못해 추천으로 대체`,
        );
      }
      if (!selected) warnings.push("차량을 배정하지 못함 · 홈에서 직접 선택하세요");
      const address =
        row.address || confirmedSimulationAddress(row.customerName, row.locationName) || null;
      const id = randomUUID();
      const order = visitOrder++;
      return {
        address,
        logisticsFallback,
        schedule: {
          id,
          deliveryDate,
          locationName,
          regionType: result.regionType,
          customerName: row.customerName || null,
          productCode: row.productCode || null,
          productName: row.productName || null,
          quantity,
          boxCount,
          palletCount,
          recommendedVehicleJson: result.recommended ? JSON.stringify(result.recommended) : null,
          selectedVehicleJson: selected ? JSON.stringify(selected) : null,
          recommendationReason: [
            fromLogistics ? `${EXCEL_LOGISTICS_REASON_PREFIX}${row.logistics || fromLogistics.vehicleName}` : null,
            ...result.reasonLines,
          ]
            .filter(Boolean)
            .join("\n"),
          warningsJson: JSON.stringify(warnings),
          logistics: selected?.vehicleName || row.logistics || null,
          staff: resolveStaff(row, previousStaff),
          notes: notesWithExcelDayMeta({
            address,
            charterFare:
              row.vehicleHint === "용차" || /용차/.test(row.logistics) ? row.charterFare : null,
          }),
          status: "PLANNED" as const,
          source: "EXCEL" as const,
          visitOrder: order,
        },
      };
    });

    const day = await prisma.$transaction(
      async (tx) => {
        const existing = await tx.scheduleEntry.findMany({
          where: { deliveryDate },
          select: { id: true, status: true, ...scheduleImportMatchSelect },
        });
        const preserved = existing.filter((row) =>
          EXCEL_DAY_PRESERVED_STATUSES.some((status) => status === row.status),
        );
        const preservedIds = new Set(preserved.map((row) => row.id));
        const toCreate = excludePreservedImportRows(entryData, preserved, ({ schedule }) => schedule);
        const deleted = await tx.scheduleEntry.deleteMany({
          where: { deliveryDate, status: { notIn: [...EXCEL_DAY_PRESERVED_STATUSES] } },
        });
        const settingKeys = existing
          .filter(({ id }) => !preservedIds.has(id))
          .flatMap(({ id }) => [boxLoadingKey(id), boxLoadingTargetKey(id)]);
        if (settingKeys.length) await tx.appSetting.deleteMany({ where: { key: { in: settingKeys } } });
        if (toCreate.length) await tx.scheduleEntry.createMany({ data: toCreate.map(({ schedule }) => schedule) });
        const boxSettings = toCreate.flatMap(({ schedule }) => {
          const mode = inferDefaultBoxLoadingMode({
            boxCount: schedule.boxCount,
            palletCount: schedule.palletCount,
            productCode: schedule.productCode,
            productName: schedule.productName,
          });
          return mode ? [{ key: boxLoadingKey(schedule.id), value: mode }] : [];
        });
        if (boxSettings.length) await tx.appSetting.createMany({ data: boxSettings });
        return { removedCount: deleted.count, createdRows: toCreate };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10_000,
        timeout: 20_000,
      },
    );

    if (!runFollowUp) {
      return {
        ok: true,
        done: false,
        index,
        total,
        date: deliveryDate,
        created: day.createdRows.length,
        removed: day.removedCount,
      };
    }

    const focusDate =
      preferredDate && isIsoDate(preferredDate) ? preferredDate : deliveryDate;
    const uniqueAddresses = new Map<string, string>();
    for (const item of day.createdRows) {
      const name = item.schedule.customerName?.trim();
      if (!name || !item.address?.trim()) continue;
      if (!uniqueAddresses.has(name)) uniqueAddresses.set(name, item.address.trim());
    }
    // 마지막 날 후처리: 보드로 돌아갈 날짜 기준 재배정 + 당일 주소만(전체 루프는 클라이언트)
    const followUp = await finishExcelDay(
      focusDate,
      uniqueAddresses.size
        ? async () =>
            [...uniqueAddresses.entries()].map(([customerName, address]) => ({ customerName, address }))
        : null,
      true,
    );

    await prisma.appLog.create({
      data: {
        userAction: "schedule_register_excel_day",
        routeCode: deliveryDate,
        recommendation: `${day.createdRows.length}건 · 공급계획 · day ${index + 1}/${total}`,
        selectedResult: `삭제 ${day.removedCount}`,
      },
    });

    const message = `${total}일 공급계획 반영 완료 · 마지막 ${deliveryDate} ${day.createdRows.length}건 · 차량 재배정은 ${focusDate}`;
    return {
      ok: true,
      done: true,
      index,
      total,
      date: deliveryDate,
      created: day.createdRows.length,
      removed: day.removedCount,
      focusDate,
      message,
      ...followUp,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return {
        ok: false,
        error: `다른 작업과 동시에 일정이 변경되었습니다. ${index}/${total}일(${deliveryDate})부터 다시 저장하세요.`,
        date: deliveryDate,
        index,
        total,
        completedBefore: index,
      };
    }
    if (/Transaction not found|Transaction API error|P2028/i.test(message)) {
      return {
        ok: false,
        error: `DB 연결이 끊겼습니다. ${index}/${total}일(${deliveryDate})부터 다시 납품예상에 반영하세요.`,
        date: deliveryDate,
        index,
        total,
        completedBefore: index,
      };
    }
    return {
      ok: false,
      error: message
        ? `일정 등록 중 오류: ${message.slice(0, 140)} (${index + 1}/${total} · ${deliveryDate})`
        : `일정 등록 중 오류 (${index + 1}/${total} · ${deliveryDate})`,
      date: deliveryDate,
      index,
      total,
      completedBefore: index,
    };
  }
}

export type ExcelDayPreviewResult =
  | {
      ok: true;
      summary: ExcelDayRegisterSummary;
      newProducts: string[];
      newLocations: string[];
      dateCount: number;
      dateLabel: string;
      supplyNote?: string;
    }
  | { error: string };

export type SupplyPlanPreviewResult =
  | {
      ok: true;
      summary: ExcelDayRegisterSummary;
      newProducts: string[];
      newLocations: string[];
      dateCount: number;
      dateLabel: string;
      supplyNote: string;
      suggestedDate: string | null;
    }
  | { error: string };

function summarizeDates(rows: ExcelDayRegisterRow[]) {
  const dates = [...new Set(rows.map((row) => row.deliveryDate))].sort();
  return {
    dateCount: dates.length,
    dateLabel:
      dates.length === 0
        ? "일자 없음"
        : dates.length === 1
          ? dates[0]
          : `${dates[0]} ~ ${dates[dates.length - 1]} (${dates.length}일)`,
  };
}

/** 다이얼로그 미리보기용. 서버에서만 엑셀을 연다. */
export async function previewExcelDay(formData: FormData): Promise<ExcelDayPreviewResult> {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { error: "엑셀 파일을 선택하세요." };
  }
  try {
    const range = readDateRange(formData);
    const rows = await readExcelDayRows(file, range);
    if (!rows.length) {
      return {
        error: range.start || range.end
          ? "선택한 기간에 일정이 없습니다."
          : "엑셀에서 납품 일정을 찾지 못했습니다.",
      };
    }
    const [regionRows, products, customs] = await Promise.all([
      prisma.regionMaster.findMany({ select: { locationName: true } }),
      prisma.product.findMany({ where: { isActive: true }, select: { productName: true } }),
      loadCustomProducts(),
    ]);
    const knownProducts = [
      ...listErpProductNames(),
      ...products.map((row) => row.productName),
      ...customs.map((row) => row.productName),
    ];
    const knownLocations = regionRows.map((row) => row.locationName);
    return {
      ok: true,
      summary: summarizeExcelDayRegisterRows(rows),
      newProducts: missingProductNames(rows, knownProducts),
      newLocations: missingLocationNames(rows, knownLocations),
      ...summarizeDates(rows),
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message.slice(0, 160) : "엑셀을 읽지 못했습니다.",
    };
  }
}

/** 일일 공급 계획 미리보기. */
export async function previewSupplyPlan(formData: FormData): Promise<SupplyPlanPreviewResult> {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { error: "공급 계획 엑셀 파일을 선택하세요." };
  }
  try {
    const fileError = excelUploadError(file);
    if (fileError) return { error: fileError };
    const range = readDateRange(formData);
    const suggestedDate = parseSupplyPlanDateFromFilename(file.name);
    const parsed = parseDailySupplyPlan(await loadWorkbook(await file.arrayBuffer()), range);
    const rows = supplyPlanRowsToExcelDayRows(parsed);
    if (!rows.length) {
      return {
        error: range.start || range.end
          ? "선택한 기간에 공급 수량이 없습니다."
          : "공급 수량이 없습니다.",
      };
    }
    const [regionRows, products, customs] = await Promise.all([
      prisma.regionMaster.findMany({ select: { locationName: true } }),
      prisma.product.findMany({ where: { isActive: true }, select: { productName: true } }),
      loadCustomProducts(),
    ]);
    const knownProducts = [
      ...listErpProductNames(),
      ...products.map((row) => row.productName),
      ...customs.map((row) => row.productName),
    ];
    const knownLocations = regionRows.map((row) => row.locationName);
    const supply = summarizeSupplyPlan(parsed);
    return {
      ok: true,
      summary: summarizeExcelDayRegisterRows(rows),
      newProducts: missingProductNames(rows, knownProducts),
      newLocations: missingLocationNames(rows, knownLocations),
      ...summarizeDates(rows),
      supplyNote: `공급 ${supply.count}건 · ${supply.dateCount}일 · 시트 ${supply.activeSheets} · 환산 경고 ${supply.warnings}`,
      suggestedDate,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message.slice(0, 160) : "공급 계획을 읽지 못했습니다.",
    };
  }
}
