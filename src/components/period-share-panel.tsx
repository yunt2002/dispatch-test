"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Transport = {
  ready: boolean;
  provider: string | null;
  fromAddress: string | null;
  message: string;
};
type Settings = { recipients: string[]; defaultSubjectPrefix: string };

function weekRangeAround(date: string): { start: string; end: string } {
  const base = new Date(`${date}T12:00:00`);
  if (Number.isNaN(base.getTime())) {
    return { start: date, end: date };
  }
  const day = base.getDay(); // 0 Sun
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(base);
  monday.setDate(base.getDate() + mondayOffset);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { start: iso(monday), end: iso(sunday) };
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
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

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

  const downloadHref = `/api/schedule/export?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`;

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
        text: `${data.count ?? 0}건 · ${data.filename ?? "엑셀"}을 ${data.from ? `${data.from} → ` : ""}${(data.to ?? []).join(", ")} 로 보냈습니다.`,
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
              납품예상 일정표를 기간으로 잘라 엑셀로 받거나 메일로 보냅니다. 기본값은 이번 주(월~일)입니다.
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
            메모 (선택)
            <input
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="확인 부탁합니다"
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
        <div className="period-share-actions">
          <a className="dispatch-secondary-button" href={downloadHref}>
            기간 엑셀 받기
          </a>
          <button
            type="button"
            className="dispatch-primary-button"
            disabled={busy || !transport?.ready}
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
