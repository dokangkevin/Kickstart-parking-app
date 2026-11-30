import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { clampCents, deterministicRecommendation, recommend, STRATEGIES, type PricingInput, type Strategy } from "@/lib/pricing";

const CACHE_MS = 15 * 60 * 1000;
const err = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const dollars = (cents: number) => Number((cents / 100).toFixed(2));
const shape = (r: { cents: number; demand: string; explanation: string; factors: string[]; source: string }, extra: Record<string, unknown> = {}) =>
  ({ recommendedHourlyPrice: dollars(r.cents), recommendedRateCents: r.cents, demandLevel: r.demand, explanation: r.explanation, factors: r.factors, source: r.source, ...extra });

function localClock(timezone: string) {
  let tz = timezone || "America/Vancouver";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "America/Vancouver"; }
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const weekdayName = get("weekday"), hour = Number(get("hour")), minute = Number(get("minute"));
  const weekday = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].indexOf(weekdayName);
  return { weekdayName, weekday, hour, minutes: hour * 60 + minute };
}
const toMinutes = (t: string | null) => { if (!t) return null; const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };

export async function POST(request: Request) {
  try {
    const payload = await request.json().catch(() => ({}));
    if (process.env.NEXT_PUBLIC_DATA_MODE !== "supabase") {
      // Demo mode: stateless, uses the browser-supplied fictional figures only.
      const current = Math.round(Number(payload.currentPrice) * 100), min = Math.round(Number(payload.minPrice) * 100), max = Math.round(Number(payload.maxPrice) * 100);
      const capacity = Math.max(1, Number(payload.capacity) || 1), occupied = Math.max(0, capacity - Number(payload.remainingCapacity ?? capacity));
      if (![current, min, max].every(Number.isFinite) || min <= 0 || max < min) return err("Invalid pricing input.", 400);
      const input: PricingInput = { strategy: "revenue", enabled: true, baseCents: clampCents(current, min, max), currentCents: clampCents(current, min, max), minCents: min, maxCents: max, capacity, occupied, recentBookings: payload.demand === "High" ? capacity * 2 : payload.demand === "Low" ? 0 : 1, lotAgeDays: 30, bookableNow: true };
      return NextResponse.json(shape(deterministicRecommendation(input)));
    }

    const supabase = await getSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return err("Unauthorized", 401);
    const lotId = String(payload.lotId || "");
    if (!lotId) return err("lotId is required.", 400);

    if (payload.action === "accept") {
      const applied = await supabase.rpc("apply_lot_recommendation", { p_lot: lotId });
      if (applied.error) return err(applied.error.message, applied.error.code === "42501" ? 403 : 400);
      return NextResponse.json({ applied: true, appliedRateCents: applied.data });
    }

    const lotResult = await supabase.from("parking_lots").select("id,hourly_rate_cents,min_rate_cents,max_rate_cents,capacity,timezone,created_at,dynamic_pricing_enabled,businesses!inner(owner_id)").eq("id", lotId).maybeSingle();
    const lot = lotResult.data as (Record<string, unknown> & { businesses: { owner_id: string } | { owner_id: string }[] }) | null;
    const owner = Array.isArray(lot?.businesses) ? lot?.businesses[0]?.owner_id : lot?.businesses?.owner_id;
    if (!lot || owner !== user.id) return err("You can only manage pricing for your own listings.", 403);
    const settingsResult = await supabase.from("lot_pricing_settings").select("*").eq("lot_id", lotId).maybeSingle();
    const s = settingsResult.data as Record<string, unknown> | null;
    const strategy = (STRATEGIES.includes(s?.strategy as Strategy) ? s?.strategy : "fixed") as Strategy;
    const current = Number(lot.hourly_rate_cents), min = Number(lot.min_rate_cents), max = Number(lot.max_rate_cents), base = Number(s?.base_rate_cents ?? current);
    const autoApply = Boolean(s?.auto_apply);

    const evaluated = s?.evaluated_at ? new Date(String(s.evaluated_at)).getTime() : 0;
    if (!payload.force && evaluated && Date.now() - evaluated < CACHE_MS && s?.recommended_rate_cents) {
      return NextResponse.json(shape({ cents: Number(s.recommended_rate_cents), demand: String(s.recommendation_demand), explanation: String(s.recommendation_explanation), factors: (s.recommendation_factors as string[]) || [], source: String(s.recommendation_source) }, { cached: true, applied: false }));
    }

    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString(), now = new Date().toISOString();
    const clock = localClock(String(lot.timezone || ""));
    const [recent, active, hours] = await Promise.all([
      supabase.from("reservations").select("id", { count: "exact", head: true }).eq("lot_id", lotId).in("status", ["confirmed", "active", "completed"]).gte("created_at", weekAgo),
      supabase.from("reservations").select("id", { count: "exact", head: true }).eq("lot_id", lotId).in("status", ["confirmed", "active"]).lte("starts_at", now).gt("ends_at", now),
      supabase.from("operating_hours").select("opens_at,closes_at,is_closed").eq("lot_id", lotId).eq("weekday", clock.weekday).maybeSingle(),
    ]);
    // Business operating hours block bookings, so the lot is only bookable outside them.
    const open = toMinutes(hours.data?.opens_at ?? null), close = toMinutes(hours.data?.closes_at ?? null);
    const inBusinessHours = Boolean(hours.data && !hours.data.is_closed && open !== null && close !== null && clock.minutes >= open && clock.minutes < close);
    const input: PricingInput = {
      strategy, enabled: Boolean(lot.dynamic_pricing_enabled), baseCents: base, currentCents: current, minCents: min, maxCents: max,
      capacity: Number(lot.capacity), occupied: active.count || 0, recentBookings: recent.count || 0,
      lotAgeDays: (Date.now() - new Date(String(lot.created_at)).getTime()) / 86400000, bookableNow: !inBusinessHours,
    };
    const result = await recommend(input, clock.weekdayName, clock.hour, { key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL });
    if (result.cents < min || result.cents > max) return err("Recommendation outside business limits.", 500);

    if (strategy === "fixed" || !input.enabled) return NextResponse.json(shape(result, { applied: false, cached: false }));
    const stored = await supabase.rpc("store_lot_recommendation", { p_lot: lotId, p_cents: result.cents, p_demand: result.demand, p_explanation: result.explanation, p_factors: result.factors, p_source: result.source });
    if (stored.error) return err(stored.error.message, 400);
    let applied = false;
    if (autoApply) { const a = await supabase.rpc("apply_lot_recommendation", { p_lot: lotId }); if (a.error) return err(a.error.message, 400); applied = true; }
    return NextResponse.json(shape(result, { applied, cached: false }));
  } catch (error) {
    return err(error instanceof Error ? error.message : "Pricing update failed.", 500);
  }
}
