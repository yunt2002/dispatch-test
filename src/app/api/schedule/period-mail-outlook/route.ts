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
  normalizeRecipients,
  parseRecipientList,
  readPeriodMailSettings,
  writePeriodMailSettings,
} from "@/lib/period-mail";
import { parsePeriodMailPngBase64 } from "@/lib/period-mail-image";
import { buildZipStore } from "@/lib/zip-store";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function collectImagePayloads(body: {
  imageBase64?: string;
  imageBase64List?: unknown;
  imageDates?: unknown;
}): { raw: string; date?: string }[] {
  const dates = Array.isArray(body.imageDates)
    ? body.imageDates.filter((item): item is string => typeof item === "string")
    : [];
  if (Array.isArray(body.imageBase64List)) {
    return body.imageBase64List
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((raw, index) => ({ raw, date: dates[index] }));
  }
  if (typeof body.imageBase64 === "string" && body.imageBase64.trim()) {
    return [{ raw: body.imageBase64, date: dates[0] }];
  }
  return [];
}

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
    imageBase64?: string;
    imageBase64List?: string[];
    /** imageBase64List 와 같은 순서가의 YYYY-MM-DD (파일명용) */
    imageDates?: string[];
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

  const imagePayloads = collectImagePayloads(body);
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
  const usedNames = new Set<string>();
  for (const [index, payload] of imagePayloads.entries()) {
    const parsed = parsePeriodMailPngBase64(payload.raw);
    if (!parsed.ok) {
      return Response.json({ error: `${index + 1}번째 사진: ${parsed.error}` }, { status: 400 });
    }
    const dateLabel = payload.date && isIsoDate(payload.date) ? payload.date : start;
    let fileName = outlookPeriodImageFileName(dateLabel);
    let suffix = 2;
    while (usedNames.has(fileName)) {
      fileName = outlookPeriodImageFileName(dateLabel, suffix - 1);
      suffix += 1;
    }
    usedNames.add(fileName);
    parsedImages.push({ buffer: parsed.buffer, fileName });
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
  const imageFileNames = parsedImages.map((image) => image.fileName);
  const mail = buildOutlookPeriodMailJson({
    start,
    end,
    to: emails,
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
          "Outlook 실행 파일을 패키지에 넣지 못했습니다. 서버에 tools/outlook-period-mail 이 포함됐는지 확인하세요.",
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
