import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, getApiKey, setApiKey } from "./api";
import { Icon } from "./components/ui";
import DeadLetters from "./pages/DeadLetters";
import Events from "./pages/Events";
import Overview from "./pages/Overview";
import SendTest from "./pages/SendTest";
import Setup from "./pages/Setup";
import { usePolling } from "./hooks";

type Page = "overview" | "events" | "dead" | "setup" | "send";

const NAV: { id: Page; label: string; color: string }[] = [
  { id: "overview", label: "Overview", color: "#a78bfa" },
  { id: "events", label: "Events", color: "#60a5fa" },
  { id: "dead", label: "Dead letters", color: "#fb7185" },
  { id: "setup", label: "Sources & subscribers", color: "#34d399" },
  { id: "send", label: "Send test webhook", color: "#fbbf24" },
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

  if (authed === null) return <div className="center"><span className="spinner spinner-large" /></div>;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const activeIndex = NAV.findIndex((n) => n.id === route.page);

  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="brand">
          <span className="logo" aria-hidden><Icon name="send" /></span>
          <span>HookRelay</span>
        </div>
        <div className="nav-list" style={{ ["--active" as string]: activeIndex, ["--active-color" as string]: NAV[activeIndex].color }}>
          <span className="nav-indicator" aria-hidden />
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} className={`nav-item${route.page === n.id ? " active" : ""}`}
               style={{ ["--c" as string]: n.color }}>
              <span className="nav-icon"><Icon name={n.id} /></span>
              {n.label}
              {n.id === "dead" && <DeadCount />}
            </a>
          ))}
        </div>
        <div className="sidebar-foot">
          <a href="/docs" target="_blank" rel="noreferrer"><Icon name="docs" /> API docs</a>
          <button className="link" onClick={() => { setApiKey(""); setAuthed(false); }}><Icon name="out" /> Sign out</button>
        </div>
      </nav>
      <main className="content">
        {/* Keyed by page, so each page change replays the entrance animation. */}
        <div key={route.page} className="page">
          {route.page === "overview" && <Overview openEvent={openEvent} />}
          {route.page === "events" && <Events selected={route.eventId} select={(id) => go("events", id)} />}
          {route.page === "dead" && <DeadLetters openEvent={openEvent} />}
          {route.page === "setup" && <Setup />}
          {route.page === "send" && <SendTest openEvent={openEvent} />}
        </div>
      </main>
    </div>
  );
}

/** Red count next to "Dead letters" in the sidebar. */
function DeadCount() {
  const { data } = usePolling(api.metrics, 5000);
  const n = data?.deliveries.dead ?? 0;
  if (!n) return null;
  return <span key={n} className="nav-count">{n > 99 ? "99+" : n}</span>;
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
    <div className="center login-bg">
      <div className="orb orb-1" /><div className="orb orb-2" /><div className="orb orb-3" />
      <form className={`card login${error ? " shake" : ""}`} key={error ?? "ok"} onSubmit={submit}>
        <div className="brand brand-large"><span className="logo" aria-hidden><Icon name="send" /></span><span>HookRelay</span></div>
        <p className="muted">Reliable webhook delivery. Enter the admin API key (ADMIN_API_KEY in your .env file).</p>
        <input className="input" type="password" autoFocus placeholder="Admin API key" value={key}
               onChange={(e) => setKey(e.target.value)} />
        {error && <div className="note note-error">{error}</div>}
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy || !key.trim()}>
          {busy && <span className="spinner" aria-hidden />}
          {busy ? "Checking" : "Open dashboard"}
        </button>
      </form>
    </div>
  );
}
