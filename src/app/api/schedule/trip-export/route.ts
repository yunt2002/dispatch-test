import { NextRequest } from "next/server";
import { buildTripScheduleWorkbook } from "@/lib/trip-schedule-export";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const date = request.nextUrl.searchParams.get("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return new Response("date 쿼리가 필요합니다. (YYYY-MM-DD)", { status: 400 });
  }

  const entries = await prisma.scheduleEntry.findMany({
    where: { deliveryDate: date, status: { not: "CANCELLED" } },
    orderBy: [{ visitOrder: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
  });

  const buffer = await buildTripScheduleWorkbook(date, entries);
  const filename = `납품일정_${date.replaceAll("-", "")}.xlsx`;
  const encoded = encodeURIComponent(filename);

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="trip-schedule.xlsx"; filename*=UTF-8''${encoded}`,
    },
  });
}
