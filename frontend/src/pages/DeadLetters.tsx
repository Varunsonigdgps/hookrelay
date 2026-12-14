import { useState } from "react";
import { api } from "../api";
import { ActionButton, Empty, ErrorNote, PageHeader } from "../components/ui";
import { timeAgo } from "../format";
import { usePolling } from "../hooks";

export default function DeadLetters({ openEvent }: { openEvent: (id: number) => void }) {
  const dead = usePolling(() => api.deliveries({ status: "dead", limit: 200 }), 4000);
  const [error, setError] = useState<Error | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const rows = dead.data ?? [];

  const retryAll = async () => {
    for (const d of rows) await api.retryDelivery(d.id);
    setMessage(`${rows.length} delivery(s) sent back to the queue.`);
    dead.reload();
  };

  return (
    <>
      <PageHeader
        title="Dead letters"
        subtitle="Deliveries that failed every retry. Fix the subscriber, then send them again."
        actions={rows.length > 1 && (
          <ActionButton variant="primary" onClick={retryAll} onError={setError}>Retry all ({rows.length})</ActionButton>
        )}
      />
      <ErrorNote error={dead.error ?? error} />
      {message && <div className="note note-success">{message}</div>}
      <section className="card">
        {dead.data && rows.length === 0 && <Empty>No dead letters. Every delivery got through.</Empty>}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>Delivery</th><th>Event</th><th>Attempts</th><th>Last error</th><th>Created</th><th /></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td className="mono">#{d.id}</td>
                  <td><button className="link mono" onClick={() => openEvent(d.event_id)}>#{d.event_id}</button></td>
                  <td>{d.attempts}</td>
                  <td className="error-line truncate" title={d.last_error ?? ""}>{d.last_error}</td>
                  <td className="muted">{timeAgo(d.created_at)}</td>
                  <td className="right">
                    <ActionButton small onError={setError} onClick={async () => {
                      await api.retryDelivery(d.id);
                      setMessage(`Delivery #${d.id} sent back to the queue.`);
                      dead.reload();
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
