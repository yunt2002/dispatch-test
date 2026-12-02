import { NextRequest } from "next/server";
import { dateRangeLabel, isIsoDate } from "@/lib/delivery-export";
import {
  buildPeriodMailBody,
  buildPeriodMailHtml,
  PERIOD_MAIL_IMAGE_CID,
} from "@/lib/period-mail-body";
import { parsePeriodMailPngBase64 } from "@/lib/period-mail-image";
import {
  mailTransportStatus,
  normalizeRecipients,
  parseRecipientList,
  readPeriodMailSettings,
  sendPeriodMail,
  writePeriodMailSettings,
} from "@/lib/period-mail";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function mapEntry(entry: {
  id: string;
  deliveryDate: string;
  customerName: string | null;
  locationName: string;
  productCode: string | null;
  productName: string | null;
  quantity: number | null;
  boxCount: number | null;
  palletCount: number | null;
  charterFare: number | null;
  deliveryAddress: string | null;
  logistics: string | null;
  recommendedVehicleJson: string | null;
  selectedVehicleJson: string | null;
  staff: string | null;
  notes: string | null;
  status: string;
}) {
  return {
    id: entry.id,
    deliveryDate: entry.deliveryDate,
    customerName: entry.customerName,
    locationName: entry.locationName,
    productCode: entry.productCode,
    productName: entry.productName,
    quantity: entry.quantity,
    boxCount: entry.boxCount,
    palletCount: entry.palletCount,
    charterFare: entry.charterFare,
    deliveryAddress: entry.deliveryAddress,
    logistics: entry.logistics,
    recommendedVehicleJson: entry.recommendedVehicleJson,
    selectedVehicleJson: entry.selectedVehicleJson,
    staff: entry.staff,
    notes: entry.notes,
    status: entry.status,
  };
}

export async function GET(request: NextRequest) {
  const startRaw = request.nextUrl.searchParams.get("start")?.trim() ?? "";
  const endRaw = request.nextUrl.searchParams.get("end")?.trim() ?? "";
  const [settings, transport] = await Promise.all([
    readPeriodMailSettings(),
    Promise.resolve(mailTransportStatus()),
  ]);

  if (!startRaw && !endRaw) {
    return Response.json({ settings, transport });
  }
  if (!isIsoDate(startRaw) || !isIsoDate(endRaw)) {
    return Response.json({ error: "기간(start·end)을 YYYY-MM-DD로 입력하세요." }, { status: 400 });
  }
  const start = startRaw <= endRaw ? startRaw : endRaw;
  const end = startRaw <= endRaw ? endRaw : startRaw;
  const entries = await prisma.scheduleEntry.findMany({
    where: {
      deliveryDate: { gte: start, lte: end },
      status: { not: "CANCELLED" },
    },
    orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
  });
  return Response.json({
    settings,
    transport,
    start,
    end,
    entries: entries.map(mapEntry),
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    /** @deprecated 기간 시작 — start 사용 */
    from?: string;
    /** @deprecated 기간 종료 — end 사용 */
    to?: string;
    start?: string;
    end?: string;
    recipients?: string;
    subject?: string;
    note?: string;
    saveRecipients?: boolean;
    /** data:image/png;base64,... 또는 raw base64 */
    imageBase64?: string;
  } | null;

  const startRaw = (body?.start ?? body?.from)?.trim() ?? "";
  const endRaw = (body?.end ?? body?.to)?.trim() ?? "";
  if (!isIsoDate(startRaw) || !isIsoDate(endRaw)) {
    return Response.json({ error: "기간(start·end)을 YYYY-MM-DD로 입력하세요." }, { status: 400 });
  }
  const start = startRaw <= endRaw ? startRaw : endRaw;
  const end = startRaw <= endRaw ? endRaw : startRaw;

  const parsedImage = parsePeriodMailPngBase64(body?.imageBase64 ?? "");
  if (!parsedImage.ok) {
    return Response.json({ error: parsedImage.error }, { status: 400 });
  }

  const saved = await readPeriodMailSettings();
  const requested = body?.recipients != null
    ? parseRecipientList(body.recipients)
    : saved.recipients;
  const { emails, invalid } = normalizeRecipients(requested);
  if (invalid.length) {
    return Response.json({ error: `메일 형식이 아닙니다: ${invalid.slice(0, 3).join(", ")}` }, { status: 400 });
  }
  if (!emails.length) {
    return Response.json({ error: "수신 메일 주소를 한 개 이상 입력하세요." }, { status: 400 });
  }

  if (body?.saveRecipients) {
    await writePeriodMailSettings({
      recipients: emails,
      defaultSubjectPrefix: saved.defaultSubjectPrefix,
    });
  }

  const count = await prisma.scheduleEntry.count({
    where: {
      deliveryDate: { gte: start, lte: end },
      status: { not: "CANCELLED" },
    },
  });

  const range = dateRangeLabel(start, end);
  const filename = `납품예상 일정표 ${range.replace(/[\\/:*?"<>|]/g, "-")}.png`;
  const subjectBase = (body?.subject?.trim() || saved.defaultSubjectPrefix).slice(0, 160);
  const subject = (subjectBase.includes(range) ? subjectBase : `${subjectBase} ${range}`).slice(0, 180);
  const note = (body?.note ?? "").trim().slice(0, 2000);
  const text = buildPeriodMailBody(start, end, note || undefined);
  const html = buildPeriodMailHtml(start, end, note || undefined, PERIOD_MAIL_IMAGE_CID);

  const result = await sendPeriodMail({
    to: emails,
    subject,
    text,
    html,
    imageFilename: filename,
    imageBuffer: parsedImage.buffer,
    contentId: PERIOD_MAIL_IMAGE_CID,
  });

  if (!result.ok) {
    return Response.json({ error: result.error, count }, { status: 502 });
  }

  const logKey = `period_mail_log:${new Date().toISOString()}:${Math.random().toString(36).slice(2, 8)}`;
  await prisma.appSetting.create({
    data: {
      key: logKey,
      value: JSON.stringify({
        at: new Date().toISOString(),
        start,
        end,
        count,
        to: emails,
        provider: result.provider,
        id: result.id ?? null,
        subject,
        imageBytes: parsedImage.byteLength,
        attachment: "png-inline",
      }),
    },
  });

  return Response.json({
    ok: true,
    provider: result.provider,
    id: result.id ?? null,
    count,
    start,
    end,
    from: mailTransportStatus().fromAddress,
    to: emails,
    filename,
  });
}
