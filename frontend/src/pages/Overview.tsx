import { useEffect, useRef, type ReactNode } from "react";
import { api } from "../api";
import Pipeline from "../components/Pipeline";
import { AnimatedNumber, ErrorNote, Empty, PageHeader, SkeletonRows, StatusBadge } from "../components/ui";
import { timeAgo } from "../format";
import { useIntro, usePolling } from "../hooks";
import type { DeliveryStatus } from "../types";

const BAR_ORDER: DeliveryStatus[] = ["succeeded", "pending", "in_progress", "dead", "cancelled"];

export default function Overview({ openEvent }: { openEvent: (id: number) => void }) {
  const metrics = usePolling(api.metrics, 3000);
  const recent = usePolling(() => api.deliveries({ limit: 8 }), 3000);
  const sources = usePolling(api.sources, 10000);
  const subs = usePolling(api.subscribers, 10000);
  const m = metrics.data;
  const intro = useIntro(1400);

  // Remember which deliveries we've already shown, so new ones can slide in highlighted.
  const seen = useRef<Set<number> | null>(null);
  const fresh = new Set<number>();
  if (recent.data) {
    if (seen.current) for (const d of recent.data) if (!seen.current.has(d.id)) fresh.add(d.id);
  }
  useEffect(() => {
    if (recent.data) seen.current = new Set([...(seen.current ?? []), ...recent.data.map((d) => d.id)]);
  }, [recent.data]);

  const total = m ? Object.values(m.deliveries).reduce((a, b) => a + b, 0) : 0;
  const inFlight = m ? m.deliveries.pending + m.deliveries.in_progress : 0;
  const successRate = m && total ? (m.deliveries.succeeded / total) * 100 : 0;

  return (
    <>
      <PageHeader title="Overview" subtitle="Live view of webhook traffic, refreshed every 3 seconds." />
      <ErrorNote error={metrics.error} />

      <section className="stats">
        <Stat tone="violet" label="Events received" value={m?.events_total} />
        <Stat tone="emerald" label="Delivered" value={m?.deliveries.succeeded}
              hint={m ? <><AnimatedNumber value={successRate} decimals={1} suffix="%" /> success rate</> : null} />
        <Stat tone="blue" label="In flight" value={m ? inFlight : undefined}
              hint={m ? `${m.queue.ready} queued, ${m.queue.scheduled_retries} waiting to retry` : null} />
        <Stat tone="rose" label="Dead letters" value={m?.deliveries.dead} hint="Failed every retry" />
        <Stat tone="amber" label="Avg delivery time" value={m?.avg_delivery_latency_ms ?? undefined} decimals={2}
              suffix=" ms" />
      </section>

      <section className="card card-pipeline">
        <div className="card-head">
          <h2>Traffic flow</h2>
          <span className="live"><i />Live</span>
        </div>
        <Pipeline metrics={m} sources={sources.data?.length ?? 0}
                  subscribers={(subs.data ?? []).filter((s) => s.active).length} />
      </section>

      <div className="grid-overview">
        <section className="card">
          <h2>Delivery status</h2>
          {m && total > 0 ? (
            <>
              <div className="ring-wrap">
                <SuccessRing pct={successRate} />
                <div className="status-list">
                  {BAR_ORDER.map((s) => (
                    <div key={s} className="status-row">
                      <StatusBadge status={s} />
                      <div className="mini-bar"><div className={`mini-fill seg-${s}`}
                           style={{ width: `${total ? (m.deliveries[s] / total) * 100 : 0}%` }} /></div>
                      <span className="num"><AnimatedNumber value={m.deliveries[s]} /></span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : m ? <Empty>No deliveries yet.</Empty> : <SkeletonRows rows={4} cols={3} />}
        </section>

        <section className="card">
          <h2>Latest deliveries</h2>
          <ErrorNote error={recent.error} />
          {!recent.data && <SkeletonRows rows={6} cols={5} />}
          {recent.data && recent.data.length === 0 && (
            <Empty>No deliveries yet. Send a test webhook to see one here.</Empty>
          )}
          {recent.data && recent.data.length > 0 && (
            <table>
              <thead>
                <tr><th>Delivery</th><th>Event</th><th>Status</th><th>Tries</th><th>Time</th><th>Created</th></tr>
              </thead>
              <tbody>
                {recent.data.map((d, i) => (
                  <tr key={d.id} className={`clickable${intro ? " row-in" : ""}${fresh.has(d.id) ? " row-new" : ""}`}
                      style={{ animationDelay: `${i * 35}ms` }} onClick={() => openEvent(d.event_id)}>
                    <td className="mono">#{d.id}</td>
                    <td className="mono">#{d.event_id}</td>
                    <td><StatusBadge status={d.status} /></td>
                    <td>{d.attempts}</td>
                    <td>{d.latency_ms != null ? `${d.latency_ms} ms` : "–"}</td>
                    <td className="muted">{timeAgo(d.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

function Stat({ label, value, hint, tone, decimals = 0, suffix = "" }: {
  label: string; value: number | undefined; hint?: ReactNode; decimals?: number; suffix?: string;
  tone: "violet" | "emerald" | "blue" | "rose" | "amber";
}) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {value === undefined ? <span className="skeleton skeleton-num" /> : <AnimatedNumber value={value} decimals={decimals} suffix={suffix} />}
      </div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

function SuccessRing({ pct }: { pct: number }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <div className="ring">
      <svg viewBox="0 0 130 130" aria-hidden>
        <defs>
          <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#10b981" /><stop offset="1" stopColor="#06b6d4" />
          </linearGradient>
        </defs>
        <circle cx="65" cy="65" r={r} className="ring-track" />
        <circle cx="65" cy="65" r={r} className="ring-fill" stroke="url(#ring-grad)"
                strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      </svg>
      <div className="ring-label">
        <strong><AnimatedNumber value={pct} decimals={1} suffix="%" /></strong>
        <span>delivered</span>
      </div>
    </div>
  );
}
