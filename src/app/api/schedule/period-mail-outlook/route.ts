import { NextRequest } from "next/server";
import { buildDateRangeWorkbook, isIsoDate } from "@/lib/delivery-export";
import { loadOutlookHelperZipFiles } from "@/lib/outlook-helper-assets";
import {
  buildOutlookPeriodMailJson,
  OUTLOOK_MAIL_JSON_NAME,
  outlookPeriodExcelFileName,
  outlookPeriodPackageZipName,
} from "@/lib/outlook-period-mail-package";
import {
  normalizeRecipients,
  parseRecipientList,
  readPeriodMailSettings,
  writePeriodMailSettings,
} from "@/lib/period-mail";
import { buildZipStore } from "@/lib/zip-store";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    start?: string;
    end?: string;
    from?: string;
    to?: string;
    recipients?: string;
    subject?: string;
    note?: string;
    saveRecipients?: boolean;
    displayOnly?: boolean;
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

  const saved = await readPeriodMailSettings();
  const requested = body.recipients != null ? parseRecipientList(body.recipients) : saved.recipients;
  const { emails, invalid } = normalizeRecipients(requested);
  if (invalid.length) {
    return Response.json({ error: `메일 형식이 아닙니다: ${invalid.slice(0, 3).join(", ")}` }, { status: 400 });
  }
  if (!emails.length) {
    return Response.json({ error: "수신 메일 주소를 한 개 이상 입력하세요." }, { status: 400 });
  }

  if (body.saveRecipients) {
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
  if (!entries.length) {
    return Response.json(
      { error: "보낼 일정표가 없습니다. 기간에 등록된 납품이 있는지 확인하세요." },
      { status: 400 },
    );
  }

  const note = (body.note ?? "").trim().slice(0, 2000);
  const mail = buildOutlookPeriodMailJson({
    start,
    end,
    to: emails,
    subject: body.subject,
    note: note || undefined,
    defaultSubjectPrefix: saved.defaultSubjectPrefix,
    displayOnly: body.displayOnly !== false,
  });

  const excelName = outlookPeriodExcelFileName(start, end);
  const excelBuffer = await buildDateRangeWorkbook(start, end, entries);
  const mailJsonBytes = new TextEncoder().encode(`${JSON.stringify(mail, null, 2)}\n`);
  let helperFiles: { name: string; data: Uint8Array }[] = [];
  try {
    helperFiles = loadOutlookHelperZipFiles();
  } catch {
    return Response.json(
      {
        error:
          "Outlook 실행 파일을 패키지에 넣지 못했습니다. 서버에 tools/outlook-period-mail 이 포함됐는지 확인하세요.",
      },
      { status: 500 },
    );
  }
  const zip = buildZipStore([
    ...helperFiles,
    { name: OUTLOOK_MAIL_JSON_NAME, data: mailJsonBytes },
    { name: excelName, data: new Uint8Array(excelBuffer) },
  ]);

  const zipName = outlookPeriodPackageZipName(start, end);
  const encoded = encodeURIComponent(zipName);
  return new Response(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="dispatch-outlook-mail.zip"; filename*=UTF-8''${encoded}`,
      "X-Dispatch-Outlook-Count": String(entries.length),
      "X-Dispatch-Outlook-To": emails.join(","),
    },
  });
}
