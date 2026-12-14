// Small typed client for the HookRelay API. Every admin call sends the X-API-Key header.
import type {
  Delivery, DeliveryStatus, EventDetail, EventSummary, IngestResult, Metrics, Source, Subscriber,
} from "./types";

const KEY_STORAGE = "hookrelay.apiKey";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function getApiKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function setApiKey(key: string): void {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* storage unavailable: the key just won't be remembered */
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("X-API-Key", getApiKey());
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const detail = data?.detail;
    const message = typeof detail === "string" ? detail : Array.isArray(detail) ? detail[0]?.msg : res.statusText;
    throw new ApiError(res.status, message ?? `HTTP ${res.status}`);
  }
  return data as T;
}

const json = (body: unknown) => JSON.stringify(body);

export const api = {
  metrics: () => request<Metrics>("/metrics"),

  sources: () => request<Source[]>("/sources"),
  createSource: (name: string) => request<Source>("/sources", { method: "POST", body: json({ name }) }),

  subscribers: () => request<Subscriber[]>("/subscribers"),
  createSubscriber: (body: { source: string; url: string; rate_limit_per_sec: number; burst: number }) =>
    request<Subscriber>("/subscribers", { method: "POST", body: json(body) }),
  updateSubscriber: (id: number, body: Partial<Pick<Subscriber, "active" | "rate_limit_per_sec" | "burst">>) =>
    request<Subscriber>(`/subscribers/${id}`, { method: "PATCH", body: json(body) }),

  events: (limit = 50) => request<EventSummary[]>(`/events?limit=${limit}`),
  event: (id: number) => request<EventDetail>(`/events/${id}`),
  replay: (id: number) =>
    request<{ event_id: number; delivery_ids: number[] }>(`/events/${id}/replay`, { method: "POST" }),

  deliveries: (params: { status?: DeliveryStatus; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.status) q.set("status", params.status);
    q.set("limit", String(params.limit ?? 50));
    return request<Delivery[]>(`/deliveries?${q}`);
  },
  retryDelivery: (id: number) => request<Delivery>(`/deliveries/${id}/retry`, { method: "POST" }),

  /** Sends a webhook the way a real sender would: signs the raw body with the source secret. */
  async sendWebhook(source: string, secret: string, body: string, eventId: string): Promise<IngestResult> {
    const res = await fetch(`/hooks/${encodeURIComponent(source)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Signature": await hmacSha256(secret, body),
        ...(eventId ? { "X-Event-Id": eventId } : {}),
      },
      body,
    });
    const data = await res.json();
    if (!res.ok) throw new ApiError(res.status, data?.detail ?? `HTTP ${res.status}`);
    return data;
  },
};

async function hmacSha256(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return "sha256=" + Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}
