"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toPng } from "html-to-image";
import { weekRangeMonSun } from "@/lib/calendar-date";
import { formatMailSheetDate, periodMailRangeLabel } from "@/lib/period-mail-body";
import {
  PERIOD_MAIL_CAPTURE_MAX_WIDTH_PX,
  periodMailRecipientLinesForUi,
} from "@/lib/period-mail-shared";
import type { DeliveryExportRow } from "@/lib/delivery-schedule-model";
import { PeriodMailTable } from "@/components/period-mail-table";

type Transport = {
  ready: boolean;
  provider: string | null;
  fromAddress: string | null;
  message: string;
};
type Settings = {
  recipients: string[];
  cc?: string[];
  outlookFrom?: string | null;
  defaultSubjectPrefix: string;
};

/** 브라우저 canvas 한도(~16k)를 넘지 않도록 비율을 낮춘다. */
const MAX_CAPTURE_PIXELS = 12_000;

function weekRangeAround(date: string): { start: string; end: string } {
  return weekRangeMonSun(date);
}

function waitFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function friendlyPeriodMailError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (/canvas|memory|tainted|Invalid string length|QuotaExceeded|size|height|width/i.test(raw)) {
    return "일정표가 너무 커서 사진으로 만들지 못했습니다. 기간을 줄이거나「기간 엑셀 받기」를 이용해 주세요.";
  }
  if (/Failed to fetch|NetworkError|network|ECONN|timeout/i.test(raw)) {
    return "네트워크 오류로 메일을 보내지 못했습니다. 잠시 후 다시 시도하세요.";
  }
  if (/Resend|SMTP|502|503|429/i.test(raw)) {
    return "메일 서버 발송에 실패했습니다. 잠시 후 다시 시도하거나 송신 설정을 확인하세요.";
  }
  return fallback;
}

async function downscalePngDataUrl(dataUrl: string, maxWidth: number): Promise<string> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("일정표 사진 축소에 실패했습니다."));
    image.src = dataUrl;
  });
  if (image.width <= maxWidth) return dataUrl;
  const scale = maxWidth / image.width;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

async function captureElementPng(source: HTMLElement): Promise<string> {
  // 화면 밖 fixed 노드는 높이 측정이 잘릴 수 있어 body 클론으로 전체 캡처한다.
  const clone = source.cloneNode(true) as HTMLElement;
  clone.style.position = "fixed";
  clone.style.left = "0";
  clone.style.top = "0";
  clone.style.zIndex = "-1";
  clone.style.opacity = "1";
  clone.style.pointerEvents = "none";
  clone.style.transform = "translate(-12000px, 0)";
  clone.style.background = "#ffffff";
  document.body.appendChild(clone);
  try {
    await waitFrame();
    await waitFrame();
    const width = Math.max(clone.scrollWidth, clone.offsetWidth, 1);
    const height = Math.max(clone.scrollHeight, clone.offsetHeight, 1);
    const longest = Math.max(width, height);
    // 메일용은 과한 레티나 배율을 피한다.
    let pixelRatio = 1.25;
    if (height > 2200) pixelRatio = 1;
    if (height > 4000) pixelRatio = 0.9;
    if (longest * pixelRatio > MAX_CAPTURE_PIXELS) {
      pixelRatio = Math.max(0.75, MAX_CAPTURE_PIXELS / longest);
    }
    const raw = await toPng(clone, {
      cacheBust: true,
      pixelRatio,
      backgroundColor: "#ffffff",
      width,
      height,
      style: {
        transform: "none",
        left: "0",
        top: "0",
        position: "static",
        opacity: "1",
      },
    });
    return await downscalePngDataUrl(raw, PERIOD_MAIL_CAPTURE_MAX_WIDTH_PX);
  } finally {
    clone.remove();
  }
}

export function PeriodSharePanel({ boardDate }: { boardDate: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const shareOpen = searchParams.get("share") === "period";
  const initial = useMemo(() => weekRangeAround(boardDate), [boardDate]);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [fromAddress, setFromAddress] = useState("");
  const [recipients, setRecipients] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [saveRecipients, setSaveRecipients] = useState(true);
  const [transport, setTransport] = useState<Transport | null>(null);
  const [entries, setEntries] = useState<DeliveryExportRow[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [outlookBusy, setOutlookBusy] = useState(false);
  const captureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const next = weekRangeAround(boardDate);
    setStart(next.start);
    setEnd(next.end);
  }, [boardDate]);

  useEffect(() => {
    if (!shareOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/schedule/period-mail");
        if (!res.ok) {
          if (!cancelled) {
            setMessage({ tone: "error", text: "메일 설정을 불러오지 못했습니다. 새로고침 후 다시 열어 주세요." });
          }
          return;
        }
        const data = (await res.json()) as { settings: Settings; transport: Transport };
        if (cancelled) return;
        setTransport(data.transport);
        setFromAddress(
          data.settings.outlookFrom?.trim() ||
            data.transport.fromAddress?.trim() ||
            "",
        );
        setRecipients(periodMailRecipientLinesForUi(data.settings.recipients, "to"));
        setCc(periodMailRecipientLinesForUi(data.settings.cc ?? [], "cc"));
        setSubject((current) => current || data.settings.defaultSubjectPrefix);
      } catch {
        if (!cancelled) {
          setMessage({ tone: "error", text: "메일 설정을 불러오지 못했습니다. 네트워크를 확인하세요." });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shareOpen]);

  useEffect(() => {
    if (!shareOpen || !start || !end) return;
    let cancelled = false;
    setEntriesLoading(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/schedule/period-mail?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
        );
        const data = (await res.json()) as {
          error?: string;
          entries?: DeliveryExportRow[];
          transport?: Transport;
        };
        if (cancelled) return;
        if (!res.ok) {
          setEntries([]);
          setMessage({ tone: "error", text: data.error || "기간 일정을 불러오지 못했습니다." });
          return;
        }
        setEntries(Array.isArray(data.entries) ? data.entries : []);
        if (data.transport) setTransport(data.transport);
      } catch {
        if (!cancelled) {
          setEntries([]);
          setMessage({ tone: "error", text: "기간 일정을 불러오지 못했습니다." });
        }
      } finally {
        if (!cancelled) setEntriesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shareOpen, start, end]);

  const downloadHref = `/api/schedule/export?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`;
  const rangeLabel = useMemo(() => periodMailRangeLabel(start, end), [start, end]);
  const datesWithEntries = useMemo(
    () => [...new Set(entries.map((entry) => entry.deliveryDate).filter(Boolean))].sort(),
    [entries],
  );
  const previewMeta = useMemo(() => {
    if (entriesLoading) return "일정표 불러오는 중…";
    if (!entries.length) return `메일 사진 미리보기 · 0건 (선택 기간 ${rangeLabel}에 등록된 일정이 없습니다)`;
    const dateLabel = datesWithEntries.map((date) => formatMailSheetDate(date)).join(", ");
    return `메일 사진 미리보기 · ${entries.length}건 · 일정 있는 날 ${datesWithEntries.length}일 (${dateLabel})`;
  }, [entriesLoading, entries.length, datesWithEntries, rangeLabel]);

  function closeHref() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("share");
    if (boardDate) params.set("date", boardDate);
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  async function downloadOutlookPackage(openOnPc = false) {
    setOutlookBusy(true);
    setMessage(null);
    try {
      if (entriesLoading) {
        setMessage({ tone: "error", text: "일정표를 불러오는 중입니다. 잠시 후 다시 시도하세요." });
        return;
      }
      if (!entries.length) {
        setMessage({ tone: "error", text: "보낼 일정표가 없습니다. 기간에 등록된 납품이 있는지 확인하세요." });
        return;
      }
      if (!fromAddress.trim()) {
        setMessage({ tone: "error", text: "보내는 사람(Outlook용) 메일 주소를 입력하세요." });
        return;
      }
      if (!recipients.trim()) {
        setMessage({ tone: "error", text: "수신 메일 주소를 한 개 이상 입력하세요." });
        return;
      }
      const node = captureRef.current;
      if (!node) {
        setMessage({ tone: "error", text: "일정표 미리보기를 준비하지 못했습니다." });
        return;
      }

      await waitFrame();
      await waitFrame();

      let imageBase64: string;
      try {
        // 기간 전체를 한 장으로 (일자 병합 표). 일자별 분할 사진 아님.
        imageBase64 = await captureElementPng(node);
      } catch (error) {
        setMessage({
          tone: "error",
          text: friendlyPeriodMailError(
            error,
            "일정표 사진 생성에 실패했습니다. 기간을 줄이거나 엑셀만 받아 주세요.",
          ),
        });
        return;
      }

      const res = await fetch("/api/schedule/period-mail-outlook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start,
          end,
          fromAddress: fromAddress.trim() || undefined,
          recipients,
          cc,
          subject: subject.trim() || undefined,
          note,
          saveRecipients: false,
          displayOnly: true,
          imageBase64,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setMessage({
          tone: "error",
          text: data.error || "Outlook용 패키지를 만들지 못했습니다.",
        });
        return;
      }

      const blob = await res.blob();
      if (openOnPc) {
        let localResponse: Response;
        try {
          localResponse = await fetch("http://127.0.0.1:47831/draft", {
            method: "POST",
            headers: { "Content-Type": "application/zip" },
            body: blob,
          });
        } catch {
          throw new Error("PC 메일 도우미에 연결할 수 없습니다. 도우미가 실행 중인지, 브라우저의 로컬 네트워크 접근이 허용되어 있는지 확인하세요.");
        }
        const result = (await localResponse.json().catch(() => ({}))) as { error?: string; helperVersion?: number; accountStatus?: string };
        if (!localResponse.ok) throw new Error(result.error || "Outlook 초안을 열지 못했습니다.");
        const saved = await saveOutlookRecipients();
        const accountWarning = result.accountStatus === "matched"
          ? ""
          : result.accountStatus === "unmatched"
            ? " 입력한 보내는 계정을 Outlook에서 찾지 못했습니다. 초안에서 보내는 사람을 직접 선택하세요."
            : " 보내는 계정 일치 여부를 확인하지 못했습니다. 도우미를 최신 버전으로 설치하고 초안에서 보내는 사람을 확인하세요.";
        setMessage({
          tone: accountWarning || !saved ? "error" : "ok",
          text: `Outlook 초안을 열었습니다. 받는 사람과 첨부 파일을 확인한 후 직접 보내세요.${accountWarning}${saved ? "" : " 수신자 기본값은 저장하지 못했습니다."}`,
        });
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const utfName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const plainName = disposition.match(/filename="([^"]+)"/i)?.[1];
      const filename = utfName
        ? decodeURIComponent(utfName)
        : plainName || "배차_Outlook메일.zip";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);

      const saved = await saveOutlookRecipients();

      setMessage({
        tone: saved ? "ok" : "error",
        text: `ZIP 받음(기간 전체 표 사진 1장 + 엑셀). ① 압축 해제 ②「메일초안열기.bat」실행 ③ Outlook에서 확인 후 보내기.${saved ? "" : " 수신자 기본값은 저장하지 못했습니다."}`,
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text: openOnPc && error instanceof Error ? error.message : friendlyPeriodMailError(error, "Outlook용 패키지 받기에 실패했습니다."),
      });
    } finally {
      setOutlookBusy(false);
    }
  }

  async function saveOutlookRecipients(): Promise<boolean> {
    if (!saveRecipients) return true;
    try {
      const response = await fetch("/api/schedule/period-mail-outlook", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipients, cc, fromAddress: fromAddress.trim() }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async function sendMail() {
    setBusy(true);
    setMessage(null);
    try {
      if (entriesLoading) {
        setMessage({ tone: "error", text: "일정표를 불러오는 중입니다. 잠시 후 다시 시도하세요." });
        return;
      }
      const node = captureRef.current;
      if (!node) {
        setMessage({ tone: "error", text: "일정표 미리보기를 준비하지 못했습니다." });
        return;
      }
      if (!entries.length) {
        setMessage({ tone: "error", text: "보낼 일정표가 없습니다. 기간에 등록된 납품이 있는지 확인하세요." });
        return;
      }

      let imageBase64: string;
      try {
        imageBase64 = await captureElementPng(node);
      } catch (error) {
        setMessage({
          tone: "error",
          text: friendlyPeriodMailError(error, "일정표 사진 생성에 실패했습니다. 기간을 줄이거나 엑셀 받기를 이용해 주세요."),
        });
        return;
      }

      const res = await fetch("/api/schedule/period-mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start,
          end,
          fromAddress: fromAddress.trim() || undefined,
          recipients,
          cc,
          subject: subject.trim() || undefined,
          note,
          saveRecipients,
          imageBase64,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        count?: number;
        from?: string | null;
        to?: string[];
        filename?: string;
      };
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: friendlyPeriodMailError(data.error, data.error || "메일 발송에 실패했습니다."),
        });
        return;
      }
      setMessage({
        tone: "ok",
        text: `${data.count ?? 0}건 · 표 사진(${data.filename ?? "PNG"})을 ${data.from ? `${data.from} → ` : ""}${(data.to ?? []).join(", ")} 로 보냈습니다.`,
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text: friendlyPeriodMailError(error, "메일 발송에 실패했습니다."),
      });
    } finally {
      setBusy(false);
    }
  }

  if (!shareOpen) return null;

  return (
    <section className="period-share-panel is-page" aria-label="기간 공유">
      <div className="period-share-body">
        <div className="period-share-title-row">
          <div>
            <h2>기간 공유 · 메일</h2>
            <p className="period-share-lead">
              PC 메일 도우미가 실행 중이면 <strong>Outlook 초안 열기</strong>로 일정표 사진과 엑셀을 자동으로 준비합니다.
              초안을 확인한 뒤 직접 보내세요. 도우미를 사용할 수 없으면 Outlook용 패키지를 받을 수 있습니다.
            </p>
          </div>
          <Link
            className="dispatch-secondary-button"
            href={closeHref()}
            onClick={(event) => {
              event.preventDefault();
              router.replace(closeHref());
            }}
          >
            닫기
          </Link>
        </div>
        <div className="period-share-grid">
          <label>
            시작일
            <input type="date" value={start} onChange={(event) => setStart(event.target.value)} />
          </label>
          <label>
            종료일
            <input type="date" value={end} onChange={(event) => setEnd(event.target.value)} />
          </label>
          <label className="period-share-wide">
            보내는 사람 (Outlook 초안용 · 수정 가능)
            <input
              type="text"
              value={fromAddress}
              onChange={(event) => setFromAddress(event.target.value)}
              placeholder="예: gyyoo@neomagnetic.com"
            />
          </label>
          <label className="period-share-wide">
            받는 사람 (한 줄에 한 명 · 기본 배포 명단)
            <textarea
              className="period-share-roster"
              rows={12}
              value={recipients}
              onChange={(event) => setRecipients(event.target.value)}
              placeholder={"'영업관리팀' <sales@neomagnetic.com>"}
            />
          </label>
          <label className="period-share-wide">
            참조 (한 줄에 한 명, 선택)
            <textarea
              className="period-share-roster"
              rows={4}
              value={cc}
              onChange={(event) => setCc(event.target.value)}
              placeholder={"ghkim@neomagnetic.com"}
            />
          </label>
          <label className="period-share-wide">
            제목
            <input
              type="text"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="납품예상 일정표"
            />
          </label>
          <label className="period-share-wide">
            추가 안내 (선택)
            <input
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="본문 아래에 붙습니다"
            />
          </label>
        </div>
        <label className="period-share-check">
          <input
            type="checkbox"
            checked={saveRecipients}
            onChange={(event) => setSaveRecipients(event.target.checked)}
          />
          보내는 사람·받는 사람·참조를 다음에 기본값으로 저장
        </label>
        {transport ? (
          <p className={transport.ready ? "period-share-transport is-ready" : "period-share-transport"}>
            Outlook 패키지는 위 받는/참조를 Outlook 헤더에 넣고, 「보내는 사람」은 가능하면 계정에 맞춥니다.{" "}
            {transport.ready
              ? `「서버로 메일 보내기」만 서버 From(${transport.fromAddress ?? "MAIL_FROM"})을 씁니다.`
              : transport.message}
          </p>
        ) : null}
        <div className="period-share-preview-meta">{previewMeta}</div>
        <div className="period-share-preview-scroll" aria-label="메일용 일정표 미리보기">
          <PeriodMailTable entries={entries} rangeLabel={rangeLabel} />
        </div>
        <div className="period-mail-capture-host" aria-hidden="true">
          <PeriodMailTable ref={captureRef} entries={entries} rangeLabel={rangeLabel} />
        </div>
        <div className="period-share-actions">
          <a className="dispatch-secondary-button" href={downloadHref}>
            기간 엑셀 받기
          </a>
          <a className="dispatch-secondary-button" href="/api/schedule/outlook-helper">
            PC 메일 도우미 설치 파일 받기
          </a>
          <a className="dispatch-secondary-button" href="/downloads/DispatchMailSetup.exe" download>
            Python 없는 설치 파일 받기 (시험용)
          </a>
          <button
            type="button"
            className="dispatch-primary-button"
            disabled={outlookBusy || entriesLoading || !entries.length || !fromAddress.trim() || !recipients.trim()}
            onClick={() => void downloadOutlookPackage(true)}
          >
            {outlookBusy ? "초안 준비 중…" : "Outlook 초안 열기"}
          </button>
          <button
            type="button"
            className="dispatch-secondary-button"
            disabled={
              outlookBusy ||
              entriesLoading ||
              !entries.length ||
              !fromAddress.trim() ||
              !recipients.trim()
            }
            onClick={() => void downloadOutlookPackage()}
          >
            {outlookBusy ? "패키지 만드는 중…" : "Outlook용 패키지 받기"}
          </button>
          <button
            type="button"
            className="dispatch-secondary-button"
            disabled={busy || entriesLoading || !transport?.ready || !entries.length}
            onClick={() => void sendMail()}
            title={transport?.ready ? "서버(Resend/SMTP)로 PNG 메일 발송" : "서버 메일 환경 미설정"}
          >
            {busy ? "보내는 중…" : "서버로 메일 보내기"}
          </button>
        </div>
        <p className="period-share-transport">
          시험용 설치 파일은 Python을 별도로 설치하지 않지만, 일부 회사 PC에서 실행이 제한될 수 있습니다. 기존 설치 파일도 계속 사용할 수 있습니다.
        </p>
        <details className="period-share-install-help">
          <summary>유의사항 · 도우미 설치 파일이 열리지 않을 때</summary>
          <p>배차 시스템에서 받은 ZIP을 압축 해제한 후, 아래 순서로 확인하세요.</p>
          <ol>
            <li><strong>도우미설치.bat</strong> 파일을 마우스 오른쪽 버튼으로 클릭하고 <strong>속성</strong>을 선택합니다.</li>
            <li><strong>일반</strong> 탭 아래쪽의 <strong>보안</strong> 항목에 <strong>차단 해제</strong>가 표시되면 체크합니다.</li>
            <li><strong>적용 → 확인</strong>을 누른 뒤 설치 파일을 다시 실행합니다.</li>
          </ol>
          <p>이 항목은 모든 PC에 표시되지는 않습니다. 배차 시스템에서 받은 파일인지 확인한 후 진행하세요. 스마트 앱 컨트롤이나 회사 보안 정책에 의한 차단은 이 방법으로 해결되지 않을 수 있습니다.</p>
        </details>
        {message ? (
          <p className={message.tone === "error" ? "period-share-msg is-error" : "period-share-msg"}>
            {message.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}
