"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import {
  previewExcelDay,
  previewSupplyPlan,
  registerExcelDay,
  registerSupplyPlan,
} from "@/app/schedule/register-excel-day";
import type { ExcelDayRegisterSummary } from "@/lib/excel-day-register";
import { EXCEL_UPLOAD_SIZE_LABEL, excelUploadError } from "@/lib/excel-upload";

function ExcelSubmitButton({ disabled, label }: { disabled: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      className="dispatch-primary-button"
      disabled={disabled || pending}
      type="submit"
    >
      {pending ? "등록 중…" : label}
    </button>
  );
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type RegisterDateScope = "day" | "range" | "all";
export type RegisterMode = "excel" | "supply";

export type ScheduleRegisterPanelProps = {
  date: string;
  variant?: "dialog" | "page";
  defaultMode?: RegisterMode;
  defaultDateScope?: RegisterDateScope;
  /** dialog에서만: 취소/닫기 */
  onCancel?: () => void;
  /** preview effect 활성 여부. dialog는 open일 때만 true */
  active?: boolean;
};

export function ScheduleRegisterPanel({
  date,
  variant = "dialog",
  defaultMode = "supply",
  defaultDateScope = "day",
  onCancel,
  active = true,
}: ScheduleRegisterPanelProps) {
  const [mode, setMode] = useState<RegisterMode>(defaultMode);
  const [dateScope, setDateScope] = useState<RegisterDateScope>(defaultDateScope);
  const [dateStart, setDateStart] = useState("");
  const [dateEnd, setDateEnd] = useState("");
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [excelDragActive, setExcelDragActive] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [savedExcelPreview, setExcelPreview] = useState<{
    summary: ExcelDayRegisterSummary;
    newProducts: string[];
    newLocations: string[];
    supplyNote?: string;
    dateCount?: number;
    dateLabel?: string;
  } | null>(null);
  const [previewError, setExcelError] = useState("");
  const missingRange = active && !!excelFile && dateScope === "range" && !dateStart && !dateEnd;
  const excelError = missingRange ? "기간 등록을 쓰려면 시작일 또는 종료일을 입력하세요." : previewError;
  const excelPreview = missingRange ? null : savedExcelPreview;
  const [previewPending, startPreview] = useTransition();
  const isPage = variant === "page";
  const fileInputId = isPage ? "planExcelFile" : "excelFile";
  const startId = isPage ? "planExcelDateStart" : "excelDateStart";
  const endId = isPage ? "planExcelDateEnd" : "excelDateEnd";

  useEffect(() => {
    if (!active || !excelFile) return;
    if (missingRange) return;
    let cancelled = false;
    const form = new FormData();
    form.set("file", excelFile);
    form.set("date", date);
    form.set("dateScope", dateScope);
    if (dateScope === "range") {
      if (dateStart) form.set("dateStart", dateStart);
      if (dateEnd) form.set("dateEnd", dateEnd);
    }
    startPreview(async () => {
      const result = mode === "supply" ? await previewSupplyPlan(form) : await previewExcelDay(form);
      if (cancelled) return;
      if ("error" in result && result.error) {
        setExcelPreview(null);
        setExcelError(result.error);
        return;
      }
      if (!("ok" in result) || !result.ok) {
        setExcelPreview(null);
        setExcelError("미리보기를 만들지 못했습니다.");
        return;
      }
      setExcelError("");
      setExcelPreview({
        summary: result.summary,
        newProducts: result.newProducts,
        newLocations: result.newLocations,
        supplyNote: "supplyNote" in result ? result.supplyNote : undefined,
        dateCount: result.dateCount,
        dateLabel: result.dateLabel,
      });
    });
    return () => { cancelled = true; };
  }, [active, excelFile, mode, dateScope, dateStart, dateEnd, date, missingRange]);

  function applyExcelFile(file: File | null, syncInput = false) {
    const error = file ? excelUploadError(file) : null;
    setExcelPreview(null);
    setExcelError(error ?? "");
    if (!file || error) {
      setExcelFile(null);
      if (excelInputRef.current) excelInputRef.current.value = "";
      return;
    }
    if (syncInput && excelInputRef.current) {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        excelInputRef.current.files = dt.files;
      } catch {
        // DataTransfer 미지원 환경에서는 상태만 갱신
      }
    }
    setExcelFile(file);
  }

  const logisticsSummary = excelPreview
    ? Object.entries(excelPreview.summary.byLogistics)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
        .map(([name, count]) => `${name} ${count}건`)
        .join(" · ")
    : "";

  const submitLabel =
    dateScope === "all"
      ? "파일 전체 등록"
      : dateScope === "range"
        ? "선택 기간 등록"
        : `${date} 등록`;

  return (
    <>
      <div className="dispatch-register-modes" role="tablist" aria-label="등록 방식">
        <button
          aria-selected={mode === "supply"}
          className={mode === "supply" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
          onClick={() => {
            if (mode === "supply") return;
            setExcelPreview(null);
            setExcelError("");
            setMode("supply");
          }}
          role="tab"
          type="button"
        >
          일일 공급 계획
        </button>
        <button
          aria-selected={mode === "excel"}
          className={mode === "excel" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
          onClick={() => {
            if (mode === "excel") return;
            setExcelPreview(null);
            setExcelError("");
            setMode("excel");
          }}
          role="tab"
          type="button"
        >
          납품예상 일정표
        </button>
      </div>
      <form
        action={mode === "supply" ? registerSupplyPlan : registerExcelDay}
        className={isPage ? "card p-4 mt-3" : "dispatch-modal-body"}
        onSubmit={(event) => {
          if (excelFile && excelInputRef.current && !excelInputRef.current.files?.length) {
            try {
              const dt = new DataTransfer();
              dt.items.add(excelFile);
              excelInputRef.current.files = dt.files;
            } catch {
              event.preventDefault();
              setExcelError("브라우저에서 드롭 파일을 전송하지 못했습니다. 클릭해 파일을 선택해 주세요.");
            }
          }
        }}
      >
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="dateScope" value={dateScope} />
        <div className="dispatch-form-grid">
          <div className="dispatch-field dispatch-field-full">
            <span className="dispatch-field-label">등록 범위</span>
            <div className="dispatch-register-modes" role="radiogroup" aria-label="등록 범위">
              <button
                aria-checked={dateScope === "day"}
                className={dateScope === "day" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
                onClick={() => {
                  if (dateScope === "day") return;
                  setDateScope("day");
                  setExcelPreview(null);
                  setExcelError("");
                }}
                role="radio"
                type="button"
              >
                이 날짜만 ({date})
              </button>
              <button
                aria-checked={dateScope === "range"}
                className={dateScope === "range" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
                onClick={() => {
                  if (dateScope === "range") return;
                  setDateScope("range");
                  setExcelPreview(null);
                  setExcelError("");
                }}
                role="radio"
                type="button"
              >
                기간 지정
              </button>
              <button
                aria-checked={dateScope === "all"}
                className={dateScope === "all" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
                onClick={() => {
                  if (dateScope === "all") return;
                  setDateScope("all");
                  setExcelPreview(null);
                  setExcelError("");
                }}
                role="radio"
                type="button"
              >
                파일 전체
              </button>
            </div>
            <p className="dispatch-form-note" style={{ marginTop: 6 }}>
              {dateScope === "all"
                ? "엑셀 월 시트에 있는 모든 납품일을 등록합니다. 범위에 들어간 날짜의 엑셀 신청만 덮어쓰고, 확정·완료·취소·수동 수정 건은 남습니다. 등록 후 화면이 가장 이른 날짜로 이동할 수 있습니다."
                : dateScope === "range"
                  ? "시작·종료일 사이 납품일만 등록합니다. 그 날짜들의 엑셀 신청만 덮어쓰고, 확정·완료·취소·수동 수정 건은 남습니다."
                  : `보드 날짜 ${date} 행만 등록합니다. 그날의 엑셀 신청만 덮어쓰고, 확정·완료·취소·수동 수정 건은 남습니다.`}
            </p>
          </div>
          {dateScope === "range" ? (
            <>
              <div className="dispatch-field">
                <label htmlFor={startId}>시작일</label>
                <input
                  className="dispatch-input"
                  id={startId}
                  name="dateStart"
                  onChange={(event) => setDateStart(event.target.value)}
                  type="date"
                  value={dateStart}
                />
              </div>
              <div className="dispatch-field">
                <label htmlFor={endId}>종료일</label>
                <input
                  className="dispatch-input"
                  id={endId}
                  name="dateEnd"
                  onChange={(event) => setDateEnd(event.target.value)}
                  type="date"
                  value={dateEnd}
                />
              </div>
            </>
          ) : null}
          <div className="dispatch-field dispatch-field-full">
            <label htmlFor={fileInputId}>
              {mode === "supply" ? "일일 공급 계획 (.xlsx) *" : "납품예상 일정표 (.xlsx) *"}
            </label>
            <input
              ref={excelInputRef}
              accept=".xlsx"
              className="dispatch-file-hidden"
              id={fileInputId}
              name="file"
              onChange={(event) => applyExcelFile(event.target.files?.[0] ?? null, false)}
              tabIndex={-1}
              type="file"
            />
            <div
              aria-label={
                mode === "supply"
                  ? "일일 공급 계획 엑셀 드래그 앤 드롭 영역"
                  : "납품예상 일정표 엑셀 드래그 앤 드롭 영역"
              }
              className={`dispatch-dropzone${excelDragActive ? " is-dragover" : ""}${excelFile ? " has-file" : ""}`}
              onClick={() => excelInputRef.current?.click()}
              onDragEnter={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setExcelDragActive(true);
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setExcelDragActive(false);
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!excelDragActive) setExcelDragActive(true);
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setExcelDragActive(false);
                const dropped = event.dataTransfer.files?.[0] ?? null;
                applyExcelFile(dropped, true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  excelInputRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
            >
              {excelFile ? (
                <div className="dispatch-dropzone-file">
                  <div className="dispatch-dropzone-meta">
                    <strong>{excelFile.name}</strong>
                    <span>
                      {formatFileSize(excelFile.size)} · 다른 파일을 끌어다 놓아 교체할 수 있습니다
                    </span>
                  </div>
                  <div className="dispatch-dropzone-actions">
                    <button
                      className="dispatch-secondary-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        excelInputRef.current?.click();
                      }}
                      type="button"
                    >
                      파일 변경
                    </button>
                    <button
                      className="dispatch-secondary-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        applyExcelFile(null, false);
                      }}
                      type="button"
                    >
                      지우기
                    </button>
                  </div>
                </div>
              ) : (
                <div className="dispatch-dropzone-empty">
                  <strong>
                    {excelDragActive
                      ? "여기에 파일을 놓으세요"
                      : "엑셀 파일을 여기에 끌어다 놓거나 클릭해 선택하세요"}
                  </strong>
                  <span>
                    {mode === "supply" ? "일일 공급 계획" : "납품예상 일정표"} (.xlsx) ·{" "}
                    {EXCEL_UPLOAD_SIZE_LABEL}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
        <p className="dispatch-form-note">
          {mode === "supply"
            ? "엑셀을 시트 그대로 저장·표시하고, 「공급」 수량으로 신청 일정을 만듭니다. 지역·호차는 고객 마스터·추천으로 채우며 박스·PLT는 입수로 환산합니다. 이미 확정·완료·취소된 건과 수동 등록은 유지됩니다."
            : "엑셀로 올린 신청만 갈아끼웁니다. 납품직원 열도 함께 저장하고, 이미 확정·완료·취소된 건과 수동 등록은 그대로 둡니다. 차량은 엑셀 물류 열을 그대로 씁니다."}
        </p>
        {previewPending ? <p className="dispatch-form-note">미리보기 읽는 중…</p> : null}
        {excelError ? (
          <p className="dispatch-form-note dispatch-route-note-warn" role="alert">
            {excelError}
          </p>
        ) : null}
        {excelPreview ? (
          <div className="dispatch-excel-preview" aria-live="polite">
            <p>
              <strong>{excelPreview.summary.count}건</strong>
              {excelPreview.dateLabel ? ` · ${excelPreview.dateLabel}` : null}
              {excelPreview.supplyNote ? ` · ${excelPreview.supplyNote}` : null}
              {logisticsSummary ? ` · ${logisticsSummary}` : null}
            </p>
            <p>
              납품직원 {excelPreview.summary.staffCount}건
              {excelPreview.summary.staffNames.length
                ? ` (${excelPreview.summary.staffNames.slice(0, 5).join(", ")}${
                    excelPreview.summary.staffNames.length > 5 ? "…" : ""
                  })`
                : mode === "excel"
                  ? " · 엑셀 납품직원 열이 비어 있거나 읽히지 않았습니다"
                  : " · 공급계획에는 직원 열이 없어 기존 값을 유지합니다"}
            </p>
            <p>
              신규 품명 {excelPreview.newProducts.length}개
              {excelPreview.newProducts.length
                ? ` (${excelPreview.newProducts.slice(0, 5).join(", ")}${excelPreview.newProducts.length > 5 ? "…" : ""})`
                : ""}
              {" · "}
              신규 지역 {excelPreview.newLocations.length}개
              {excelPreview.newLocations.length
                ? ` (${excelPreview.newLocations.slice(0, 5).join(", ")}${excelPreview.newLocations.length > 5 ? "…" : ""})`
                : ""}
            </p>
            <p>
              주소 추출 {excelPreview.summary.addressCount}건
              {excelPreview.summary.missingAddressCount
                ? ` · 주소 없음 ${excelPreview.summary.missingAddressCount}건(마스터·엑셀 모두 비움 · 카드에서 입력)`
                : ""}
            </p>
            {excelPreview.summary.personLogisticsCount ? (
              <p className="dispatch-route-note-warn">
                물류 열 이름(+직함) {excelPreview.summary.personLogisticsCount}건 → 납품직원으로 옮김
                {excelPreview.summary.personLogisticsSamples.length
                  ? ` (${excelPreview.summary.personLogisticsSamples.slice(0, 5).join(", ")}${
                      excelPreview.summary.personLogisticsSamples.length > 5 ? "…" : ""
                    })`
                  : ""}
                · 직함만(본부장님 등)은 옮기지 않음 · 차량은 추천
              </p>
            ) : null}
            {excelPreview.summary.unrecognizedLogistics ? (
              <p className="dispatch-route-note-warn">
                물류 미인식 {excelPreview.summary.unrecognizedLogistics}건(등록 시 추천 대체 · 카드에서 차량 확인)
                {excelPreview.summary.unrecognizedLogisticsSamples.length
                  ? ` · ${excelPreview.summary.unrecognizedLogisticsSamples.slice(0, 5).join(", ")}${
                      excelPreview.summary.unrecognizedLogisticsSamples.length > 5 ? "…" : ""
                    }`
                  : ""}
              </p>
            ) : null}
            {excelPreview.newProducts.length ? (
              <p>
                PLT·중량 보강이 필요할 수 있는 신규 품명 →{" "}
                <a className="dispatch-text-link" href="/products">
                  설정 · 상품
                </a>
              </p>
            ) : null}
          </div>
        ) : null}
        <div className={isPage ? "mt-4 flex flex-wrap gap-2" : "dispatch-modal-actions"}>
          {onCancel ? (
            <button className="dispatch-secondary-button" onClick={onCancel} type="button">
              취소
            </button>
          ) : null}
          <ExcelSubmitButton
            disabled={previewPending || !excelFile || !!excelError || !excelPreview?.summary.count}
            label={submitLabel}
          />
        </div>
      </form>
    </>
  );
}
