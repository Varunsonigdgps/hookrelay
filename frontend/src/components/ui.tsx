import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DeliveryStatus } from "../types";

const STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: "Pending",
  in_progress: "Sending",
  succeeded: "Delivered",
  dead: "Dead",
  cancelled: "Cancelled",
};

/** Status pill. Keyed by status, so it plays a short "pop" whenever the status changes. */
export function StatusBadge({ status }: { status: DeliveryStatus }) {
  return (
    <span key={status} className={`badge badge-${status}`}>
      <i className="badge-dot" aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function ErrorNote({ error }: { error: Error | null }) {
  if (!error) return null;
  return <div className="note note-error">{error.message}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Placeholder rows with a shimmer while a table loads. */
export function SkeletonRows({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="skeleton-table" aria-hidden>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="skeleton-row" style={{ animationDelay: `${r * 60}ms` }}>
          {Array.from({ length: cols }, (_, c) => <span key={c} className="skeleton" />)}
        </div>
      ))}
    </div>
  );
}

/** A number that counts smoothly from its old value to its new one. */
export function AnimatedNumber({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    const start = from.current;
    if (start === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 700);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(start + (value - start) * eased);
      if (p < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      from.current = value;
    };
  }, [value]);

  return (
    <>
      {shown.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
      {suffix}
    </>
  );
}

/** Shows a secret that the API returns only once, with a copy button. */
export function SecretBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the user can still select the text */
    }
  };
  return (
    <div className="note note-secret">
      <div className="secret-label">{label}. Copy it now, it won't be shown again.</div>
      <div className="secret-row">
        <code className="secret">{value}</code>
        <button className={`btn btn-small${copied ? " btn-done" : ""}`} onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/** A button that runs an async action and shows a spinner while it runs. */
export function ActionButton({
  onClick,
  children,
  variant = "secondary",
  small,
  onError,
}: {
  onClick: () => Promise<unknown>;
  children: ReactNode;
  variant?: "primary" | "secondary" | "danger";
  small?: boolean;
  onError?: (e: Error) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`btn btn-${variant}${small ? " btn-small" : ""}${busy ? " btn-busy" : ""}`}
      disabled={busy}
      onClick={async (e) => {
        e.stopPropagation();
        setBusy(true);
        try {
          await onClick();
        } catch (err) {
          onError?.(err as Error);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

/** Small line icons for the navigation. */
export function Icon({ name }: { name: "overview" | "events" | "dead" | "setup" | "send" | "docs" | "out" }) {
  const paths: Record<string, ReactNode> = {
    overview: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
    events: <><path d="M4 6h16M4 12h16M4 18h10" /></>,
    dead: <><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.5v.01" /></>,
    setup: <><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M8.3 11 15.7 7M8.3 13l7.4 4" /></>,
    send: <><path d="M21 3 10 14" /><path d="M21 3 14.5 21l-4.5-7-7-4.5L21 3Z" /></>,
    docs: <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h5" /></>,
    out: <><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></>,
  };
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}
