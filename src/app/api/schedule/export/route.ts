import { NextRequest } from "next/server";
import {
  buildAllSheetsWorkbook,
  buildDateRangeWorkbook,
  buildDeliveryWorkbook,
  dateRangeLabel,
  isIsoDate,
  monthRange,
  monthSheetName,
} from "@/lib/delivery-export";
import { todayISO } from "@/lib/format";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function xlsxResponse(buffer: Buffer, filename: string) {
  const encoded = encodeURIComponent(filename);
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="schedule.xlsx"; filename*=UTF-8''${encoded}`,
    },
  });
}

export async function GET(request: NextRequest) {
  const scope = request.nextUrl.searchParams.get("scope") === "all" ? "all" : "month";
  const date = request.nextUrl.searchParams.get("date");
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");

  if (from || to) {
    if (!from || !to || !isIsoDate(from) || !isIsoDate(to)) {
      return new Response("from·to 쿼리가 필요합니다. (YYYY-MM-DD)", { status: 400 });
    }
    const start = from <= to ? from : to;
    const end = from <= to ? to : from;
    const entries = await prisma.scheduleEntry.findMany({
      where: {
        deliveryDate: { gte: start, lte: end },
        status: { not: "CANCELLED" },
      },
      orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
    });
    const buffer = await buildDateRangeWorkbook(start, end, entries);
    return xlsxResponse(
      buffer,
      `납품예상 일정표 ${dateRangeLabel(start, end).replace(/[\\/:*?"<>|]/g, "-")}.xlsx`,
    );
  }

  if (scope === "all") {
    const entries = await prisma.scheduleEntry.findMany({
      where: { status: { not: "CANCELLED" } },
      orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
    });
    const buffer = await buildAllSheetsWorkbook(
      entries,
      date && isIsoDate(date) ? date : todayISO(),
    );
    return xlsxResponse(buffer, "납품예상 일정표 및 납품관리.xlsx");
  }

  if (!date || !isIsoDate(date)) {
    return new Response("date 쿼리가 필요합니다. (YYYY-MM-DD)", { status: 400 });
  }

  const { start, end } = monthRange(date);
  const entries = await prisma.scheduleEntry.findMany({
    where: {
      deliveryDate: { gte: start, lte: end },
      status: { not: "CANCELLED" },
    },
    orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
  });

  const buffer = await buildDeliveryWorkbook(date, entries);
  return xlsxResponse(buffer, `납품예상 일정표 및 납품관리 ${monthSheetName(date)}.xlsx`);
}
