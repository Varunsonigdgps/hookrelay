// The API returns UTC timestamps without a "Z", so we add it before parsing.
export function parseUtc(ts: string | null | undefined): Date | null {
  if (!ts) return null;
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(ts) ? ts : ts + "Z");
}

export function timeAgo(ts: string | null | undefined): string {
  const d = parseUtc(ts);
  if (!d) return "–";
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return d.toLocaleDateString();
}

export function dateTime(ts: string | null | undefined): string {
  const d = parseUtc(ts);
  return d ? d.toLocaleString() : "–";
}

export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString();
