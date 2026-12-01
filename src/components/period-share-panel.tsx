"use client";

import { useEffect, useMemo, useState } from "react";

type Transport = { ready: boolean; provider: string | null; message: string };
type Settings = { recipients: string[]; defaultSubjectPrefix: string };

function weekRangeAround(date: string): { from: string; to: string } {
  const base = new Date(`${date}T12:00:00`);
  if (Number.isNaN(base.getTime())) {
    return { from: date, to: date };
  }
  const day = base.getDay(); // 0 Sun
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(base);
  monday.setDate(base.getDate() + mondayOffset);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { from: iso(monday), to: iso(sunday) };
}

export function PeriodSharePanel({ boardDate }: { boardDate: string }) {
  const initial = useMemo(() => weekRangeAround(boardDate), [boardDate]);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [recipients, setRecipients] = useState("");
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [saveRecipients, setSaveRecipients] = useState(true);
  const [transport, setTransport] = useState<Transport | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const next = weekRangeAround(boardDate);
    setFrom(next.from);
    setTo(next.to);
  }, [boardDate]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/schedule/period-mail");
        if (!res.ok) return;
        const data = (await res.json()) as { settings: Settings; transport: Transport };
        if (cancelled) return;
        setTransport(data.transport);
        setRecipients(data.settings.recipients.join(", "));
        if (!subject) {
          setSubject(`${data.settings.defaultSubjectPrefix}`);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
    // subject는 초기 1회만 채움
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const downloadHref = `/api/schedule/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  async function sendMail() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/schedule/period-mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to,
          recipients,
          subject: subject.trim() || undefined,
          note,
          saveRecipients,
        }),
      });
      const data = (await res.json()) as { error?: string; count?: number; to?: string[]; filename?: string };
      if (!res.ok) {
        setMessage({ tone: "error", text: data.error || "메일 발송에 실패했습니다." });
        return;
      }
      setMessage({
        tone: "ok",
        text: `${data.count ?? 0}건 · ${data.filename ?? "엑셀"}을 ${(data.to ?? []).join(", ")} 로 보냈습니다.`,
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

  return (
    <section className="period-share-panel" aria-label="기간 공유">
      <button
        type="button"
        className="dispatch-secondary-button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "기간 공유 닫기" : "기간 공유 · 메일"}
      </button>

      {open ? (
        <div className="period-share-body">
          <p className="period-share-lead">
            납품예상 일정표를 기간으로 잘라 엑셀로 받거나 메일로 보냅니다. 기본값은 이번 주(월~일)입니다.
          </p>
          <div className="period-share-grid">
            <label>
              시작일
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label>
              종료일
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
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
              {transport.message}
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
      ) : null}
    </section>
  );
}
