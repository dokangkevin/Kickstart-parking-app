import { NextResponse } from "next/server";
import { PaymentReceipt, signReceipt } from "@/lib/payments";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const cache = new Map<string, { receipt: PaymentReceipt; signature: string }>();

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DATA_MODE === "supabase") return NextResponse.json({ error: "Simulated payments are disabled in connected mode." }, { status: 410 });
  const body = await request.json().catch(() => ({}));
  const amountCents = Number(body.amountCents);
  const idempotencyKey = String(body.idempotencyKey || "");
  if (!idempotencyKey || !Number.isInteger(amountCents) || amountCents <= 0) return NextResponse.json({ error: "A valid idempotency key and integer-cent amount are required." }, { status: 400 });
  const existing = cache.get(idempotencyKey);
  if (existing) return NextResponse.json(existing);
  const receipt: PaymentReceipt = { id: `sim_${crypto.randomUUID()}`, idempotencyKey, amountCents, status: body.simulateDecline ? "declined" : "succeeded", createdAt: new Date().toISOString() };
  const result = { receipt, signature: signReceipt(receipt) };
  cache.set(idempotencyKey, result);
  if(receipt.status==="declined"&&process.env.NEXT_PUBLIC_DATA_MODE==="supabase"){
    const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();if(user)await supabase.from("simulated_payments").insert({user_id:user.id,kind:"payment",status:"declined",amount_cents:amountCents,provider_id:receipt.id,idempotency_key:idempotencyKey});
  }
  return NextResponse.json(result);
}
