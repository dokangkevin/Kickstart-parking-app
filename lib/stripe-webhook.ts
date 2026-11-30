/* eslint-disable @typescript-eslint/no-explicit-any */
// Webhook event policy (claiming, retries, late-payment reconciliation). Dependency-injected and
// import-free at runtime so it can be tested with mocks under `node --test`.
export const STALE_PROCESSING_MS = 5 * 60 * 1000;

export type WebhookEvent = { id: string; type: string; livemode: boolean; account?: string; data: { object: Record<string, any> } };
export type PaymentDetail = { intentId: string; chargeId: string; transferId: string };
export type ConfirmKind = "initial" | "balance" | "extension";

export type Deps = {
  events: {
    insert(event: WebhookEvent): Promise<{ conflict: boolean; error?: string }>;
    get(id: string): Promise<{ status: string; ageMs: number } | null>;
    // Atomically takes over a failed or stale-processing event; false when someone else already did.
    reclaim(id: string, staleMs: number): Promise<boolean>;
    finish(id: string, status: "processed" | "failed", message?: string): Promise<void>;
  };
  paymentDetail(session: Record<string, any>): Promise<PaymentDetail>;
  reviveFailedHold(sessionId: string): Promise<void>;
  confirm(kind: ConfirmKind, session: Record<string, any>, detail: PaymentDetail): Promise<{ error?: string }>;
  releaseHold(ref: { sessionId?: string; holdId?: string }, status: "expired" | "failed"): Promise<void>;
  refundLatePayment(kind: ConfirmKind, session: Record<string, any>, detail: PaymentDetail, reason: string): Promise<void>;
  other(event: WebhookEvent): Promise<void>;
};

// Business-rule rejections (money collected but the reservation can no longer be honoured).
// Anything else (network, database outage) is transient and must be retried instead.
export const isTerminalConfirmError = (message: string) =>
  /expired|unavailable|capacity|does not match|changed while|no longer|already paid|not paid/i.test(message);

export const revenueSplit = (amountCents: number, commissionBps: number) => {
  const commission = Math.round((amountCents * commissionBps) / 10000);
  return { commission, earnings: amountCents - commission };
};

export const confirmKindOf = (session: Record<string, any>): ConfirmKind => {
  const k = session.metadata?.payment_kind;
  return k === "balance" ? "balance" : k === "extension" ? "extension" : "initial";
};

async function handle(event: WebhookEvent, d: Deps) {
  const type = event.type;
  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object;
    if (session.payment_status !== "paid") throw new Error("Checkout is not paid.");
    if (session.currency !== "cad") throw new Error("Unexpected payment currency.");
    const detail = await d.paymentDetail(session);
    const kind = confirmKindOf(session);
    // A card decline marks the hold failed, but Checkout lets the driver retry in the same session.
    if (kind !== "balance") await d.reviveFailedHold(String(session.id));
    const result = await d.confirm(kind, session, detail);
    if (result.error) {
      if (!isTerminalConfirmError(result.error)) throw new Error(result.error);
      await d.refundLatePayment(kind, session, detail, result.error);
    }
  } else if (type === "checkout.session.expired") {
    await d.releaseHold({ sessionId: String(event.data.object.id) }, "expired");
  } else if (type === "payment_intent.payment_failed") {
    const md = event.data.object.metadata || {};
    const holdId = String(md.vacante_hold_id || ""), sessionId = String(md.checkout_session_id || "");
    if (holdId || sessionId) await d.releaseHold({ holdId: holdId || undefined, sessionId: sessionId || undefined }, "failed");
  } else {
    await d.other(event);
  }
}

export async function processWebhookEvent(event: WebhookEvent, d: Deps): Promise<{ status: number; body: Record<string, unknown> }> {
  if (event.livemode) return { status: 400, body: { error: "Live-mode webhook events are rejected." } };
  const claim = await d.events.insert(event);
  if (claim.error) return { status: 500, body: { error: claim.error } };
  if (claim.conflict) {
    const row = await d.events.get(event.id);
    if (!row) return { status: 500, body: { error: "Webhook event state unavailable." } };
    const stale = row.status === "processing" && row.ageMs >= STALE_PROCESSING_MS;
    if (row.status === "processed" || (row.status === "processing" && !stale)) return { status: 200, body: { received: true, duplicate: true } };
    // failed, or processing for too long (crashed worker): safe to retry because every handler is idempotent.
    if (!(await d.events.reclaim(event.id, STALE_PROCESSING_MS))) return { status: 200, body: { received: true, duplicate: true } };
  }
  try {
    await handle(event, d);
    await d.events.finish(event.id, "processed");
    return { status: 200, body: { received: true } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed.";
    await d.events.finish(event.id, "failed", message);
    return { status: 500, body: { error: message } };
  }
}

// Checkout expiry derived from the hold, so retries with the same Stripe idempotency key send identical
// parameters. Stripe requires at least 30 minutes; 35 leaves margin for a delayed first call.
export const sessionExpiryFor = (holdCreatedAt: string) => Math.floor(new Date(holdCreatedAt).getTime() / 1000) + 35 * 60;
