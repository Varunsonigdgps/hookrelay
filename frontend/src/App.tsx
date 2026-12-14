import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, getApiKey, setApiKey } from "./api";
import DeadLetters from "./pages/DeadLetters";
import Events from "./pages/Events";
import Overview from "./pages/Overview";
import SendTest from "./pages/SendTest";
import Setup from "./pages/Setup";

type Page = "overview" | "events" | "dead" | "setup" | "send";

const NAV: { id: Page; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "events", label: "Events" },
  { id: "dead", label: "Dead letters" },
  { id: "setup", label: "Sources & subscribers" },
  { id: "send", label: "Send test webhook" },
];

// The page and the open event live in the URL hash (#events/42), so refresh and back/forward work.
function readHash(): { page: Page; eventId: number | null } {
  const [page, id] = window.location.hash.replace(/^#\/?/, "").split("/");
  const valid = NAV.some((n) => n.id === page) ? (page as Page) : "overview";
  return { page: valid, eventId: valid === "events" && id ? Number(id) || null : null };
}

export default function App() {
  const [route, setRoute] = useState(readHash);
  const [authed, setAuthed] = useState<boolean | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Check the saved API key once on load.
  useEffect(() => {
    if (!getApiKey()) return setAuthed(false);
    api.metrics().then(() => setAuthed(true)).catch(() => setAuthed(false));
  }, []);

  const go = (page: Page, eventId: number | null = null) => {
    window.location.hash = eventId ? `${page}/${eventId}` : page;
  };
  const openEvent = (id: number) => go("events", id);

  if (authed === null) return <div className="center muted">Loading…</div>;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="brand">
          <span className="logo" aria-hidden>↪</span>
          <span>HookRelay</span>
        </div>
        {NAV.map((n) => (
          <a key={n.id} href={`#${n.id}`} className={`nav-item${route.page === n.id ? " active" : ""}`}>
            {n.label}
          </a>
        ))}
        <div className="sidebar-foot">
          <a href="/docs" target="_blank" rel="noreferrer">API docs ↗</a>
          <button className="link" onClick={() => { setApiKey(""); setAuthed(false); }}>Sign out</button>
        </div>
      </nav>
      <main className="content">
        {route.page === "overview" && <Overview openEvent={openEvent} />}
        {route.page === "events" && <Events selected={route.eventId} select={(id) => go("events", id)} />}
        {route.page === "dead" && <DeadLetters openEvent={openEvent} />}
        {route.page === "setup" && <Setup />}
        {route.page === "send" && <SendTest openEvent={openEvent} />}
      </main>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setApiKey(key.trim());
    try {
      await api.metrics();
      onDone();
    } catch (err) {
      setApiKey("");
      setError(err instanceof ApiError && err.status === 401
        ? "That key was not accepted. Check ADMIN_API_KEY in your .env file."
        : "Couldn't reach the HookRelay API. Is it running?");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <div className="brand brand-large"><span className="logo" aria-hidden>↪</span><span>HookRelay</span></div>
        <p className="muted">Enter the admin API key (ADMIN_API_KEY in your .env file).</p>
        <input className="input" type="password" autoFocus placeholder="Admin API key" value={key}
               onChange={(e) => setKey(e.target.value)} />
        {error && <div className="note note-error">{error}</div>}
        <button className="btn btn-primary" type="submit" disabled={busy || !key.trim()}>
          {busy ? "Checking…" : "Open dashboard"}
        </button>
      </form>
    </div>
  );
}
