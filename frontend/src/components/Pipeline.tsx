import { useEffect, useRef, useState } from "react";
import type { Metrics } from "../types";

/**
 * Live picture of traffic: senders → HookRelay → subscribers.
 * Each time the metrics refresh, the change since last time becomes moving dots:
 *   violet  = new events arriving
 *   green   = deliveries that succeeded
 *   amber   = deliveries waiting to retry (they bounce back)
 *   red     = deliveries that went to the dead-letter queue
 */
interface Particle {
  id: number;
  lane: "in" | "out";
  kind: "in" | "ok" | "retry" | "dead";
  start: number; // ms timestamp
  dur: number;
  y: number; // small vertical offset so dots don't overlap
}

const W = 1000, MID = 90;
const X = { sender: 150, relay: 500, sub: 850 };
const NODE_R = 44;
const MAX_PER_KIND = 18;
const COLORS = { in: "#8b5cf6", ok: "#10b981", retry: "#f59e0b", dead: "#f43f5e" };

export default function Pipeline({ metrics, sources, subscribers }: {
  metrics: Metrics | null; sources: number; subscribers: number;
}) {
  const [, setFrame] = useState(0);
  const particles = useRef<Particle[]>([]);
  const prev = useRef<Metrics | null>(null);
  const nextId = useRef(0);
  const [pulse, setPulse] = useState({ relay: 0, sub: 0, dead: 0 });
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Turn metric changes into particles, spread over the next ~2.5 seconds.
  useEffect(() => {
    if (!metrics) return;
    const before = prev.current;
    prev.current = metrics;
    if (!before || reduced) return;

    const now = performance.now();
    const spawn = (kind: Particle["kind"], count: number) => {
      const n = Math.min(MAX_PER_KIND, Math.max(0, count));
      for (let i = 0; i < n; i++) {
        particles.current.push({
          id: nextId.current++,
          lane: kind === "in" ? "in" : "out",
          kind,
          start: now + (kind === "in" ? 0 : 500) + Math.random() * 2200,
          dur: 1100 + Math.random() * 500,
          y: (Math.random() - 0.5) * 22,
        });
      }
    };
    spawn("in", metrics.events_total - before.events_total);
    spawn("ok", metrics.deliveries.succeeded - before.deliveries.succeeded);
    spawn("dead", metrics.deliveries.dead - before.deliveries.dead);
    spawn("retry", Math.min(6, metrics.queue.scheduled_retries));
  }, [metrics, reduced]);

  // Animation loop: runs only while there are particles to draw.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const alive: Particle[] = [];
      let hitRelay = 0, hitSub = 0, hitDead = 0;
      for (const p of particles.current) {
        if (now < p.start + p.dur) alive.push(p);
        else if (p.lane === "in") hitRelay++;
        else if (p.kind === "ok") hitSub++;
        else if (p.kind === "dead") hitDead++;
      }
      particles.current = alive;
      if (hitRelay || hitSub || hitDead) {
        setPulse((s) => ({ relay: s.relay + hitRelay, sub: s.sub + hitSub, dead: s.dead + hitDead }));
      }
      setFrame((f) => f + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const now = performance.now();
  const busy = particles.current.some((p) => now >= p.start);
  const m = metrics;

  return (
    <div className="pipeline">
      <svg viewBox={`0 0 ${W} 190`} role="img"
           aria-label={`Traffic flow: ${m?.events_total ?? 0} events from ${sources} sources to ${subscribers} subscribers`}>
        <defs>
          <linearGradient id="lane-in" x1="0" x2="1"><stop offset="0" stopColor="#8b5cf6" /><stop offset="1" stopColor="#6366f1" /></linearGradient>
          <linearGradient id="lane-out" x1="0" x2="1"><stop offset="0" stopColor="#6366f1" /><stop offset="1" stopColor="#10b981" /></linearGradient>
          <radialGradient id="relay-glow"><stop offset="0" stopColor="#818cf8" stopOpacity="0.45" /><stop offset="1" stopColor="#818cf8" stopOpacity="0" /></radialGradient>
        </defs>

        {/* lanes */}
        <line x1={X.sender + NODE_R} y1={MID} x2={X.relay - NODE_R} y2={MID} className="lane" stroke="url(#lane-in)" />
        <line x1={X.relay + NODE_R} y1={MID} x2={X.sub - NODE_R} y2={MID} className="lane" stroke="url(#lane-out)" />
        <line x1={X.sender + NODE_R} y1={MID} x2={X.relay - NODE_R} y2={MID} className="lane-flow" />
        <line x1={X.relay + NODE_R} y1={MID} x2={X.sub - NODE_R} y2={MID} className="lane-flow" />

        {/* particles */}
        {particles.current.map((p) => {
          const t = (now - p.start) / p.dur;
          if (t < 0 || t > 1) return null;
          const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          let x: number;
          if (p.lane === "in") x = X.sender + NODE_R + (X.relay - X.sender - 2 * NODE_R) * e;
          else if (p.kind === "retry") {
            // goes out, bounces off the subscriber, comes back to the queue
            const span = X.sub - X.relay - 2 * NODE_R;
            x = X.relay + NODE_R + span * (e < 0.6 ? e / 0.6 : 1 - (e - 0.6) / 0.4) * 0.85;
          } else x = X.relay + NODE_R + (X.sub - X.relay - 2 * NODE_R) * e;
          const fade = Math.min(1, t * 6, (1 - t) * 6);
          return (
            <g key={p.id} opacity={fade}>
              <circle cx={x} cy={MID + p.y} r={9} fill={COLORS[p.kind]} opacity={0.18} />
              <circle cx={x} cy={MID + p.y} r={4.5} fill={COLORS[p.kind]} />
            </g>
          );
        })}

        {/* nodes */}
        <Node x={X.sender} label="Senders" sub={`${sources} source${sources === 1 ? "" : "s"}`} tone="violet" />
        <g>
          <circle cx={X.relay} cy={MID} r={NODE_R + 26} fill="url(#relay-glow)" className={busy ? "glow on" : "glow"} />
          <Node x={X.relay} label="HookRelay"
                sub={m ? `${m.queue.ready} queued · ${m.queue.scheduled_retries} retrying` : "–"}
                tone="indigo" pulseKey={pulse.relay} />
        </g>
        <Node x={X.sub} label="Subscribers" sub={`${subscribers} active`} tone="emerald"
              pulseKey={pulse.sub} alertKey={pulse.dead} />
      </svg>
      <div className="pipeline-legend">
        <span><i style={{ background: COLORS.in }} />New event</span>
        <span><i style={{ background: COLORS.ok }} />Delivered</span>
        <span><i style={{ background: COLORS.retry }} />Retrying</span>
        <span><i style={{ background: COLORS.dead }} />Dead letter</span>
        {!busy && <span className="muted idle">Waiting for traffic. Send a test webhook to watch it flow.</span>}
      </div>
    </div>
  );
}

function Node({ x, label, sub, tone, pulseKey = 0, alertKey = 0 }: {
  x: number; label: string; sub: string; tone: "violet" | "indigo" | "emerald"; pulseKey?: number; alertKey?: number;
}) {
  return (
    <g className={`node-group node-group-${tone}`}>
      <title>{`${label}: ${sub}`}</title>
      {/* invisible hit area so hovering anywhere on the node or its label works */}
      <rect x={x - 80} y={MID - NODE_R - 10} width={160} height={NODE_R * 2 + 70} fill="transparent" />
      {pulseKey > 0 && <circle key={`p${pulseKey}`} cx={x} cy={MID} r={NODE_R} className={`ripple ripple-${tone}`} />}
      {alertKey > 0 && <circle key={`a${alertKey}`} cx={x} cy={MID} r={NODE_R} className="ripple ripple-rose" />}
      {/* the circle and icon grow together around the node's centre on hover */}
      <g className="node-scale" style={{ transformOrigin: `${x}px ${MID}px` }}>
        <circle cx={x} cy={MID} r={NODE_R + 12} className={`node-halo node-${tone}`} />
        <circle cx={x} cy={MID} r={NODE_R} className={`node node-${tone}`} />
        <NodeIcon x={x} tone={tone} />
      </g>
      <text x={x} y={MID + NODE_R + 26} textAnchor="middle" className="node-label">{label}</text>
      <text x={x} y={MID + NODE_R + 44} textAnchor="middle" className="node-sub">{sub}</text>
    </g>
  );
}

function NodeIcon({ x, tone }: { x: number; tone: string }) {
  const t = `translate(${x - 14} ${MID - 14}) scale(1.17)`;
  const common = { fill: "none", stroke: "#fff", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (tone === "violet") return <g transform={t} {...common}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></g>;
  if (tone === "indigo") return <g transform={t} {...common}><path d="M4 12h10m0 0-4-4m4 4-4 4" /><path d="M17 5h3v14h-3" /></g>;
  return <g transform={t} {...common}><rect x="4" y="4" width="16" height="6" rx="1.5" /><rect x="4" y="14" width="16" height="6" rx="1.5" /><path d="M8 7h.01M8 17h.01" /></g>;
}
