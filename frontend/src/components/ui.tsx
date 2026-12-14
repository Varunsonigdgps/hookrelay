import { useState, type ReactNode } from "react";
import type { DeliveryStatus } from "../types";

const STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: "Pending",
  in_progress: "Sending",
  succeeded: "Delivered",
  dead: "Dead",
  cancelled: "Cancelled",
};

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status] ?? status}</span>;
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
    <div className="note note-success">
      <div className="secret-label">{label}. Copy it now, it won't be shown again.</div>
      <div className="secret-row">
        <code className="secret">{value}</code>
        <button className="btn btn-small" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/** A button that runs an async action, shows a busy state and reports errors through onError. */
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
      className={`btn btn-${variant}${small ? " btn-small" : ""}`}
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
      {busy ? "Working…" : children}
    </button>
  );
}
