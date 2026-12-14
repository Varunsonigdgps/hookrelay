import { useState } from "react";
import { api } from "../api";
import { useToast } from "../components/Toast";
import { ActionButton, Empty, ErrorNote, PageHeader, SkeletonRows } from "../components/ui";
import { timeAgo } from "../format";
import { useIntro, usePolling } from "../hooks";

export default function DeadLetters({ openEvent }: { openEvent: (id: number) => void }) {
  const dead = usePolling(() => api.deliveries({ status: "dead", limit: 200 }), 4000);
  const toast = useToast();
  const intro = useIntro();
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  const rows = dead.data ?? [];
  const onError = (e: Error) => toast(e.message, "error");

  const retryAll = async () => {
    for (const d of rows) await api.retryDelivery(d.id);
    toast(`${rows.length} deliveries sent back to the queue`);
    dead.reload();
  };

  return (
    <>
      <PageHeader
        title="Dead letters"
        subtitle="Deliveries that failed every retry. Fix the subscriber, then send them again."
        actions={rows.length > 1 && (
          <ActionButton variant="primary" onClick={retryAll} onError={onError}>Retry all ({rows.length})</ActionButton>
        )}
      />
      <ErrorNote error={dead.error} />
      <section className="card">
        {!dead.data && <SkeletonRows rows={5} cols={5} />}
        {dead.data && rows.length === 0 && (
          <Empty><span className="empty-icon">✓</span>No dead letters. Every delivery got through.</Empty>
        )}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>Delivery</th><th>Event</th><th>Attempts</th><th>Last error</th><th>Created</th><th /></tr></thead>
            <tbody>
              {rows.map((d, i) => (
                <tr key={d.id} className={`${intro ? "row-in" : ""}${leaving.has(d.id) ? " row-leave" : ""}`}
                    style={{ animationDelay: `${Math.min(i, 15) * 30}ms` }}>
                  <td className="mono">#{d.id}</td>
                  <td><button className="link mono" onClick={() => openEvent(d.event_id)}>#{d.event_id}</button></td>
                  <td>{d.attempts}</td>
                  <td className="error-line truncate" title={d.last_error ?? ""}>{d.last_error}</td>
                  <td className="muted">{timeAgo(d.created_at)}</td>
                  <td className="right">
                    <ActionButton small onError={onError} onClick={async () => {
                      await api.retryDelivery(d.id);
                      setLeaving((s) => new Set(s).add(d.id));
                      toast(`Delivery #${d.id} sent back to the queue`);
                      setTimeout(() => dead.reload(), 350);
                    }}>Retry</ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
