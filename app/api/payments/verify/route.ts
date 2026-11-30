import { NextResponse } from "next/server";
import { PaymentReceipt, verifyReceipt } from "@/lib/payments";

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DATA_MODE === "supabase") return NextResponse.json({ error: "Simulated payments are disabled in connected mode." }, { status: 410 });
  const body = await request.json().catch(() => ({}));
  const verified = verifyReceipt(body.receipt as PaymentReceipt, String(body.signature || ""));
  return NextResponse.json({ verified }, { status: verified ? 200 : 402 });
}
