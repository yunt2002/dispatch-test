import type { PrismaClient } from "@prisma/client";
import { parseJson } from "@/lib/format";
import type { VehicleRecommendation } from "@/lib/dispatch-group";
import {
  matchDeliveryCustomer,
  resolveCustomerAddress,
  STALE_DELIVERY_CUSTOMER_ADDRESSES,
} from "@/lib/delivery-customers";
import {
  logisticsIsTitleOnly,
  logisticsLooksLikePersonName,
  palletCountFromProductLabel,
} from "@/lib/excel-day-register";
import {
  boxLoadingKey,
  boxLoadingTargetKey,
  filterDisplayedScheduleWarnings,
  inferDefaultBoxLoadingMode,
  isBoxLoadingMode,
  type BoxLoadingMode,
} from "@/lib/schedule-box-loading";
import { confirmedSimulationAddress } from "@/lib/simulation-address";
import { transportFeeKeyPrefix } from "@/lib/external-transport";
import {
  extractNoteCharterCompany,
  extractNoteCharterFare,
  setNoteCharterCompany,
  setNoteCharterFare,
} from "@/lib/schedule-note-fields";

/** 이관용: notes의 `주소:` 줄만 읽는다(엑셀 파서 경로를 끌어오지 않음). */
function extractTaggedNoteAddress(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const tagged = notes.match(/주소\s*:\s*([^\n\r]+)/);
  const value = tagged?.[1]?.trim();
  return value && value.length >= 5 ? value : null;
}

export const SCHEDULE_ENTRY_EXTRAS_VERSION_KEY = "schedule_entry_extras_v1";
export const SCHEDULE_ENTRY_ADDRESS_VERSION_KEY = "schedule_entry_address_v1";
/** v3: 거래처 마스터 주소 교정(삼현·DIC·BMC 등) + 직함-only 직원 비움. */
export const SCHEDULE_ENTRY_OPS_CLEANUP_VERSION_KEY = "schedule_entry_ops_cleanup_v3";

export function resolveCharterFare(entry: {
  charterFare?: number | null;
}): number | null {
  if (entry.charterFare != null && Number.isFinite(entry.charterFare) && entry.charterFare >= 0) {
    return Math.round(entry.charterFare);
  }
  return null;
}

export function resolveCharterCompany(entry: {
  charterCompany?: string | null;
}): string | null {
  const direct = entry.charterCompany?.trim();
  return direct || null;
}

export function resolveDeliveryAddress(entry: {
  deliveryAddress?: string | null;
}): string | null {
  const value = entry.deliveryAddress?.trim();
  return value || null;
}

export function resolveBoxLoadingMode(entry: {
  boxLoadingMode?: string | null;
  boxCount?: number | null;
  palletCount?: number | null;
  productCode?: string | null;
  productName?: string | null;
}): BoxLoadingMode | null {
  if (isBoxLoadingMode(entry.boxLoadingMode)) return entry.boxLoadingMode;
  // 레거시 null 모드: 등록 기본값과 동일하게 합적/낱개로 추정해 불필요한「미확인」을 줄인다.
  return inferDefaultBoxLoadingMode({
    boxCount: entry.boxCount,
    palletCount: entry.palletCount,
    productCode: entry.productCode,
    productName: entry.productName,
  });
}

export function resolveTransportFee(entry: {
  transportFee?: number | null;
}): string | null {
  if (entry.transportFee == null) return null;
  if (!Number.isFinite(entry.transportFee) || entry.transportFee < 0) return null;
  return String(Math.round(entry.transportFee));
}

/** notes에 남은 용차비·용차업체 줄을 제거한다. */
export function stripCharterLinesFromNotes(notes: string | null | undefined): string | null {
  const cleaned = setNoteCharterCompany(setNoteCharterFare(notes, null), null);
  return cleaned?.trim() ? cleaned : null;
}

/** notes에 남은 `주소:` 줄을 제거한다. */
export function stripAddressLineFromNotes(notes: string | null | undefined): string | null {
  const cleaned = (notes ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^주소\s*:/.test(line))
    .join("\n");
  return cleaned.trim() ? cleaned : null;
}

/** 용차·주소 구조화 줄을 빼고 자유 메모만 남긴다. */
export function stripStructuredScheduleNotes(notes: string | null | undefined): string | null {
  return stripCharterLinesFromNotes(stripAddressLineFromNotes(notes));
}

/** 납품예상 비고 열: 주소 컬럼 + 남은 자유 메모. */
export function deliveryRemarkText(entry: {
  deliveryAddress?: string | null;
  notes?: string | null;
}): string | null {
  const address = resolveDeliveryAddress(entry);
  const free = stripStructuredScheduleNotes(entry.notes);
  if (address && free) {
    return free.includes(address) ? free : `${free}\n${address}`;
  }
  return address || free;
}

function parseFeeValue(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 1_000_000_000 ? amount : null;
}

/**
 * AppSetting·notes에 흩어진 적재/운임/용차비를 ScheduleEntry 컬럼으로 한 번 이관한다.
 * 배포 후 보드 진입 시 호출.
 */
export async function migrateScheduleEntryExtrasIfNeeded(
  prisma: PrismaClient,
): Promise<void> {
  const flag = await prisma.appSetting.findUnique({
    where: { key: SCHEDULE_ENTRY_EXTRAS_VERSION_KEY },
  });
  if (flag?.value === "done") return;

  const settings = await prisma.appSetting.findMany({
    where: {
      OR: [
        { key: { startsWith: "schedule_box_loading:" } },
        { key: { startsWith: "schedule_box_loading_target:" } },
        { key: { startsWith: "transport_fee:" } },
      ],
    },
  });

  const modeById = new Map<string, string>();
  const targetById = new Map<string, string>();
  const feesById = new Map<string, { vehicleId: string; amount: number }[]>();

  for (const row of settings) {
    if (row.key.startsWith("schedule_box_loading_target:")) {
      const id = row.key.slice("schedule_box_loading_target:".length);
      targetById.set(id, row.value);
      continue;
    }
    if (row.key.startsWith("schedule_box_loading:")) {
      const id = row.key.slice("schedule_box_loading:".length);
      modeById.set(id, row.value);
      continue;
    }
    if (row.key.startsWith("transport_fee:")) {
      const rest = row.key.slice("transport_fee:".length);
      const sep = rest.indexOf(":");
      if (sep < 0) continue;
      let entryId = rest.slice(0, sep);
      let vehicleId = rest.slice(sep + 1);
      try {
        entryId = decodeURIComponent(entryId);
        vehicleId = decodeURIComponent(vehicleId);
      } catch {
        // keep raw
      }
      const amount = parseFeeValue(row.value);
      if (amount == null) continue;
      const list = feesById.get(entryId) ?? [];
      list.push({ vehicleId, amount });
      feesById.set(entryId, list);
    }
  }

  const entries = await prisma.scheduleEntry.findMany({
    select: {
      id: true,
      notes: true,
      selectedVehicleJson: true,
      boxLoadingMode: true,
      boxLoadingTarget: true,
      transportFee: true,
      charterFare: true,
      charterCompany: true,
    },
  });

  for (const entry of entries) {
    const data: {
      boxLoadingMode?: string | null;
      boxLoadingTarget?: string | null;
      transportFee?: number | null;
      charterFare?: number | null;
      charterCompany?: string | null;
      notes?: string | null;
    } = {};

    if (entry.boxLoadingMode == null && modeById.has(entry.id)) {
      const mode = modeById.get(entry.id)!;
      if (isBoxLoadingMode(mode)) data.boxLoadingMode = mode;
    }
    if ((entry.boxLoadingTarget == null || entry.boxLoadingTarget === "") && targetById.has(entry.id)) {
      data.boxLoadingTarget = targetById.get(entry.id) || null;
    }

    if (entry.transportFee == null && feesById.has(entry.id)) {
      const fees = feesById.get(entry.id)!;
      const selected = parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null)?.vehicleTypeId;
      const matched = selected ? fees.find((item) => item.vehicleId === selected) : null;
      data.transportFee = (matched ?? fees[0])?.amount ?? null;
    }

    const noteFare = extractNoteCharterFare(entry.notes);
    const noteCompany = extractNoteCharterCompany(entry.notes);
    if (entry.charterFare == null && noteFare != null) data.charterFare = noteFare;
    if (!entry.charterCompany?.trim() && noteCompany) data.charterCompany = noteCompany;

    if (noteFare != null || noteCompany) {
      data.notes = stripCharterLinesFromNotes(entry.notes);
    }

    if (Object.keys(data).length) {
      await prisma.scheduleEntry.update({ where: { id: entry.id }, data });
    }
  }

  if (settings.length) {
    await prisma.appSetting.deleteMany({
      where: { key: { in: settings.map((row) => row.key) } },
    });
  }

  await prisma.appSetting.upsert({
    where: { key: SCHEDULE_ENTRY_EXTRAS_VERSION_KEY },
    create: { key: SCHEDULE_ENTRY_EXTRAS_VERSION_KEY, value: "done" },
    update: { value: "done" },
  });
}

/**
 * notes의 `주소:`·잔여 용차 줄을 deliveryAddress/charter 컬럼으로 이관한다.
 */
export async function migrateScheduleEntryAddressIfNeeded(
  prisma: PrismaClient,
): Promise<void> {
  const flag = await prisma.appSetting.findUnique({
    where: { key: SCHEDULE_ENTRY_ADDRESS_VERSION_KEY },
  });
  if (flag?.value === "done") return;

  const entries = await prisma.scheduleEntry.findMany({
    select: {
      id: true,
      notes: true,
      deliveryAddress: true,
      charterFare: true,
      charterCompany: true,
    },
  });

  for (const entry of entries) {
    const data: {
      deliveryAddress?: string | null;
      charterFare?: number | null;
      charterCompany?: string | null;
      notes?: string | null;
    } = {};

    const noteAddress = extractTaggedNoteAddress(entry.notes);
    if (!entry.deliveryAddress?.trim() && noteAddress) {
      data.deliveryAddress = noteAddress;
    }

    const noteFare = extractNoteCharterFare(entry.notes);
    const noteCompany = extractNoteCharterCompany(entry.notes);
    if (entry.charterFare == null && noteFare != null) data.charterFare = noteFare;
    if (!entry.charterCompany?.trim() && noteCompany) data.charterCompany = noteCompany;

    const cleaned = stripStructuredScheduleNotes(entry.notes);
    if (cleaned !== entry.notes) data.notes = cleaned;

    if (Object.keys(data).length) {
      await prisma.scheduleEntry.update({ where: { id: entry.id }, data });
    }
  }

  await prisma.appSetting.upsert({
    where: { key: SCHEDULE_ENTRY_ADDRESS_VERSION_KEY },
    create: { key: SCHEDULE_ENTRY_ADDRESS_VERSION_KEY, value: "done" },
    update: { value: "done" },
  });
}

/**
 * 화면에서 반복되던 잔상 정리:
 * - 물류 열 이름(+직함) → 납품직원 + 차량명으로 교체
 * - 물류/직원 칸 직함-only(본부장님 등) → 비움(사람이 납품예상 표에서 수정)
 * - 빈 주소 → 거래처 마스터/확인 주소
 * - 옛 잘못된 마스터 주소(삼현=김해, DIC=대구, BMC 행정명) → 신 마스터로 교체
 * - 품명 `(N PLTS)` 표기 → palletCount
 * - 옛 물류·PLT 경고 JSON 정리
 */
export async function migrateScheduleEntryOpsCleanupIfNeeded(
  prisma: PrismaClient,
): Promise<void> {
  const flag = await prisma.appSetting.findUnique({
    where: { key: SCHEDULE_ENTRY_OPS_CLEANUP_VERSION_KEY },
  });
  if (flag?.value === "done") return;

  const entries = await prisma.scheduleEntry.findMany({
    where: { status: { not: "CANCELLED" } },
    select: {
      id: true,
      customerName: true,
      locationName: true,
      productName: true,
      logistics: true,
      staff: true,
      deliveryAddress: true,
      palletCount: true,
      boxCount: true,
      boxLoadingMode: true,
      warningsJson: true,
      selectedVehicleJson: true,
      recommendedVehicleJson: true,
    },
  });

  for (const entry of entries) {
    const data: {
      logistics?: string | null;
      staff?: string | null;
      deliveryAddress?: string | null;
      locationName?: string;
      palletCount?: number | null;
      warningsJson?: string;
    } = {};

    const logistics = entry.logistics?.trim() ?? "";
    const staff = entry.staff?.trim() ?? "";

    if (logisticsLooksLikePersonName(logistics)) {
      const selected =
        parseJson<VehicleRecommendation | null>(entry.selectedVehicleJson, null) ??
        parseJson<VehicleRecommendation | null>(entry.recommendedVehicleJson, null);
      data.logistics = selected?.vehicleName ?? null;
      if (!logisticsIsTitleOnly(logistics) && !staff) {
        data.staff = logistics;
      }
    }

    if (logisticsIsTitleOnly(staff) || (data.staff != null && logisticsIsTitleOnly(data.staff))) {
      data.staff = null;
    }

    const master = matchDeliveryCustomer(entry.customerName);
    const masterAddress = master?.address?.trim() || null;
    const currentAddress = entry.deliveryAddress?.trim() || "";
    const staleList = master ? STALE_DELIVERY_CUSTOMER_ADDRESSES[master.id] ?? [] : [];
    const isStale = Boolean(
      currentAddress && staleList.some((stale) => stale.replace(/\s+/g, "") === currentAddress.replace(/\s+/g, "")),
    );

    if (!currentAddress) {
      const fromMaster =
        masterAddress ||
        confirmedSimulationAddress(entry.customerName ?? "", entry.locationName);
      if (fromMaster) data.deliveryAddress = fromMaster;
    } else if (isStale && masterAddress) {
      data.deliveryAddress = masterAddress;
    }

    // 삼현이 김해 위치로만 남아 있으면 창원으로 맞춘다(주소 교정과 함께).
    if (
      master?.id === "lgit-samhyun" &&
      master.locationHint &&
      /김해/.test(entry.locationName) &&
      (isStale || data.deliveryAddress === masterAddress)
    ) {
      data.locationName = master.locationHint;
    }

    if (entry.palletCount == null) {
      const labeled = palletCountFromProductLabel(entry.productName);
      if (labeled != null) data.palletCount = labeled;
    }

    const mode = isBoxLoadingMode(entry.boxLoadingMode)
      ? entry.boxLoadingMode
      : inferDefaultBoxLoadingMode({
          boxCount: entry.boxCount,
          palletCount: data.palletCount ?? entry.palletCount,
          productName: entry.productName,
        });
    const nextWarnings = filterDisplayedScheduleWarnings(
      parseJson<string[]>(entry.warningsJson, []),
      {
        mode,
        palletCount: data.palletCount ?? entry.palletCount,
        isPersonLogisticsWarning: logisticsLooksLikePersonName,
      },
    );
    const prevWarnings = parseJson<string[]>(entry.warningsJson, []);
    if (JSON.stringify(nextWarnings) !== JSON.stringify(prevWarnings)) {
      data.warningsJson = JSON.stringify(nextWarnings);
    }

    if (Object.keys(data).length) {
      await prisma.scheduleEntry.update({ where: { id: entry.id }, data });
    }
  }

  await prisma.appSetting.upsert({
    where: { key: SCHEDULE_ENTRY_OPS_CLEANUP_VERSION_KEY },
    create: { key: SCHEDULE_ENTRY_OPS_CLEANUP_VERSION_KEY, value: "done" },
    update: { value: "done" },
  });
}

/** 레거시 AppSetting 키 목록 (삭제·재등록 정리용). */
export function legacyScheduleEntrySettingKeys(entryIds: string[]): string[] {
  return entryIds.flatMap((id) => [
    boxLoadingKey(id),
    boxLoadingTargetKey(id),
  ]);
}

export function legacyTransportFeePrefixes(entryIds: string[]): string[] {
  return entryIds.map((id) => transportFeeKeyPrefix(id));
}
