import { dateRangeLabel } from "@/lib/delivery-schedule-model";
import { buildPeriodMailBody } from "@/lib/period-mail-body";

export const OUTLOOK_MAIL_JSON_NAME = "mail.json";

export type OutlookPeriodMailJson = {
  version: 1;
  provider: "outlook-desktop";
  start: string;
  end: string;
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  /** ZIP/inbox 안 엑셀 파일명 */
  excelFileName: string;
  /** true면 Outlook이 초안만 연다(기본). false면 Send 시도 */
  displayOnly: boolean;
  createdAt: string;
};

export function sanitizeAttachmentBaseName(label: string): string {
  return label.replace(/[\\/:*?"<>|]/g, "-").trim() || "기간";
}

export function outlookPeriodExcelFileName(start: string, end: string): string {
  return `납품예상 일정표 ${sanitizeAttachmentBaseName(dateRangeLabel(start, end))}.xlsx`;
}

export function outlookPeriodPackageZipName(start: string, end: string): string {
  return `배차_Outlook메일_${sanitizeAttachmentBaseName(dateRangeLabel(start, end))}.zip`;
}

export function buildOutlookPeriodMailSubject(
  start: string,
  end: string,
  subjectInput?: string,
  defaultPrefix = "납품예상 일정표",
): string {
  const range = dateRangeLabel(start, end);
  const subjectBase = (subjectInput?.trim() || defaultPrefix).slice(0, 160);
  return (subjectBase.includes(range) ? subjectBase : `${subjectBase} ${range}`).slice(0, 180);
}

export function buildOutlookPeriodMailJson(input: {
  start: string;
  end: string;
  to: string[];
  cc?: string[];
  subject?: string;
  note?: string;
  defaultSubjectPrefix?: string;
  displayOnly?: boolean;
  createdAt?: string;
}): OutlookPeriodMailJson {
  const start = input.start;
  const end = input.end;
  return {
    version: 1,
    provider: "outlook-desktop",
    start,
    end,
    to: [...input.to],
    ...(input.cc?.length ? { cc: [...input.cc] } : {}),
    subject: buildOutlookPeriodMailSubject(
      start,
      end,
      input.subject,
      input.defaultSubjectPrefix,
    ),
    body: buildPeriodMailBody(start, end, input.note?.trim() || undefined),
    excelFileName: outlookPeriodExcelFileName(start, end),
    displayOnly: input.displayOnly !== false,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}
