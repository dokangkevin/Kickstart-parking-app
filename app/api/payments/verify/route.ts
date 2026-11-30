import { NextResponse } from "next/server";
import { PaymentReceipt, verifyReceipt } from "@/lib/payments";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const verified = verifyReceipt(body.receipt as PaymentReceipt, String(body.signature || ""));
  return NextResponse.json({ verified }, { status: verified ? 200 : 402 });
}
