import { useState, type FormEvent } from "react";
import { api } from "../api";
import { Empty, ErrorNote, PageHeader } from "../components/ui";
import { usePolling } from "../hooks";
import type { IngestResult } from "../types";

const sample = () =>
  JSON.stringify({ type: "order.paid", order_id: Math.floor(1000 + Math.random() * 9000), amount: 499, currency: "INR" }, null, 2);

const newEventId = () => `evt_${Math.random().toString(36).slice(2, 10)}`;

/** Acts as a sender: signs a payload with the source secret and posts it to /hooks/{source}. */
export default function SendTest({ openEvent }: { openEvent: (id: number) => void }) {
  const sources = usePolling(api.sources);
  const [source, setSource] = useState("");
  const [secret, setSecret] = useState("");
  const [eventId, setEventId] = useState(newEventId);
  const [body, setBody] = useState(sample);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [log, setLog] = useState<{ key: number; eventId: string; result?: IngestResult; error?: string }[]>([]);

  const chosen = source || sources.data?.[0]?.name || "";

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      JSON.parse(body);
    } catch {
      setError(new Error("The payload isn't valid JSON."));
      return;
    }
    setBusy(true);
    try {
      const result = await api.sendWebhook(chosen, secret.trim(), body, eventId.trim());
      setLog((l) => [{ key: Date.now(), eventId, result }, ...l].slice(0, 8));
    } catch (err) {
      setLog((l) => [{ key: Date.now(), eventId, error: (err as Error).message }, ...l].slice(0, 8));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Send a test webhook"
                  subtitle="Plays the part of a sender like a payment gateway: signs the body with HMAC-SHA256 and posts it." />
      <ErrorNote error={error ?? sources.error} />
      <div className="grid-2">
        <section className="card">
          <form className="stack-form" onSubmit={send}>
            <label>Source
              <select className="input" value={chosen} onChange={(e) => setSource(e.target.value)}>
                {(sources.data ?? []).map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </label>
            <label>Source signing secret
              <input className="input mono" required placeholder="shown when the source was created"
                     value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
            <label>Event id <span className="muted">(send the same id twice to see duplicate detection)</span>
              <div className="inline-form">
                <input className="input mono" value={eventId} onChange={(e) => setEventId(e.target.value)} />
                <button type="button" className="btn" onClick={() => setEventId(newEventId())}>New id</button>
              </div>
            </label>
            <label>Payload (JSON)
              <textarea className="input mono" rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <div className="inline-form">
              <button className="btn btn-primary" type="submit" disabled={busy || !chosen}>
                {busy && <span className="spinner" aria-hidden />}
                {busy ? "Sending" : "Sign and send"}
              </button>
              <button type="button" className="btn" onClick={() => { setBody(sample()); setEventId(newEventId()); }}>
                New sample
              </button>
            </div>
          </form>
        </section>

        <section className="card">
          <h2>Responses</h2>
          {log.length === 0 && <Empty>Responses from HookRelay show up here.</Empty>}
          {log.map((entry) => (
            <div key={entry.key} className={`delivery response-in ${entry.error ? "delivery-dead" : entry.result?.status === "duplicate" ? "delivery-pending" : "delivery-succeeded"}`}>
              <div className="row-between">
                <span className="mono">{entry.eventId}</span>
                {entry.result?.status === "accepted" && <span className="badge badge-succeeded">202 Accepted</span>}
                {entry.result?.status === "duplicate" && <span className="badge badge-pending">200 Duplicate</span>}
                {entry.error && <span className="badge badge-dead">Rejected</span>}
              </div>
              <div className="muted small">
                {entry.result && (
                  <>
                    Stored as{" "}
                    <button className="link mono" onClick={() => openEvent(entry.result!.event_id)}>
                      event #{entry.result.event_id}
                    </button>
                    {entry.result.status === "accepted"
                      ? `, queued for ${entry.result.deliveries} subscriber(s).`
                      : ", already seen, so nothing was queued."}
                  </>
                )}
                {entry.error && <span className="error-line">{entry.error}</span>}
              </div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
