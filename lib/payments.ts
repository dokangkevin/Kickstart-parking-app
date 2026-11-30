import { createHmac, timingSafeEqual } from "node:crypto";

export type PaymentMode = "deposit" | "full";
export type PaymentStatus = "pending" | "deposit_paid" | "paid" | "declined" | "refunded" | "partially_refunded";
export type PaymentReceipt = { id: string; idempotencyKey: string; amountCents: number; status: "succeeded" | "declined"; createdAt: string };
export type PaymentQuote = { totalCents: number; depositCents: number; remainingCents: number; commissionCents: number; businessEarningsCents: number };

export interface PaymentProvider {
  createPayment(input: { idempotencyKey: string; amountCents: number; simulateDecline?: boolean }): Promise<PaymentReceipt>;
  verifyPayment(receipt: PaymentReceipt, signature: string): Promise<boolean>;
}

export function quotePayment(totalCents: number, depositPercent = 20, commissionPercent = 20): PaymentQuote {
  if (!Number.isInteger(totalCents) || totalCents < 0) throw new Error("Money must be supplied as non-negative integer cents.");
  const depositCents = Math.round(totalCents * depositPercent / 100);
  const commissionCents = Math.round(totalCents * commissionPercent / 100);
  return { totalCents, depositCents, remainingCents: totalCents - depositCents, commissionCents, businessEarningsCents: totalCents - commissionCents };
}

const secret = () => {const configured=process.env.SIMULATED_PAYMENT_SECRET;if(configured)return configured;if(process.env.NEXT_PUBLIC_DATA_MODE==="supabase")throw new Error("SIMULATED_PAYMENT_SECRET is required in connected mode.");return "vacante-local-simulation-only"};
export function signReceipt(receipt: PaymentReceipt) { return createHmac("sha256", secret()).update(JSON.stringify(receipt)).digest("hex") }
export function verifyReceipt(receipt: PaymentReceipt, signature: string) {
  const expected = Buffer.from(signReceipt(receipt));
  const received = Buffer.from(signature || "");
  return expected.length === received.length && timingSafeEqual(expected, received) && receipt.status === "succeeded";
}

export function cancellationRefund(paidCents: number, start: string, cancelledAt = new Date()) {
  return new Date(start).getTime() - cancelledAt.getTime() >= 2 * 3_600_000 ? paidCents : 0;
}
