import { api } from "../api";
import { ErrorNote, Empty, PageHeader, StatusBadge } from "../components/ui";
import { num, timeAgo } from "../format";
import { usePolling } from "../hooks";
import type { DeliveryStatus } from "../types";

const BAR_ORDER: DeliveryStatus[] = ["succeeded", "pending", "in_progress", "dead", "cancelled"];

export default function Overview({ openEvent }: { openEvent: (id: number) => void }) {
  const metrics = usePolling(api.metrics, 3000);
  const recent = usePolling(() => api.deliveries({ limit: 8 }), 3000);
  const m = metrics.data;

  const total = m ? Object.values(m.deliveries).reduce((a, b) => a + b, 0) : 0;
  const inFlight = m ? m.deliveries.pending + m.deliveries.in_progress : 0;
  const successRate = m && total ? (m.deliveries.succeeded / total) * 100 : null;

  return (
    <>
      <PageHeader title="Overview" subtitle="Live view of webhook traffic. Refreshes every 3 seconds." />
      <ErrorNote error={metrics.error} />

      <section className="stats">
        <Stat label="Events received" value={num(m?.events_total)} />
        <Stat label="Delivered" value={num(m?.deliveries.succeeded)} tone="good"
              hint={successRate !== null ? `${successRate.toFixed(1)}% of deliveries` : undefined} />
        <Stat label="In flight" value={num(inFlight)}
              hint={m ? `${m.queue.ready} queued, ${m.queue.scheduled_retries} waiting to retry` : undefined} />
        <Stat label="Dead letters" value={num(m?.deliveries.dead)} tone={m?.deliveries.dead ? "bad" : undefined}
              hint="Failed every retry" />
        <Stat label="Avg delivery time"
              value={m?.avg_delivery_latency_ms != null ? `${m.avg_delivery_latency_ms} ms` : "–"} />
      </section>

      {m && total > 0 && (
        <section className="card">
          <h2>Delivery status</h2>
          <div className="stack-bar" role="img" aria-label="Share of deliveries by status">
            {BAR_ORDER.filter((s) => m.deliveries[s] > 0).map((s) => (
              <div key={s} className={`seg seg-${s}`} style={{ flexGrow: m.deliveries[s] }}
                   title={`${s}: ${m.deliveries[s]}`} />
            ))}
          </div>
          <div className="legend">
            {BAR_ORDER.map((s) => (
              <span key={s} className="legend-item">
                <i className={`dot seg-${s}`} />
                <StatusBadge status={s} /> {num(m.deliveries[s])}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <h2>Latest deliveries</h2>
        <ErrorNote error={recent.error} />
        {recent.data && recent.data.length === 0 && (
          <Empty>No deliveries yet. Send a test webhook to see one here.</Empty>
        )}
        {recent.data && recent.data.length > 0 && (
          <table>
            <thead>
              <tr><th>Delivery</th><th>Event</th><th>Status</th><th>Attempts</th><th>Time</th><th>Created</th></tr>
            </thead>
            <tbody>
              {recent.data.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => openEvent(d.event_id)}>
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
    </>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  return (
    <div className={`stat${tone ? ` stat-${tone}` : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}
