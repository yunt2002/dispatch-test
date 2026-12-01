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

function ExcelSubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      className="dispatch-primary-button"
      disabled={disabled || pending}
      type="submit"
    >
      {pending ? "등록 중…" : "이 날짜로 등록"}
    </button>
  );
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ScheduleRegisterDialog({
  date,
}: {
  date: string;
  regions: { id: string; locationName: string }[];
  vehicles: { id: string; vehicleName: string }[];
  customProducts: unknown[];
  hiddenProductNames: string[];
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"excel" | "supply">("supply");
  const [limitRange, setLimitRange] = useState(false);
  const [dateStart, setDateStart] = useState("");
  const [dateEnd, setDateEnd] = useState("");
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [excelDragActive, setExcelDragActive] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [excelPreview, setExcelPreview] = useState<{
    summary: ExcelDayRegisterSummary;
    newProducts: string[];
    newLocations: string[];
    supplyNote?: string;
    dateCount?: number;
    dateLabel?: string;
  } | null>(null);
  const [excelError, setExcelError] = useState("");
  const [previewPending, startPreview] = useTransition();

  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  useEffect(() => {
    if (!open || !excelFile) return;
    if (limitRange && !dateStart && !dateEnd) {
      setExcelPreview(null);
      setExcelError("기간 등록을 쓰려면 시작일 또는 종료일을 입력하세요.");
      return;
    }
    const form = new FormData();
    form.set("file", excelFile);
    if (limitRange) {
      form.set("limitRange", "on");
      if (dateStart) form.set("dateStart", dateStart);
      if (dateEnd) form.set("dateEnd", dateEnd);
    }
    startPreview(async () => {
      const result = mode === "supply" ? await previewSupplyPlan(form) : await previewExcelDay(form);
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
  }, [open, excelFile, mode, limitRange, dateStart, dateEnd]);

  function resetFields() {
    setMode("supply");
    setExcelFile(null);
    setExcelDragActive(false);
    if (excelInputRef.current) excelInputRef.current.value = "";
    setExcelPreview(null);
    setExcelError("");
    setLimitRange(false);
    setDateStart("");
    setDateEnd("");
  }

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

  function openDialog() {
    resetFields();
    setOpen(true);
  }

  const logisticsSummary = excelPreview
    ? Object.entries(excelPreview.summary.byLogistics)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
        .map(([name, count]) => `${name} ${count}건`)
        .join(" · ")
    : "";

  return (
    <>
      <button className="dispatch-primary-button" onClick={openDialog} type="button">
        <span aria-hidden="true">＋</span> 새 납품 등록
      </button>
      {open ? (
        <div
          className="dispatch-modal-backdrop"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setOpen(false);
          }}
          role="presentation"
        >
          <section
            aria-labelledby="schedule-register-title"
            aria-modal="true"
            className="dispatch-modal"
            role="dialog"
          >
            <div className="dispatch-modal-head">
              <div>
                <h2 id="schedule-register-title">새 납품 등록</h2>
                <p>
                  일일 공급 계획 또는 납품예상 일정표 엑셀로 등록합니다. 공급 계획은 시트 그대로 신청 화면에
                  띄운 뒤 배차로 이어집니다.
                </p>
              </div>
              <button
                aria-label="닫기"
                className="dispatch-modal-close"
                onClick={() => setOpen(false)}
                type="button"
              >
                ×
              </button>
            </div>
            <div className="dispatch-register-modes" role="tablist" aria-label="등록 방식">
              <button
                aria-selected={mode === "supply"}
                className={mode === "supply" ? "dispatch-register-mode is-active" : "dispatch-register-mode"}
                onClick={() => {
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
              className="dispatch-modal-body"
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
              <div className="dispatch-form-grid">
                <div className="dispatch-field dispatch-field-full">
                  <label className="dispatch-checkbox-label">
                    <input
                      checked={limitRange}
                      name="limitRange"
                      onChange={(event) => {
                        setLimitRange(event.target.checked);
                        setExcelPreview(null);
                        setExcelError("");
                      }}
                      type="checkbox"
                      value="on"
                    />
                    일부 기간만 등록
                  </label>
                  <p className="dispatch-form-note" style={{ marginTop: 6 }}>
                    기본은 엑셀에 있는 납품일을 모두 등록합니다. 필요할 때만 기간을 지정하세요.
                  </p>
                </div>
                {limitRange ? (
                  <>
                    <div className="dispatch-field">
                      <label htmlFor="excelDateStart">시작일</label>
                      <input
                        className="dispatch-input"
                        id="excelDateStart"
                        name="dateStart"
                        onChange={(event) => setDateStart(event.target.value)}
                        type="date"
                        value={dateStart}
                      />
                    </div>
                    <div className="dispatch-field">
                      <label htmlFor="excelDateEnd">종료일</label>
                      <input
                        className="dispatch-input"
                        id="excelDateEnd"
                        name="dateEnd"
                        onChange={(event) => setDateEnd(event.target.value)}
                        type="date"
                        value={dateEnd}
                      />
                    </div>
                  </>
                ) : null}
                <div className="dispatch-field dispatch-field-full">
                  <label htmlFor="excelFile">
                    {mode === "supply" ? "일일 공급 계획 (.xlsx) *" : "납품예상 일정표 (.xlsx) *"}
                  </label>
                  <input
                    ref={excelInputRef}
                    accept=".xlsx"
                    className="dispatch-file-hidden"
                    id="excelFile"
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
              <p className="dispatch-form-note dispatch-route-note-warn">
                {mode === "supply"
                  ? "엑셀을 시트 그대로 신청 화면에 저장·표시하고, 「공급」 수량으로 신청 일정을 만듭니다. 지역·호차는 고객 마스터·추천으로 채우며 박스·PLT는 입수로 환산합니다. 완료·취소 건은 유지됩니다."
                  : "엑셀 행의 납품일별로 신청·확정 일정을 교체합니다. 완료·취소 건은 그대로 두고 같은 엑셀 행은 다시 등록하지 않습니다. 차량은 엑셀 물류 열을 그대로 씁니다(AI 재배정 없음)."}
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
                    신규 품명 {excelPreview.newProducts.length}개
                    {excelPreview.newProducts.length
                      ? ` (${excelPreview.newProducts.slice(0, 5).join(", ")}${excelPreview.newProducts.length > 5 ? "…" : ""})`
                      : ""}
                    {" · "}
                    신규 지역 {excelPreview.newLocations.length}개
                    {excelPreview.newLocations.length
                      ? ` (${excelPreview.newLocations.slice(0, 5).join(", ")}${excelPreview.newLocations.length > 5 ? "…" : ""})`
                      : ""}
                    {" · "}
                    주소 추출 {excelPreview.summary.addressCount}건
                    {excelPreview.summary.unrecognizedLogistics
                      ? ` · 물류 미인식 ${excelPreview.summary.unrecognizedLogistics}건(등록 시 추천 대체)`
                      : ""}
                  </p>
                </div>
              ) : null}
              <div className="dispatch-modal-actions">
                <button
                  className="dispatch-secondary-button"
                  onClick={() => setOpen(false)}
                  type="button"
                >
                  취소
                </button>
                <ExcelSubmitButton
                  disabled={previewPending || !excelFile || !!excelError || !excelPreview?.summary.count}
                />
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
