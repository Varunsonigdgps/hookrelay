import { useMemo, useState, type FormEvent } from "react";
import { api } from "../api";
import { useToast } from "../components/Toast";
import { Empty, ErrorNote, PageHeader, SecretBox } from "../components/ui";
import { timeAgo } from "../format";
import { usePolling } from "../hooks";

/** Sources (who sends us webhooks) and subscribers (where we deliver them). */
export default function Setup() {
  const sources = usePolling(api.sources);
  const subs = usePolling(api.subscribers);
  const [error, setError] = useState<Error | null>(null);
  const toast = useToast();
  const [newSecret, setNewSecret] = useState<{ label: string; value: string } | null>(null);

  const [sourceName, setSourceName] = useState("");
  const [subForm, setSubForm] = useState({ source: "", url: "", rate: "10", burst: "20" });

  const nameById = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s.name])), [sources.data]);

  const addSource = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const s = await api.createSource(sourceName.trim());
      setNewSecret({ label: `Signing secret for source "${s.name}"`, value: s.secret! });
      setSourceName("");
      toast(`Source "${s.name}" created`);
      sources.reload();
    } catch (err) {
      setError(err as Error);
    }
  };

  const addSubscriber = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const s = await api.createSubscriber({
        source: subForm.source || sources.data?.[0]?.name || "",
        url: subForm.url.trim(),
        rate_limit_per_sec: Number(subForm.rate),
        burst: Number(subForm.burst),
      });
      setNewSecret({ label: `Verification secret for ${s.url}`, value: s.secret! });
      setSubForm({ ...subForm, url: "" });
      toast("Subscriber added");
      subs.reload();
    } catch (err) {
      setError(err as Error);
    }
  };

  return (
    <>
      <PageHeader title="Sources & subscribers"
                  subtitle="A source is a system that sends webhooks. Its subscribers are the URLs we deliver them to." />
      <ErrorNote error={error ?? sources.error ?? subs.error} />
      {newSecret && <SecretBox key={newSecret.value} label={newSecret.label} value={newSecret.value} />}

      <div className="grid-2">
        <section className="card">
          <h2>Sources</h2>
          <form className="inline-form" onSubmit={addSource}>
            <input className="input" placeholder="e.g. razorpay" value={sourceName} required
                   pattern="[a-z0-9_\-]+" title="lowercase letters, numbers, - and _"
                   onChange={(e) => setSourceName(e.target.value.toLowerCase())} />
            <button className="btn btn-primary" type="submit">Add source</button>
          </form>
          {sources.data?.length === 0 && <Empty>No sources yet.</Empty>}
          {!!sources.data?.length && (
            <table>
              <thead><tr><th>Name</th><th>Webhook URL</th><th>Created</th></tr></thead>
              <tbody>
                {sources.data.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong></td>
                    <td className="mono small">/hooks/{s.name}</td>
                    <td className="muted">{timeAgo(s.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card">
          <h2>Add a subscriber</h2>
          <form className="stack-form" onSubmit={addSubscriber}>
            <label>Source
              <select className="input" value={subForm.source || sources.data?.[0]?.name || ""}
                      onChange={(e) => setSubForm({ ...subForm, source: e.target.value })}>
                {(sources.data ?? []).map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </label>
            <label>Delivery URL
              <input className="input" type="url" required placeholder="http://receiver:9000/hook"
                     value={subForm.url} onChange={(e) => setSubForm({ ...subForm, url: e.target.value })} />
            </label>
            <div className="grid-2 tight">
              <label>Rate limit (per sec)
                <input className="input" type="number" min="0.1" step="0.1" value={subForm.rate}
                       onChange={(e) => setSubForm({ ...subForm, rate: e.target.value })} />
              </label>
              <label>Burst
                <input className="input" type="number" min="1" value={subForm.burst}
                       onChange={(e) => setSubForm({ ...subForm, burst: e.target.value })} />
              </label>
            </div>
            <button className="btn btn-primary" type="submit" disabled={!sources.data?.length}>Add subscriber</button>
          </form>
        </section>
      </div>

      <section className="card">
        <h2>Subscribers</h2>
        {subs.data?.length === 0 && <Empty>No subscribers yet.</Empty>}
        {!!subs.data?.length && (
          <table>
            <thead><tr><th>ID</th><th>Source</th><th>URL</th><th>Rate limit</th><th>Status</th><th className="right">Active</th></tr></thead>
            <tbody>
              {subs.data.map((s) => (
                <tr key={s.id} className={s.active ? "" : "dimmed"}>
                  <td className="mono">#{s.id}</td>
                  <td>{nameById.get(s.source_id) ?? s.source_id}</td>
                  <td className="mono truncate" title={s.url}>{s.url}</td>
                  <td>{s.rate_limit_per_sec}/s, burst {s.burst}</td>
                  <td>{s.active ? <span className="badge badge-succeeded">Active</span>
                                : <span className="badge badge-cancelled">Paused</span>}</td>
                  <td className="right">
                    <Toggle on={s.active} label={s.active ? `Pause subscriber ${s.id}` : `Resume subscriber ${s.id}`}
                            onChange={async () => {
                              try {
                                await api.updateSubscriber(s.id, { active: !s.active });
                                toast(s.active ? `Subscriber #${s.id} paused` : `Subscriber #${s.id} resumed`, "info");
                                subs.reload();
                              } catch (err) { setError(err as Error); }
                            }} />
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

function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label}
            className={`toggle${on ? " on" : ""}`} onClick={onChange}>
      <span className="knob" />
    </button>
  );
}
