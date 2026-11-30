import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// Live effective hourly rate for a published lot; used to re-check the displayed price before a hold.
export async function GET(request: Request) {
  const lotId = new URL(request.url).searchParams.get("lotId") || "";
  if (!lotId) return NextResponse.json({ error: "lotId is required." }, { status: 400 });
  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.from("parking_lots").select("hourly_rate_cents").eq("id", lotId).eq("status", "published").maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Lot unavailable." }, { status: 404 });
    return NextResponse.json({ hourlyRateCents: data.hourly_rate_cents }, { headers: { "cache-control": "no-store" } });
  } catch { return NextResponse.json({ error: "Price unavailable." }, { status: 503 }); }
}
