import { NextRequest } from "next/server";
import {
  buildDateRangeWorkbook,
  dateRangeLabel,
  isIsoDate,
} from "@/lib/delivery-export";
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

export async function GET() {
  const [settings, transport] = await Promise.all([
    readPeriodMailSettings(),
    Promise.resolve(mailTransportStatus()),
  ]);
  return Response.json({ settings, transport });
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
  } | null;

  const startRaw = (body?.start ?? body?.from)?.trim() ?? "";
  const endRaw = (body?.end ?? body?.to)?.trim() ?? "";
  if (!isIsoDate(startRaw) || !isIsoDate(endRaw)) {
    return Response.json({ error: "기간(start·end)을 YYYY-MM-DD로 입력하세요." }, { status: 400 });
  }
  const start = startRaw <= endRaw ? startRaw : endRaw;
  const end = startRaw <= endRaw ? endRaw : startRaw;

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

  const entries = await prisma.scheduleEntry.findMany({
    where: {
      deliveryDate: { gte: start, lte: end },
      status: { not: "CANCELLED" },
    },
    orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
  });

  const buffer = await buildDateRangeWorkbook(start, end, entries);
  const range = dateRangeLabel(start, end);
  const filename = `납품예상 일정표 ${range.replace(/[\\/:*?"<>|]/g, "-")}.xlsx`;
  const subjectBase = (body?.subject?.trim() || saved.defaultSubjectPrefix).slice(0, 160);
  const subject = (subjectBase.includes(range) ? subjectBase : `${subjectBase} ${range}`).slice(0, 180);
  const note = (body?.note ?? "").trim().slice(0, 2000);
  const text = [
    `납품예상 일정표 기간: ${range}`,
    `건수: ${entries.length}건 (취소 제외)`,
    note ? `메모: ${note}` : null,
    "",
    "첨부 엑셀을 확인해 주세요.",
    "— 네오마그네틱 배차 시스템",
  ]
    .filter((line) => line != null)
    .join("\n");

  const result = await sendPeriodMail({
    to: emails,
    subject,
    text,
    filename,
    buffer,
  });

  if (!result.ok) {
    return Response.json({ error: result.error, count: entries.length }, { status: 502 });
  }

  const logKey = `period_mail_log:${new Date().toISOString()}:${Math.random().toString(36).slice(2, 8)}`;
  await prisma.appSetting.create({
    data: {
      key: logKey,
      value: JSON.stringify({
        at: new Date().toISOString(),
        start,
        end,
        count: entries.length,
        to: emails,
        provider: result.provider,
        id: result.id ?? null,
        subject,
      }),
    },
  });

  return Response.json({
    ok: true,
    provider: result.provider,
    id: result.id ?? null,
    count: entries.length,
    start,
    end,
    from: mailTransportStatus().fromAddress,
    to: emails,
    filename,
  });
}
