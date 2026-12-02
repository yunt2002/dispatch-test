"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toPng } from "html-to-image";
import { weekRangeMonSun } from "@/lib/calendar-date";
import { periodMailRangeLabel } from "@/lib/period-mail-body";
import type { DeliveryExportRow } from "@/lib/delivery-schedule-model";
import { PeriodMailTable } from "@/components/period-mail-table";

type Transport = {
  ready: boolean;
  provider: string | null;
  fromAddress: string | null;
  message: string;
};
type Settings = { recipients: string[]; defaultSubjectPrefix: string };

function weekRangeAround(date: string): { start: string; end: string } {
  return weekRangeMonSun(date);
}

async function captureTablePng(node: HTMLElement): Promise<string> {
  // 레이아웃이 잡힌 뒤 캡처 (폰트·병합 셀)
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  return toPng(node, {
    cacheBust: true,
    pixelRatio: 2,
    backgroundColor: "#ffffff",
    // 화면 밖 캡처 호스트도 그리도록
    filter: (element) => {
      if (!(element instanceof HTMLElement)) return true;
      return element.dataset.periodMailSkip !== "1";
    },
  });
}

export function PeriodSharePanel({ boardDate }: { boardDate: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const shareOpen = searchParams.get("share") === "period";
  const initial = useMemo(() => weekRangeAround(boardDate), [boardDate]);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [recipients, setRecipients] = useState("");
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [saveRecipients, setSaveRecipients] = useState(true);
  const [transport, setTransport] = useState<Transport | null>(null);
  const [entries, setEntries] = useState<DeliveryExportRow[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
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
        if (!res.ok) return;
        const data = (await res.json()) as { settings: Settings; transport: Transport };
        if (cancelled) return;
        setTransport(data.transport);
        setRecipients(data.settings.recipients.join(", "));
        setSubject((current) => current || data.settings.defaultSubjectPrefix);
      } catch {
        /* ignore */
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

  function closeHref() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("share");
    if (boardDate) params.set("date", boardDate);
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  async function sendMail() {
    setBusy(true);
    setMessage(null);
    try {
      const node = captureRef.current;
      if (!node) {
        setMessage({ tone: "error", text: "일정표 미리보기를 준비하지 못했습니다." });
        return;
      }
      if (entriesLoading) {
        setMessage({ tone: "error", text: "일정표를 불러오는 중입니다. 잠시 후 다시 시도하세요." });
        return;
      }

      let imageBase64: string;
      try {
        imageBase64 = await captureTablePng(node);
      } catch (error) {
        setMessage({
          tone: "error",
          text: error instanceof Error ? `일정표 사진 생성 실패: ${error.message}` : "일정표 사진 생성에 실패했습니다.",
        });
        return;
      }

      const res = await fetch("/api/schedule/period-mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start,
          end,
          recipients,
          subject: subject.trim() || undefined,
          note,
          saveRecipients,
          imageBase64,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        count?: number;
        from?: string | null;
        to?: string[];
        filename?: string;
      };
      if (!res.ok) {
        setMessage({ tone: "error", text: data.error || "메일 발송에 실패했습니다." });
        return;
      }
      setMessage({
        tone: "ok",
        text: `${data.count ?? 0}건 · 표 사진(${data.filename ?? "PNG"})을 ${data.from ? `${data.from} → ` : ""}${(data.to ?? []).join(", ")} 로 보냈습니다.`,
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "메일 발송에 실패했습니다.",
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
              선택한 기간 납품표를 <strong>사진</strong>으로 메일 본문에 넣습니다. 엑셀 파일은 메일에 붙지 않으며, 필요하면 아래「기간 엑셀 받기」로 따로 받으세요. 기본 기간은 이번 주(월~일)입니다.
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
            송신 메일
            <input
              type="text"
              value={transport?.fromAddress ?? ""}
              readOnly
              placeholder="서버 MAIL_FROM 미설정"
              aria-readonly="true"
            />
          </label>
          <label className="period-share-wide">
            수신 메일 (쉼표로 구분)
            <input
              type="text"
              value={recipients}
              onChange={(event) => setRecipients(event.target.value)}
              placeholder="a@company.com, b@company.com"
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
          수신 주소를 다음에 기본값으로 저장
        </label>
        {transport ? (
          <p className={transport.ready ? "period-share-transport is-ready" : "period-share-transport"}>
            {transport.fromAddress
              ? `${transport.message} · 송신은 서버 설정(MAIL_FROM) 기준입니다.`
              : transport.message}
          </p>
        ) : null}
        <div className="period-share-preview-meta">
          {entriesLoading
            ? "일정표 불러오는 중…"
            : `메일 사진 미리보기 · ${entries.length}건`}
        </div>
        <div className="period-share-preview-scroll" aria-label="메일용 일정표 미리보기">
          <PeriodMailTable entries={entries} rangeLabel={rangeLabel} />
        </div>
        {/* 스크롤 미리보기와 별도로 전체 표를 캡처한다 */}
        <div className="period-mail-capture-host" aria-hidden="true">
          <PeriodMailTable ref={captureRef} entries={entries} rangeLabel={rangeLabel} />
        </div>
        <div className="period-share-actions">
          <a className="dispatch-secondary-button" href={downloadHref}>
            기간 엑셀 받기
          </a>
          <button
            type="button"
            className="dispatch-primary-button"
            disabled={busy || entriesLoading || !transport?.ready}
            onClick={() => void sendMail()}
          >
            {busy ? "보내는 중…" : "메일로 보내기"}
          </button>
        </div>
        {message ? (
          <p className={message.tone === "error" ? "period-share-msg is-error" : "period-share-msg"}>
            {message.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}
