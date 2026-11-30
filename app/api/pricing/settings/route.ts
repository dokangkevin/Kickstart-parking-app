import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { boundsValid, STRATEGIES, type Strategy } from "@/lib/pricing";

const err = (message: string, status: number) => NextResponse.json({ error: message }, { status });

// Owner-only view of pricing settings, pending recommendations and recent history (RLS enforced).
export async function GET() {
  if (process.env.NEXT_PUBLIC_DATA_MODE !== "supabase") return err("Connected mode only.", 404);
  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return err("Unauthorized", 401);
  const [settings, history] = await Promise.all([
    supabase.from("lot_pricing_settings").select("lot_id,strategy,auto_apply,base_rate_cents,recommended_rate_cents,recommendation_demand,recommendation_explanation,recommendation_source,recommended_at"),
    supabase.from("pricing_history").select("lot_id,price_cents,previous_price_cents,demand_level,explanation,source,created_at").order("created_at", { ascending: false }).limit(200),
  ]);
  if (settings.error) return err(settings.error.message, 400);
  if (history.error) return err(history.error.message, 400);
  return NextResponse.json({ settings: settings.data, history: history.data });
}

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DATA_MODE !== "supabase") return err("Connected mode only.", 404);
  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return err("Unauthorized", 401);
  const b = await request.json().catch(() => null);
  if (!b || typeof b.lotId !== "string" || !STRATEGIES.includes(b.strategy as Strategy)) return err("Invalid pricing settings.", 400);
  const [base, min, max] = [b.baseCents, b.minCents, b.maxCents];
  if (!boundsValid(min, base, max)) return err("Rates must be whole cents with minimum ≤ base ≤ maximum.", 400);
  const { error } = await supabase.rpc("set_lot_pricing", { p_lot: b.lotId, p_enabled: Boolean(b.enabled), p_strategy: b.strategy, p_auto: Boolean(b.autoApply), p_base: base, p_min: min, p_max: max });
  if (error) return err(error.message, error.code === "42501" ? 403 : 400);
  return NextResponse.json({ ok: true });
}
