import {
  buildPeriodMailBody,
  buildPeriodMailBodyParts,
  periodMailRangeLabel,
} from "@/lib/period-mail-body";
import { outlookAddressLinesForEmails } from "@/lib/period-mail-shared";

export const OUTLOOK_MAIL_JSON_NAME = "mail.json";
export const OUTLOOK_MAIL_MAX_IMAGES = 21;

export type OutlookPeriodMailJson = {
  version: 1;
  provider: "outlook-desktop";
  start: string;
  end: string;
  /** 본문 명단·참고용 (Outlook From은 PC 계정) */
  from?: string;
  to: string[];
  cc?: string[];
  subject: string;
  /** 평문 전체(사진 위치는 before/after로 나눔) */
  body: string;
  /** 일정표 사진 앞 문구 */
  bodyBeforeImage: string;
  /** 일정표 사진 뒤(감사합니다·서명) */
  bodyAfterImage: string;
  /** ZIP/inbox 안 엑셀 파일명 */
  excelFileName: string;
  /** 기간 전체 일정표 PNG */
  imageFileNames: string[];
  /** true면 Outlook이 초안만 연다(기본). false면 Send 시도 */
  displayOnly: boolean;
  createdAt: string;
};

export function sanitizeAttachmentBaseName(label: string): string {
  return label.replace(/[\\/:*?"<>|]/g, "-").trim() || "기간";
}

export function outlookPeriodExcelFileName(start: string, end: string): string {
  return `납품예상 일정표 ${sanitizeAttachmentBaseName(periodMailRangeLabel(start, end))}.xlsx`;
}

export function outlookPeriodPackageZipName(start: string, end: string): string {
  return `배차_Outlook메일_${sanitizeAttachmentBaseName(periodMailRangeLabel(start, end))}.zip`;
}

/** 기간 전체 일정표 사진 파일명. 예: 납품일정사진_12-02(수)~12-09(수).png */
export function outlookPeriodImageFileName(start: string, end: string, index = 0): string {
  const label = sanitizeAttachmentBaseName(periodMailRangeLabel(start, end));
  if (index <= 0) return `납품일정사진_${label}.png`;
  return `납품일정사진_${label}_${index + 1}.png`;
}

export function buildOutlookPeriodMailSubject(
  start: string,
  end: string,
  subjectInput?: string,
  defaultPrefix = "납품예상 일정표",
): string {
  const range = periodMailRangeLabel(start, end);
  const subjectBase = (subjectInput?.trim() || defaultPrefix).slice(0, 160);
  return (subjectBase.includes(range) ? subjectBase : `${subjectBase} ${range}`).slice(0, 180);
}

export function buildOutlookPeriodMailJson(input: {
  start: string;
  end: string;
  from?: string | null;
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
  const note = input.note?.trim() || undefined;
  const from = input.from?.trim() || undefined;
  const bodyOptions = {
    note,
    roster: {
      from,
      to: input.to,
      cc: input.cc,
    },
  };
  const parts = buildPeriodMailBodyParts(start, end, bodyOptions);
  const toLines = outlookAddressLinesForEmails(input.to, "to");
  const ccLines = input.cc?.length ? outlookAddressLinesForEmails(input.cc, "cc") : [];
  return {
    version: 1,
    provider: "outlook-desktop",
    start,
    end,
    ...(from ? { from } : {}),
    to: toLines,
    ...(ccLines.length ? { cc: ccLines } : {}),
    subject: buildOutlookPeriodMailSubject(
      start,
      end,
      input.subject,
      input.defaultSubjectPrefix,
    ),
    body: buildPeriodMailBody(start, end, bodyOptions),
    bodyBeforeImage: parts.beforeImage,
    bodyAfterImage: parts.afterImage,
    excelFileName: outlookPeriodExcelFileName(start, end),
    imageFileNames: imageNames,
    displayOnly: input.displayOnly !== false,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}
