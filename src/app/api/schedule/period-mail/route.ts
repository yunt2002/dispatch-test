import { NextRequest } from "next/server";
import { isIsoDate } from "@/lib/delivery-export";
import {
  buildPeriodMailBody,
  buildPeriodMailHtml,
  periodMailImageContentId,
  periodMailRangeLabel,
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
import { collectPeriodMailImagePayloads } from "@/lib/period-mail-shared";
import { prisma } from "@/lib/prisma";
import { periodMailSnapshot } from "@/lib/period-mail-snapshot";

export const runtime = "nodejs";

const MAX_MAIL_IMAGES = 21;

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
    cc?: string;
    /** 저장 시에만 쓰는 Outlook용 송신 (서버 Resend From과 별개) */
    fromAddress?: string;
    subject?: string;
    note?: string;
    saveRecipients?: boolean;
    /** data:image/png;base64,... 또는 raw base64 (단일) */
    imageBase64?: string;
    /** 일자별로 나눈 PNG 목록 */
    imageBase64List?: string[];
    previewSnapshot?: string;
  } | null;

  if (!body) {
    return Response.json({ error: "요청 본문이 없습니다." }, { status: 400 });
  }

  const startRaw = (body.start ?? body.from)?.trim() ?? "";
  const endRaw = (body.end ?? body.to)?.trim() ?? "";
  if (!isIsoDate(startRaw) || !isIsoDate(endRaw)) {
    return Response.json({ error: "기간(start·end)을 YYYY-MM-DD로 입력하세요." }, { status: 400 });
  }
  const start = startRaw <= endRaw ? startRaw : endRaw;
  const end = startRaw <= endRaw ? endRaw : startRaw;

  const rawImages = collectPeriodMailImagePayloads(body);
  if (!rawImages.length) {
    return Response.json({ error: "일정표 이미지가 없습니다. 다시 보내 주세요." }, { status: 400 });
  }
  if (rawImages.length > MAX_MAIL_IMAGES) {
    return Response.json({ error: `일정표 사진은 최대 ${MAX_MAIL_IMAGES}장까지 보낼 수 있습니다.` }, { status: 400 });
  }

  const parsedImages = [];
  for (const [index, raw] of rawImages.entries()) {
    const parsed = parsePeriodMailPngBase64(raw);
    if (!parsed.ok) {
      return Response.json({ error: `${index + 1}번째 사진: ${parsed.error}` }, { status: 400 });
    }
    parsedImages.push(parsed);
  }

  const saved = await readPeriodMailSettings();
  const requested = body.recipients != null
    ? parseRecipientList(body.recipients)
    : saved.recipients;
  const requestedCc = body.cc != null ? parseRecipientList(body.cc) : saved.cc;
  const { emails, invalid } = normalizeRecipients(requested);
  const ccParsed = normalizeRecipients(requestedCc);
  if (invalid.length || ccParsed.invalid.length) {
    const bad = [...invalid, ...ccParsed.invalid].slice(0, 3).join(", ");
    return Response.json({ error: `메일 형식이 아닙니다: ${bad}` }, { status: 400 });
  }
  if (!emails.length) {
    return Response.json({ error: "수신 메일 주소를 한 개 이상 입력하세요." }, { status: 400 });
  }
  const ccEmails = ccParsed.emails.filter((email) => !emails.includes(email));

  if (body.saveRecipients) {
    const fromRaw = (body.fromAddress ?? saved.outlookFrom ?? "").trim();
    const fromParsed = fromRaw ? normalizeRecipients([fromRaw]) : { emails: [] as string[], invalid: [] as string[] };
    if (fromParsed.invalid.length) {
      return Response.json({ error: `보내는 사람 메일 형식이 아닙니다: ${fromParsed.invalid[0]}` }, { status: 400 });
    }
    await writePeriodMailSettings({
      recipients: emails,
      cc: ccEmails,
      outlookFrom: fromParsed.emails[0] ?? saved.outlookFrom,
      defaultSubjectPrefix: saved.defaultSubjectPrefix,
    });
  }

  const currentEntries = await prisma.scheduleEntry.findMany({
    where: {
      deliveryDate: { gte: start, lte: end },
      status: { not: "CANCELLED" },
    },
    orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
  });
  if (typeof body.previewSnapshot !== "string" || body.previewSnapshot !== periodMailSnapshot(currentEntries)) {
    return Response.json({ error: "미리보기 이후 일정이 변경되었습니다. 기간을 다시 선택해 일정을 새로 불러온 뒤 다시 시도하세요." }, { status: 409 });
  }
  const count = currentEntries.length;

  // Outlook 패키지·본문과 동일하게 0채움 기간 라벨 사용 (12/01(화)~…)
  const range = periodMailRangeLabel(start, end);
  const subjectBase = (body.subject?.trim() || saved.defaultSubjectPrefix).slice(0, 160);
  const subject = (subjectBase.includes(range) ? subjectBase : `${subjectBase} ${range}`).slice(0, 180);
  const note = (body.note ?? "").trim().slice(0, 2000);
  const bodyOptions = { note: note || undefined };
  const text = buildPeriodMailBody(start, end, bodyOptions);
  const contentIds = parsedImages.map((_, index) => periodMailImageContentId(index));
  const html = buildPeriodMailHtml(start, end, bodyOptions, contentIds);

  const images = parsedImages.map((parsed, index) => ({
    filename:
      parsedImages.length === 1
        ? `납품예상 일정표 ${range.replace(/[\\/:*?"<>|]/g, "-")}.png`
        : `납품예상 일정표 ${range.replace(/[\\/:*?"<>|]/g, "-")}-${index + 1}.png`,
    buffer: parsed.buffer,
    contentId: contentIds[index]!,
  }));

  const result = await sendPeriodMail({
    to: emails,
    cc: ccEmails,
    subject,
    text,
    html,
    images,
  });

  if (!result.ok) {
    return Response.json({ error: result.error, count }, { status: 502 });
  }

  const logKey = `period_mail_log:${new Date().toISOString()}:${Math.random().toString(36).slice(2, 8)}`;
  try { await prisma.appSetting.create({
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
        imageCount: images.length,
        imageBytes: parsedImages.reduce((sum, item) => sum + item.byteLength, 0),
        attachment: "png-inline",
      }),
    },
  }); } catch (error) {
    console.error("메일은 발송됐으나 발송 기록 저장에 실패했습니다.", error);
  }

  return Response.json({
    ok: true,
    provider: result.provider,
    id: result.id ?? null,
    count,
    start,
    end,
    from: mailTransportStatus().fromAddress,
    to: emails,
    filename: images[0]?.filename,
    imageCount: images.length,
  });
}
