import { useMemo, useState } from "react";
import { api } from "../api";
import { useToast } from "../components/Toast";
import { ActionButton, Empty, ErrorNote, PageHeader, SkeletonRows, StatusBadge } from "../components/ui";
import { dateTime, prettyJson, timeAgo } from "../format";
import { useIntro, usePolling } from "../hooks";

export default function Events({ selected, select }: { selected: number | null; select: (id: number | null) => void }) {
  const events = usePolling(() => api.events(100), 4000);
  const sources = usePolling(api.sources);
  const [filter, setFilter] = useState("");
  const intro = useIntro();

  const sourceName = useMemo(
    () => new Map((sources.data ?? []).map((s) => [s.id, s.name])),
    [sources.data],
  );
  const rows = (events.data ?? []).filter((e) => {
    const q = filter.trim().toLowerCase();
    return !q || e.external_id.toLowerCase().includes(q) || (sourceName.get(e.source_id) ?? "").includes(q)
      || String(e.id) === q;
  });

  return (
    <>
      <PageHeader title="Events" subtitle="Every webhook HookRelay received, newest first. Click one for details." />
      <ErrorNote error={events.error} />
      <div className={`split${selected ? " split-open" : ""}`}>
        <section className="card">
          <input className="input search" placeholder="Filter by event id or source…" value={filter}
                 onChange={(e) => setFilter(e.target.value)} />
          {!events.data && <SkeletonRows rows={10} cols={4} />}
          {events.data && rows.length === 0 && <Empty>No events match. Try a different event id or source.</Empty>}
          {rows.length > 0 && (
            <table>
              <thead><tr><th>ID</th><th>Source</th><th>Event id</th><th>Received</th></tr></thead>
              <tbody>
                {rows.map((e, i) => (
                  <tr key={e.id} className={`clickable${intro ? " row-in" : ""}${e.id === selected ? " selected" : ""}`}
                      style={{ animationDelay: `${Math.min(i, 15) * 25}ms` }}
                      onClick={() => select(e.id)}>
                    <td className="mono">#{e.id}</td>
                    <td>{sourceName.get(e.source_id) ?? e.source_id}</td>
                    <td className="mono truncate">{e.external_id}</td>
                    <td className="muted">{timeAgo(e.received_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {selected && (
          <EventPanel id={selected} sourceName={sourceName} onClose={() => select(null)} />
        )}
      </div>
    </>
  );
}

function EventPanel({ id, sourceName, onClose }: { id: number; sourceName: Map<number, string>; onClose: () => void }) {
  const event = usePolling(() => api.event(id), 2000, [id]);
  const subs = usePolling(api.subscribers);
  const toast = useToast();
  const subUrl = new Map((subs.data ?? []).map((s) => [s.id, s.url]));
  const e = event.data;

  return (
    <aside className="card panel" key={id}>
      <div className="panel-head">
        <h2>Event #{id}</h2>
        <button className="btn btn-small" onClick={onClose} aria-label="Close">Close</button>
      </div>
      <ErrorNote error={event.error} />
      {!e && !event.error && <SkeletonRows rows={5} cols={2} />}
      {e && e.id === id && (
        <>
          <dl className="meta">
            <dt>Source</dt><dd>{sourceName.get(e.source_id) ?? e.source_id}</dd>
            <dt>Event id</dt><dd className="mono">{e.external_id}</dd>
            <dt>Received</dt><dd>{dateTime(e.received_at)}</dd>
          </dl>

          <div className="panel-section">
            <div className="row-between">
              <h3>Deliveries</h3>
              <ActionButton small variant="primary" onError={(err) => toast(err.message, "error")} onClick={async () => {
                const r = await api.replay(id);
                toast(`Event #${id} replayed to ${r.delivery_ids.length} subscriber(s)`);
                event.reload();
              }}>
                Replay event
              </ActionButton>
            </div>
            {e.deliveries.length === 0 && <Empty>No subscribers were active for this source.</Empty>}
            {e.deliveries.map((d, i) => (
              <div key={d.id} className={`delivery delivery-${d.status}`} style={{ animationDelay: `${i * 60}ms` }}>
                <div className="row-between">
                  <span className="mono">#{d.id} → {subUrl.get(d.subscriber_id) ?? `subscriber ${d.subscriber_id}`}</span>
                  <StatusBadge status={d.status} />
                </div>
                <div className="muted small">
                  {d.attempts} attempt{d.attempts === 1 ? "" : "s"}
                  {d.latency_ms != null && ` · ${d.latency_ms} ms`}
                  {d.delivered_at && ` · delivered ${timeAgo(d.delivered_at)}`}
                  {d.status === "pending" && d.attempts > 0 && ` · next try ${timeAgo(d.next_attempt_at).replace(" ago", "")}`}
                </div>
                <Attempts n={d.attempts} status={d.status} />
                {d.last_error && <div className="error-line">{d.last_error}</div>}
              </div>
            ))}
          </div>

          <div className="panel-section">
            <h3>Payload</h3>
            <pre className="code">{prettyJson(e.body)}</pre>
          </div>
        </>
      )}
    </aside>
  );
}

/** One dot per attempt: red for failed tries, then the final outcome's color. */
function Attempts({ n, status }: { n: number; status: string }) {
  if (n === 0) return null;
  return (
    <div className="attempts" aria-label={`${n} attempts`}>
      {Array.from({ length: n }, (_, i) => {
        const last = i === n - 1;
        const cls = !last ? "fail" : status === "succeeded" ? "ok" : status === "dead" ? "dead" : "fail";
        return <i key={i} className={`attempt attempt-${cls}`} style={{ animationDelay: `${i * 90}ms` }} />;
      })}
    </div>
  );
}
