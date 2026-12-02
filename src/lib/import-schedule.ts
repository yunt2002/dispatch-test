import { Prisma } from "@prisma/client";
import type { NormalizedShipment, RegionLookup } from "@/lib/delivery-excel";
import { recommendForQuantity } from "@/lib/dispatch-group";
import { prisma } from "@/lib/prisma";
import { getDispatchSettings } from "@/lib/settings";
import { randomUUID } from "node:crypto";
import { extractNoteAddress } from "@/lib/excel-day-register";
import { inferDefaultBoxLoadingMode } from "@/lib/schedule-box-loading";
import { deleteScheduleEntryAppSettings } from "@/lib/schedule-entry-settings";
import { excludePreservedImportRows, scheduleImportMatchSelect } from "@/lib/schedule-import-rows";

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

/** 엑셀에 포함된 날짜의 엑셀 신청만 교체하고 확정·완료·취소 이력을 보존한다. */
export async function replaceExcelSchedule(rows: NormalizedShipment[]): Promise<number> {
  const usable = rows.filter((row) => row.deliveryDate && row.customerName);
  if (!usable.length) return 0;
  const [vehicles, regions, settings] = await Promise.all([
    prisma.vehicleType.findMany({ where: { isActive: true } }),
    loadRegions(),
    getDispatchSettings(),
  ]);

  const data = usable.map((row) => {
    const rec = recommendForQuantity({
      locationName: row.location,
      boxCount: row.boxCount,
      palletCount: row.palletCount,
      productCode: row.productCode,
      productName: row.productName,
      vehicles,
      regions,
      kgPerPallet: settings.kgPerPallet,
    });
    return {
      id: randomUUID(),
      deliveryDate: row.deliveryDate,
      locationName: row.location || "",
      regionType: rec.regionType,
      customerName: row.customerName,
      productCode: row.productCode || null,
      productName: row.productName || null,
      quantity: row.quantity,
      boxCount: row.boxCount,
      piecesPerBox: row.piecesPerBoxRaw,
      palletCount: row.palletCount === null ? null : rec.palletCount,
      recommendedVehicleJson: rec.recommended ? JSON.stringify(rec.recommended) : null,
      selectedVehicleJson: rec.recommended ? JSON.stringify(rec.recommended) : null,
      recommendationReason: rec.reasonLines.join("\n"),
      warningsJson: JSON.stringify(rec.warnings),
      logistics: rec.recommended?.vehicleName || row.logistics || null,
      staff: row.staff || null,
      notes: row.notes || null,
      deliveryAddress: extractNoteAddress(row.notes),
      boxLoadingMode: inferDefaultBoxLoadingMode({
        boxCount: row.boxCount,
        palletCount: row.palletCount === null ? null : rec.palletCount,
        productCode: row.productCode,
        productName: row.productName,
      }),
      status: "PLANNED",
      source: "EXCEL",
    };
  });

  return prisma.$transaction(async (tx) => {
    const scope = { source: "EXCEL", deliveryDate: { in: [...new Set(data.map((row) => row.deliveryDate))] } };
    const existing = await tx.scheduleEntry.findMany({
      where: scope,
      select: { id: true, status: true, ...scheduleImportMatchSelect },
    });
    const replaceIds = existing.filter((row) => row.status === "PLANNED").map((row) => row.id);
    const preserved = existing.filter((row) => row.status !== "PLANNED");
    const toCreate = excludePreservedImportRows(data, preserved, (row, index) => ({
      ...row, palletCount: usable[index].palletCount,
    }));

    if (replaceIds.length) {
      await tx.scheduleEntry.deleteMany({ where: { ...scope, status: "PLANNED" } });
      await deleteScheduleEntryAppSettings(tx.appSetting, replaceIds);
    }
    if (toCreate.length) {
      await tx.scheduleEntry.createMany({ data: toCreate });
    }
    return toCreate.length;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
