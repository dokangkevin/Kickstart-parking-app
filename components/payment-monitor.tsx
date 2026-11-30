"use client";
import { useEffect, useState } from "react";

type Data = { events: { event_id: string; event_type: string; status: string; error_message: string | null; created_at: string }[]; holds: { id: string; status: string; payment_amount_cents: number; hold_kind: string; created_at: string }[]; refunds: { id: string; status: string; amount_cents: number; stripe_refund_id: string | null; created_at: string }[] };
const money = (c: number) => `CA$${(Math.abs(c) / 100).toFixed(2)}`;
const when = (s: string) => new Date(s).toLocaleString("en-CA", { dateStyle: "short", timeStyle: "short" });

export function PaymentMonitor() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch("/api/admin/payments", { cache: "no-store" }).then(async (r) => { const p = await r.json(); if (!r.ok) throw new Error(p.error || "Payment monitoring unavailable."); if (alive) setData(p); }).catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Payment monitoring unavailable."); });
    return () => { alive = false; };
  }, []);
  return <section id="payment-monitor" className="dash-section"><div className="dash-section-head"><div><span className="eyebrow">Reconciliation</span><h2>Payment monitoring</h2></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!data && !error && <p>Loading…</p>}
    {data && <div className="table">
      <h3>Failed or stuck webhook events ({data.events.length})</h3>
      {data.events.map(e => <div className="table-row" key={e.event_id}><span><strong>{e.event_type}</strong><small>{e.event_id}</small></span><span>{e.status}</span><span>{e.error_message || "—"}</span><span>{when(e.created_at)}</span></div>)}
      <h3>Failed or expired checkout holds ({data.holds.length})</h3>
      {data.holds.map(h => <div className="table-row" key={h.id}><span><strong>{h.hold_kind}</strong></span><span>{h.status}</span><span>{money(h.payment_amount_cents)}</span><span>{when(h.created_at)}</span></div>)}
      <h3>Refunds needing attention ({data.refunds.length})</h3>
      {data.refunds.map(r => <div className="table-row" key={r.id}><span><strong>{r.stripe_refund_id || r.id}</strong></span><span>{r.status}</span><span>{money(r.amount_cents)}</span><span>{when(r.created_at)}</span></div>)}
      {!data.events.length && !data.holds.length && !data.refunds.length && <p>No payment issues recorded.</p>}
    </div>}
  </section>;
}
