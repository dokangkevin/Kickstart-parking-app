"use client";
import { useCallback, useEffect, useMemo, useState } from "react";

type Metrics = { drivers: number; businesses: number; pending: number; published: number; confirmed: number; completed: number; openSupport: number; grossCents: number; refundedCents: number; commissionCents: number; outstandingCents: number; failedRefunds: number };
type Account = { id: string; email: string | null; first_name: string | null; last_name: string | null; role: string; account_status: string; created_at: string };
type Lot = { id: string; name: string; status: string; address: string; businesses: { legal_name: string; public_name: string | null } | { legal_name: string; public_name: string | null }[] | null };
type Resv = { id: string; reference: string; status: string; payment_status: string; starts_at: string; gross_cents: number; remaining_cents: number; refunded_cents: number };
type Msg = { id: string; body: string; is_admin: boolean; created_at: string };
type Report = { id: string; type: string; description: string; status: string; created_at: string; profiles: { email: string | null } | { email: string | null }[] | null; support_messages: Msg[] };
type Data = { metrics: Metrics; accounts: Account[]; lots: Lot[]; reservations: Resv[]; support: Report[] };
type Pending = { title: string; run: (reason: string) => Promise<void> };

const money = (c: number) => `CA$${(c / 100).toFixed(2)}`;
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
const name = (a: Account) => [a.first_name, a.last_name].filter(Boolean).join(" ") || a.email || a.id.slice(0, 8);

export function AdminConsole() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [resvStatus, setResvStatus] = useState("all");
  const [pending, setPending] = useState<Pending>();
  const [reason, setReason] = useState("");
  const [reply, setReply] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await fetch("/api/admin/overview", { cache: "no-store" }); const p = await r.json(); if (!r.ok) throw new Error(p.error || "Admin data unavailable."); setData(p); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Admin data unavailable."); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true); setError("");
    try { const r = await fetch("/api/admin/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const p = await r.json(); if (!r.ok) throw new Error(p.error || "Action failed."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Action failed."); } finally { setBusy(false); }
  };
  const confirm = async () => { if (!pending || reason.trim().length < 5) return; await pending.run(reason.trim()); setPending(undefined); setReason(""); };

  const needle = q.trim().toLowerCase();
  const accounts = useMemo(() => (data?.accounts || []).filter(a => (role === "all" || a.role === role) && (status === "all" || a.account_status === status) && (!needle || `${name(a)} ${a.email || ""}`.toLowerCase().includes(needle))), [data, role, status, needle]);
  const lots = useMemo(() => (data?.lots || []).filter(l => !needle || `${l.name} ${l.address} ${one(l.businesses)?.legal_name || ""} ${one(l.businesses)?.public_name || ""}`.toLowerCase().includes(needle)), [data, needle]);
  const reservations = (data?.reservations || []).filter(r => resvStatus === "all" || r.status === resvStatus);

  if (error && !data) return <p className="form-error" role="alert">{error}</p>;
  if (!data) return <p>Loading administrator data…</p>;
  const m = data.metrics;
  const tile = (label: string, value: string | number, note?: string) => <article key={label}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</article>;
  return <>
    {error && <p className="form-error" role="alert">{error}</p>}
    <section className="dash-section"><div className="dash-section-head"><div><span className="eyebrow">Live database records</span><h2>Platform metrics</h2></div></div>
      <div className="metric-grid">
        {tile("Registered drivers", m.drivers)}{tile("Registered businesses", m.businesses)}{tile("Pending verification", m.pending)}{tile("Published listings", m.published)}
        {tile("Confirmed / active reservations", m.confirmed)}{tile("Completed reservations", m.completed)}{tile("Open support requests", m.openSupport)}
        {tile("Sandbox gross recorded", money(m.grossCents), "Stripe test payments only — not real money")}{tile("Vacante commission (net of refunds)", money(m.commissionCents), "sandbox")}{tile("Sandbox refunds", money(m.refundedCents))}{tile("Outstanding balances", money(m.outstandingCents), "unpaid, not counted as revenue")}{tile("Failed refunds", m.failedRefunds, m.failedRefunds ? "needs reconciliation" : "none")}
      </div>
      {!m.drivers && !m.businesses && <p>No records yet.</p>}
    </section>

    <section className="dash-section"><div className="dash-section-head"><div><span className="eyebrow">Directory</span><h2>Accounts and listings</h2></div></div>
      <div className="pricing-form">
        <label>Search<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, email, business or address" /></label>
        <label>Role<select value={role} onChange={e => setRole(e.target.value)}><option value="all">All</option><option value="driver">Drivers</option><option value="business">Businesses</option></select></label>
        <label>Status<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">All</option><option value="active">Active</option><option value="suspended">Suspended</option></select></label>
      </div>
      <div className="table"><div className="table-row head"><span>Account</span><span>Role</span><span>Status</span><span>Action</span></div>
        {!accounts.length && <p>No matching accounts.</p>}
        {accounts.map(a => <div className="table-row" key={a.id}><span><strong>{name(a)}</strong><small>{a.email}</small></span><span>{a.role}</span><span>{a.account_status}</span>
          <span><button className="button small" disabled={busy} onClick={() => { const next = a.account_status === "active" ? "suspended" : "active"; setPending({ title: `${next === "suspended" ? "Suspend" : "Reactivate"} ${name(a)}`, run: r => act({ action: "account_status", userId: a.id, status: next, reason: r }) }); }}>{a.account_status === "active" ? "Suspend" : "Reactivate"}</button></span></div>)}
      </div>
      <h3>Parking listings</h3>
      <div className="table"><div className="table-row head"><span>Listing</span><span>Business</span><span>Status</span><span>Action</span></div>
        {!lots.length && <p>No matching listings.</p>}
        {lots.map(l => <div className="table-row" key={l.id}><span><strong>{l.name}</strong><small>{l.address}</small></span><span>{one(l.businesses)?.public_name || one(l.businesses)?.legal_name || "—"}</span><span>{l.status}</span>
          <span>{["published", "verified"].includes(l.status) && <>
            {l.status === "published" && <button className="button small" disabled={busy} onClick={() => setPending({ title: `Unpublish ${l.name}`, run: r => act({ action: "listing", lotId: l.id, decision: "unpublished", reason: r }) })}>Unpublish</button>}
            <button className="button small" disabled={busy} onClick={() => setPending({ title: `Suspend ${l.name}`, run: r => act({ action: "listing", lotId: l.id, decision: "suspended", reason: r }) })}>Suspend</button></>}</span></div>)}
      </div>
    </section>

    <section className="dash-section"><div className="dash-section-head"><div><span className="eyebrow">Monitoring</span><h2>Reservations</h2></div>
      <select aria-label="Reservation status" value={resvStatus} onChange={e => setResvStatus(e.target.value)}><option value="all">All statuses</option>{["confirmed", "active", "completed", "cancelled", "pending", "no_show"].map(s => <option key={s}>{s}</option>)}</select></div>
      <div className="table"><div className="table-row head"><span>Reference</span><span>Status</span><span>Payment</span><span>Total / balance / refunded</span></div>
        {!reservations.length && <p>No reservations match.</p>}
        {reservations.map(r => <div className="table-row" key={r.id}><span><strong>{r.reference}</strong><small>{new Date(r.starts_at).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}</small></span><span>{r.status}</span><span>{r.payment_status}</span><span>{money(r.gross_cents)} / {money(r.remaining_cents)} / {money(r.refunded_cents || 0)}</span></div>)}
      </div>
    </section>

    <section className="dash-section"><div className="dash-section-head"><div><span className="eyebrow">Customer support</span><h2>Support requests</h2></div></div>
      {!data.support.length && <p>No support requests.</p>}
      <div className="report-list">{data.support.map(r => <article key={r.id}><div>
        <strong>{r.type}</strong><small> · {one(r.profiles)?.email || "unknown"}</small><p>{r.description}</p>
        {[...r.support_messages].sort((a, b) => a.created_at.localeCompare(b.created_at)).map(msg => <p key={msg.id}><b>{msg.is_admin ? "Support" : "User"}:</b> {msg.body}</p>)}
        <div><input className="input" aria-label="Reply" placeholder="Reply to user" value={reply[r.id] || ""} onChange={e => setReply(x => ({ ...x, [r.id]: e.target.value }))} /><button className="button small" disabled={busy || !(reply[r.id] || "").trim()} onClick={async () => { await act({ action: "support_reply", reportId: r.id, message: reply[r.id] }); setReply(x => ({ ...x, [r.id]: "" })); }}>Send reply</button></div>
      </div><select aria-label="Request status" value={r.status} onChange={e => act({ action: "support_status", reportId: r.id, status: e.target.value })}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option>{r.status === "closed" && <option value="closed" disabled>Closed</option>}</select></article>)}</div>
    </section>

    {pending && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={pending.title} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "grid", placeItems: "center", zIndex: 100 }}>
      <div className="pricing-card" style={{ width: "min(440px,92vw)" }}><h3>{pending.title}</h3><p>This action is recorded with your administrator account. A reason is required.</p>
        <textarea className="input" aria-label="Reason" placeholder="Reason (min 5 characters)" value={reason} onChange={e => setReason(e.target.value)} />
        <div className="pricing-actions"><button className="button small" disabled={busy || reason.trim().length < 5} onClick={confirm}>Confirm</button><button className="button small" onClick={() => { setPending(undefined); setReason(""); }}>Cancel</button></div></div></div>}
  </>;
}
