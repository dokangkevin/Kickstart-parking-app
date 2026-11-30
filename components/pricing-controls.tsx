"use client";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { boundsValid, type Strategy } from "@/lib/pricing";
import type { Lot } from "@/lib/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Settings = { lot_id: string; strategy: Strategy; auto_apply: boolean; base_rate_cents: number; recommended_rate_cents: number | null; recommendation_demand: string | null; recommendation_explanation: string | null; recommendation_source: string | null };
type History = { lot_id: string; price_cents: number; previous_price_cents: number | null; source: string; explanation: string; created_at: string };
const money = (cents: number) => `CA$${(cents / 100).toFixed(2)}`;
const toCents = (v: string) => Math.round(Number(v) * 100);

function LotPricing({ lot, settings, history, reload }: { lot: Lot; settings?: Settings; history: History[]; reload: () => Promise<void> }) {
  const app = useApp();
  const [strategy, setStrategy] = useState<Strategy>(settings?.strategy || "fixed");
  const [auto, setAuto] = useState(settings?.auto_apply || false);
  const [base, setBase] = useState(((settings?.base_rate_cents ?? Math.round(lot.price * 100)) / 100).toFixed(2));
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dynamic = strategy !== "fixed";
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (settings) { setStrategy(settings.strategy); setAuto(settings.auto_apply); setBase((settings.base_rate_cents / 100).toFixed(2)); } }, [settings]);
  // Rate limits live on the lot row (owner-readable); the mapped Lot does not carry them.
  useEffect(() => {
    let alive = true;
    getSupabaseBrowserClient().from("parking_lots").select("min_rate_cents,max_rate_cents").eq("id", lot.id).maybeSingle().then(({ data }: { data: { min_rate_cents: number; max_rate_cents: number } | null }) => {
      if (alive && data) { setMin((data.min_rate_cents / 100).toFixed(2)); setMax((data.max_rate_cents / 100).toFixed(2)); }
    });
    return () => { alive = false; };
  }, [lot.id, lot.price]);

  const call = async (url: string, body: unknown) => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Request failed.");
      await reload(); await app.refresh?.();
      return payload;
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed."); return null; } finally { setBusy(false); }
  };
  const save = async () => {
    const [b, lo, hi] = [toCents(base), toCents(min), toCents(max)];
    if (!boundsValid(lo, b, hi)) { setMessage("Use whole-cent rates with minimum ≤ base ≤ maximum."); return; }
    if (await call("/api/pricing/settings", { lotId: lot.id, enabled: dynamic, strategy, autoApply: auto, baseCents: b, minCents: lo, maxCents: hi })) setMessage("Pricing settings saved.");
  };
  const recalc = async () => { const r = await call("/api/pricing", { lotId: lot.id, force: true }); if (r) setMessage(r.applied ? "Recommendation applied automatically." : "Recommendation updated."); };
  const accept = async () => { if (await call("/api/pricing", { lotId: lot.id, action: "accept" })) setMessage("New rate applied to future reservations only."); };
  const rec = settings?.recommended_rate_cents ? settings : undefined;
  return <article className="pricing-card">
    <div className="pricing-head"><strong>{lot.name}</strong><span>Effective rate <b>{money(Math.round(lot.price * 100))}</b>/hr</span></div>
    <div className="pricing-form">
      <label>Strategy<select value={strategy} onChange={e => setStrategy(e.target.value as Strategy)}><option value="fixed">Fixed (base rate)</option><option value="occupancy">Maximize occupancy</option><option value="revenue">Maximize revenue</option></select></label>
      <label>Base (CA$)<input type="number" step="0.01" min="0" value={base} onChange={e => setBase(e.target.value)} /></label>
      <label>Minimum (CA$)<input type="number" step="0.01" min="0" value={min} onChange={e => setMin(e.target.value)} /></label>
      <label>Maximum (CA$)<input type="number" step="0.01" min="0" value={max} onChange={e => setMax(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={auto} disabled={!dynamic} onChange={e => setAuto(e.target.checked)} />Apply recommendations automatically</label>
    </div>
    <div className="pricing-actions"><button className="button small" disabled={busy || !min || !max} onClick={save}>Save settings</button>{dynamic && <button className="button small" disabled={busy} onClick={recalc}>Get recommendation</button>}</div>
    {rec ? <div className="pricing-rec"><strong>Recommended {money(rec.recommended_rate_cents!)}/hr</strong><span>{rec.recommendation_demand} demand · {rec.recommendation_source}</span><p>{rec.recommendation_explanation}</p><button className="button small" disabled={busy} onClick={accept}>Accept recommendation</button></div> : <p className="pricing-note">{dynamic ? "No pending recommendation." : "Fixed pricing keeps the base rate."}</p>}
    {message && <p className="pricing-note" role="status">{message}</p>}
    {history.length > 0 ? <ul className="pricing-history">{history.slice(0, 5).map(h => <li key={h.created_at + h.price_cents}><span>{new Date(h.created_at).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}</span><b>{h.previous_price_cents ? `${money(h.previous_price_cents)} → ` : ""}{money(h.price_cents)}</b><small>{h.source}</small></li>)}</ul> : <p className="pricing-note">No price changes recorded yet.</p>}
  </article>;
}

export function PricingControls({ lots }: { lots: Lot[] }) {
  const [state, setState] = useState<{ settings: Settings[]; history: History[] }>({ settings: [], history: [] });
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try { const r = await fetch("/api/pricing/settings", { cache: "no-store" }); const p = await r.json(); if (!r.ok) throw new Error(p.error || "Pricing data unavailable."); setState(p); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Pricing data unavailable."); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void reload(); }, [reload]);
  if (!lots.length) return <p className="pricing-note">Publish a listing to manage pricing.</p>;
  return <div className="pricing-controls">{error && <p className="form-error" role="alert">{error}</p>}{lots.map(l => <LotPricing key={l.id} lot={l} settings={state.settings.find(s => s.lot_id === l.id)} history={state.history.filter(h => h.lot_id === l.id)} reload={reload} />)}</div>;
}
