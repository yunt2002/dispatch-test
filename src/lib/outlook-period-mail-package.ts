import { dateRangeLabel } from "@/lib/delivery-schedule-model";
import { buildPeriodMailBody, formatMailSheetDate } from "@/lib/period-mail-body";

export const OUTLOOK_MAIL_JSON_NAME = "mail.json";
export const OUTLOOK_MAIL_MAX_IMAGES = 21;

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
  /** 일자별 일정표 PNG (기간에 일정 있는 날) */
  imageFileNames: string[];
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

/** 기간 전체 일정표 사진 파일명. 예: 납품일정사진_12-02(수)~12-09(수).png */
export function outlookPeriodImageFileName(start: string, end: string, index = 0): string {
  const label = sanitizeAttachmentBaseName(
    start === end ? formatMailSheetDate(start) : `${formatMailSheetDate(start)}~${formatMailSheetDate(end)}`,
  );
  if (index <= 0) return `납품일정사진_${label}.png`;
  return `납품일정사진_${label}_${index + 1}.png`;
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
  imageFileNames?: string[];
}): OutlookPeriodMailJson {
  const start = input.start;
  const end = input.end;
  const imageNames = (input.imageFileNames ?? []).filter((name) => name.trim().length > 0);
  const photoNote =
    imageNames.length > 0
      ? `\n\n※ 기간 전체 일정표 사진 ${imageNames.length}장 · 엑셀 1부를 첨부했습니다.`
      : "";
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
    body: `${buildPeriodMailBody(start, end, input.note?.trim() || undefined)}${photoNote}`,
    excelFileName: outlookPeriodExcelFileName(start, end),
    imageFileNames: imageNames,
    displayOnly: input.displayOnly !== false,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}
