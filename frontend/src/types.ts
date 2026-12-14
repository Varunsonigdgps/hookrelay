// Shapes returned by the HookRelay API (see app/schemas.py).

export type DeliveryStatus = "pending" | "in_progress" | "succeeded" | "dead" | "cancelled";

export interface Source {
  id: number;
  name: string;
  created_at: string;
  secret?: string; // only returned once, when the source is created
}

export interface Subscriber {
  id: number;
  source_id: number;
  url: string;
  active: boolean;
  rate_limit_per_sec: number;
  burst: number;
  created_at: string;
  secret?: string; // only returned once, when the subscriber is created
}

export interface Delivery {
  id: number;
  event_id: number;
  subscriber_id: number;
  status: DeliveryStatus;
  attempts: number;
  next_attempt_at: string;
  last_status_code: number | null;
  last_error: string | null;
  latency_ms: number | null;
  created_at: string;
  delivered_at: string | null;
}

export interface EventSummary {
  id: number;
  source_id: number;
  external_id: string;
  content_type: string;
  received_at: string;
}

export interface EventDetail extends EventSummary {
  body: string;
  deliveries: Delivery[];
}

export interface Metrics {
  events_total: number;
  deliveries: Record<DeliveryStatus, number>;
  avg_delivery_latency_ms: number | null;
  queue: { ready: number; scheduled_retries: number };
}

export interface IngestResult {
  status: "accepted" | "duplicate";
  event_id: number;
  deliveries: number;
}
