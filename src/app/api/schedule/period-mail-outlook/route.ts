import { NextRequest } from "next/server";
import { buildDateRangeWorkbook, isIsoDate } from "@/lib/delivery-export";
import { loadOutlookHelperZipFiles } from "@/lib/outlook-helper-assets";
import {
  buildOutlookPeriodMailJson,
  OUTLOOK_MAIL_JSON_NAME,
  OUTLOOK_MAIL_MAX_IMAGES,
  outlookPeriodExcelFileName,
  outlookPeriodImageFileName,
  outlookPeriodPackageZipName,
} from "@/lib/outlook-period-mail-package";
import {
  mailTransportStatus,
  normalizeRecipients,
  parseRecipientList,
  readPeriodMailSettings,
  writePeriodMailSettings,
} from "@/lib/period-mail";
import { parsePeriodMailPngBase64 } from "@/lib/period-mail-image";
import { collectPeriodMailImagePayloads } from "@/lib/period-mail-shared";
import { buildZipStore } from "@/lib/zip-store";
import { prisma } from "@/lib/prisma";
import { periodMailSnapshot } from "@/lib/period-mail-snapshot";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    start?: string;
    end?: string;
    from?: string;
    to?: string;
    /** Outlook 초안·명단용 송신 (예: gyyoo@neomagnetic.com) */
    fromAddress?: string;
    recipients?: string;
    cc?: string;
    subject?: string;
    note?: string;
    saveRecipients?: boolean;
    displayOnly?: boolean;
    imageBase64?: string;
    /** 기간 전체 표 사진(보통 1장). 길면 분할 캡처도 허용 */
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

  const saved = await readPeriodMailSettings();
  const requested = body.recipients != null ? parseRecipientList(body.recipients) : saved.recipients;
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

  const fromRaw = (body.fromAddress ?? saved.outlookFrom ?? mailTransportStatus().fromAddress ?? "").trim();
  const fromParsed = fromRaw ? normalizeRecipients([fromRaw]) : { emails: [] as string[], invalid: [] as string[] };
  if (fromParsed.invalid.length) {
    return Response.json({ error: `보내는 사람 메일 형식이 아닙니다: ${fromParsed.invalid[0]}` }, { status: 400 });
  }
  if (!fromParsed.emails.length) {
    return Response.json(
      { error: "보내는 사람(Outlook용) 메일 주소를 입력하세요. 회사 메일(예: gyyoo@neomagnetic.com)을 넣으면 됩니다." },
      { status: 400 },
    );
  }
  const fromAddress = fromParsed.emails[0]!;

  const imagePayloads = collectPeriodMailImagePayloads(body);
  if (!imagePayloads.length) {
    return Response.json(
      { error: "일정표 사진이 없습니다. 기간 미리보기가 준비된 뒤 다시 받아 주세요." },
      { status: 400 },
    );
  }
  if (imagePayloads.length > OUTLOOK_MAIL_MAX_IMAGES) {
    return Response.json(
      { error: `일정표 사진은 최대 ${OUTLOOK_MAIL_MAX_IMAGES}장까지입니다. 기간을 줄여 주세요.` },
      { status: 400 },
    );
  }

  const parsedImages: { buffer: Buffer; fileName: string }[] = [];
  for (const [index, raw] of imagePayloads.entries()) {
    const parsed = parsePeriodMailPngBase64(raw);
    if (!parsed.ok) {
      return Response.json({ error: `${index + 1}번째 사진: ${parsed.error}` }, { status: 400 });
    }
    parsedImages.push({
      buffer: parsed.buffer,
      fileName: outlookPeriodImageFileName(start, end, index),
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
  if (typeof body.previewSnapshot !== "string" || body.previewSnapshot !== periodMailSnapshot(entries)) {
    return Response.json({ error: "미리보기 이후 일정이 변경되었습니다. 기간을 다시 선택해 일정을 새로 불러온 뒤 다시 시도하세요." }, { status: 409 });
  }

  const note = (body.note ?? "").trim().slice(0, 2000);
  const imageFileNames = parsedImages.map((image) => image.fileName);
  const mail = buildOutlookPeriodMailJson({
    start,
    end,
    from: fromAddress,
    to: emails,
    cc: ccEmails,
    subject: body.subject,
    note: note || undefined,
    defaultSubjectPrefix: saved.defaultSubjectPrefix,
    displayOnly: body.displayOnly !== false,
    imageFileNames,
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
          "Outlook 실행 파일을 패키지에 넣지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요.",
      },
      { status: 500 },
    );
  }
  const zip = buildZipStore([
    ...helperFiles,
    { name: OUTLOOK_MAIL_JSON_NAME, data: mailJsonBytes },
    { name: excelName, data: new Uint8Array(excelBuffer) },
    ...parsedImages.map((image) => ({
      name: image.fileName,
      data: new Uint8Array(image.buffer),
    })),
  ]);

  // Older clients request saving here; wait until the package is ready.
  if (body.saveRecipients) {
    await writePeriodMailSettings({
      recipients: emails,
      cc: ccEmails,
      outlookFrom: fromAddress,
      defaultSubjectPrefix: saved.defaultSubjectPrefix,
    });
  }

  const zipName = outlookPeriodPackageZipName(start, end);
  const encoded = encodeURIComponent(zipName);
  return new Response(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="dispatch-outlook-mail.zip"; filename*=UTF-8''${encoded}`,
      "X-Dispatch-Outlook-Count": String(entries.length),
      "X-Dispatch-Outlook-Images": String(parsedImages.length),
      "X-Dispatch-Outlook-To": emails.join(","),
    },
  });
}

/** Save only after the client has successfully opened a draft or downloaded a package. */
export async function PUT(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    recipients?: string; cc?: string; fromAddress?: string;
  } | null;
  if (!body || typeof body.recipients !== "string" || typeof body.cc !== "string" || typeof body.fromAddress !== "string") {
    return Response.json({ error: "메일 설정이 올바르지 않습니다." }, { status: 400 });
  }
  const to = normalizeRecipients(parseRecipientList(body.recipients));
  const cc = normalizeRecipients(parseRecipientList(body.cc));
  const from = normalizeRecipients([body.fromAddress]);
  if (!to.emails.length || to.invalid.length || cc.invalid.length || from.invalid.length || from.emails.length !== 1) {
    return Response.json({ error: "메일 주소를 확인하세요." }, { status: 400 });
  }
  const saved = await readPeriodMailSettings();
  await writePeriodMailSettings({
    recipients: to.emails,
    cc: cc.emails.filter((email) => !to.emails.includes(email)),
    outlookFrom: from.emails[0]!,
    defaultSubjectPrefix: saved.defaultSubjectPrefix,
  });
  return Response.json({ ok: true });
}
