import "server-only";

import { prisma } from "@/lib/prisma";
import { PERIOD_MAIL_IMAGE_CID } from "@/lib/period-mail-body";
import {
  defaultPeriodMailCcEmails,
  defaultPeriodMailToEmails,
  extractEmailAddress,
  shouldUseFactoryPeriodMailTo,
} from "@/lib/period-mail-shared";

export const PERIOD_MAIL_SETTING_KEY = "period_mail:v1";

export type PeriodMailSettings = {
  recipients: string[];
  /** 참조(CC) — 없으면 빈 배열 */
  cc: string[];
  /** Outlook 초안·본문 명단용 송신 주소 (서버 Resend From과 별개) */
  outlookFrom: string | null;
  defaultSubjectPrefix: string;
};

function buildDefaultSettings(): PeriodMailSettings {
  return {
    recipients: defaultPeriodMailToEmails(),
    cc: defaultPeriodMailCcEmails(),
    outlookFrom: null,
    defaultSubjectPrefix: "납품예상 일정표",
  };
}

function isEmail(value: string): boolean {
  return Boolean(extractEmailAddress(value));
}

export function parseRecipientList(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,;\n]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function normalizeRecipients(values: string[]): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const value of values) {
    const email = extractEmailAddress(value);
    if (email) emails.push(email);
    else if (value.trim()) invalid.push(value.trim());
  }
  return { emails: [...new Set(emails)], invalid };
}

export async function readPeriodMailSettings(): Promise<PeriodMailSettings> {
  const defaults = buildDefaultSettings();
  const row = await prisma.appSetting.findUnique({ where: { key: PERIOD_MAIL_SETTING_KEY } });
  if (!row?.value) return defaults;
  try {
    const parsed = JSON.parse(row.value) as Partial<PeriodMailSettings>;
    const recipientsRaw = Array.isArray(parsed.recipients)
      ? parsed.recipients.filter((item): item is string => typeof item === "string")
      : [];
    const ccRaw = Array.isArray(parsed.cc)
      ? parsed.cc.filter((item): item is string => typeof item === "string")
      : [];
    const recipientsParsed = normalizeRecipients(recipientsRaw).emails;
    const ccParsed = normalizeRecipients(ccRaw).emails;
    const outlookFromRaw =
      typeof parsed.outlookFrom === "string" ? parsed.outlookFrom.trim() : "";
    const outlookFrom =
      outlookFromRaw && isEmail(outlookFromRaw) ? extractEmailAddress(outlookFromRaw) : defaults.outlookFrom;
    const healTo = shouldUseFactoryPeriodMailTo(recipientsParsed);
    const healCc = !ccParsed.length;
    const settings: PeriodMailSettings = {
      // 빈 값·테스트 메일만·참조 명단이 To에 들어간 경우 → 현장 기본 To로 복구
      recipients: healTo ? defaults.recipients : recipientsParsed,
      cc: healCc ? defaults.cc : ccParsed,
      outlookFrom,
      defaultSubjectPrefix:
        typeof parsed.defaultSubjectPrefix === "string" && parsed.defaultSubjectPrefix.trim()
          ? parsed.defaultSubjectPrefix.trim().slice(0, 80)
          : defaults.defaultSubjectPrefix,
    };
    // 잘못 저장된 To(참조 4명·테스트 메일)는 DB에도 기본 명단으로 고쳐 둔다.
    if (healTo || healCc) {
      void writePeriodMailSettings(settings).catch(() => undefined);
    }
    return settings;
  } catch {
    return defaults;
  }
}

export async function writePeriodMailSettings(settings: PeriodMailSettings): Promise<void> {
  const defaults = buildDefaultSettings();
  const outlookFromRaw = settings.outlookFrom?.trim() || "";
  const outlookFromEmail = extractEmailAddress(outlookFromRaw);
  const value = JSON.stringify({
    recipients: normalizeRecipients(settings.recipients).emails,
    cc: normalizeRecipients(settings.cc ?? []).emails,
    outlookFrom: outlookFromEmail,
    defaultSubjectPrefix: settings.defaultSubjectPrefix.slice(0, 80) || defaults.defaultSubjectPrefix,
  } satisfies PeriodMailSettings);
  await prisma.appSetting.upsert({
    where: { key: PERIOD_MAIL_SETTING_KEY },
    create: { key: PERIOD_MAIL_SETTING_KEY, value },
    update: { value },
  });
}

export type MailTransportStatus = {
  ready: boolean;
  provider: "resend" | "smtp" | null;
  /** 송신 주소 (MAIL_FROM). 미설정이면 null */
  fromAddress: string | null;
  message: string;
};

export function mailTransportStatus(): MailTransportStatus {
  const from = process.env.MAIL_FROM?.trim() || null;
  if (process.env.RESEND_API_KEY?.trim() && from) {
    return { ready: true, provider: "resend", fromAddress: from, message: "Resend로 발송 가능" };
  }
  if (process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim() && from) {
    return { ready: true, provider: "smtp", fromAddress: from, message: "SMTP로 발송 가능" };
  }
  if (!from) {
    return {
      ready: false,
      provider: null,
      fromAddress: null,
      message: "송신(MAIL_FROM)과 Resend 또는 SMTP 환경변수를 설정하세요.",
    };
  }
  return {
    ready: false,
    provider: null,
    fromAddress: from,
    message: "RESEND_API_KEY 또는 SMTP_HOST/USER/PASS 를 설정하세요.",
  };
}

export type PeriodMailImageAttachment = {
  filename: string;
  buffer: Buffer;
  contentId: string;
};

export type SendPeriodMailInput = {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  images: PeriodMailImageAttachment[];
};

export type SendPeriodMailResult = {
  ok: true;
  provider: "resend" | "smtp";
  id?: string;
} | {
  ok: false;
  error: string;
};

export async function sendPeriodMail(input: SendPeriodMailInput): Promise<SendPeriodMailResult> {
  const status = mailTransportStatus();
  const from = process.env.MAIL_FROM?.trim();
  if (!status.ready || !status.provider || !from) {
    return { ok: false, error: status.message };
  }
  if (!input.to.length) return { ok: false, error: "수신 메일 주소가 없습니다." };
  if (!input.images.length) return { ok: false, error: "일정표 이미지가 없습니다." };
  if (input.images.some((image) => !image.buffer.length)) {
    return { ok: false, error: "일정표 이미지가 비어 있습니다." };
  }

  const attachments = input.images.map((image, index) => {
    const contentId =
      (image.contentId || (index === 0 ? PERIOD_MAIL_IMAGE_CID : `${PERIOD_MAIL_IMAGE_CID}-${index + 1}`)).replace(
        /[^a-zA-Z0-9._-]/g,
        "",
      ) || PERIOD_MAIL_IMAGE_CID;
    return {
      filename: image.filename.trim() || `납품일정표-${index + 1}.png`,
      buffer: image.buffer,
      contentId,
    };
  });

  if (status.provider === "resend") {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: input.to,
        ...(input.cc?.length ? { cc: input.cc } : {}),
        subject: input.subject,
        text: input.text,
        html: input.html,
        attachments: attachments.map((image) => ({
          filename: image.filename,
          content: image.buffer.toString("base64"),
          content_id: image.contentId,
          content_type: "image/png",
        })),
      }),
    });
    if (!response.ok) {
      // API 원문은 노출하지 않고 상태만 남긴다.
      return {
        ok: false,
        error:
          response.status === 429
            ? "메일 발송 한도를 초과했습니다. 잠시 후 다시 시도하세요."
            : `메일 발송에 실패했습니다. (서버 ${response.status})`,
      };
    }
    const data = (await response.json()) as { id?: string };
    return { ok: true, provider: "resend", id: data.id };
  }

  try {
    const nodemailer = await import("nodemailer");
    const port = Number(process.env.SMTP_PORT || "587");
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port: Number.isFinite(port) ? port : 587,
      secure: process.env.SMTP_SECURE === "1" || port === 465,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });
    const info = await transporter.sendMail({
      from,
      to: input.to.join(", "),
      ...(input.cc?.length ? { cc: input.cc.join(", ") } : {}),
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: attachments.map((image) => ({
        filename: image.filename,
        content: image.buffer,
        contentType: "image/png",
        cid: image.contentId,
        contentDisposition: "inline" as const,
      })),
    });
    return { ok: true, provider: "smtp", id: typeof info.messageId === "string" ? info.messageId : undefined };
  } catch {
    return { ok: false, error: "메일 발송에 실패했습니다. SMTP 설정을 확인하세요." };
  }
}
