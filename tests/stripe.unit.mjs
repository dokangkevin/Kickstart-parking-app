// Mocked tests (no Stripe/Supabase contact): webhook policy and revenue maths. Run: npm run test:unit
import test from "node:test";
import assert from "node:assert/strict";
import { processWebhookEvent, revenueSplit, isTerminalConfirmError, sessionExpiryFor, STALE_PROCESSING_MS } from "../lib/stripe-webhook.ts";

const session = (kind = "initial", extra = {}) => ({ id: "cs_1", payment_status: "paid", currency: "cad", amount_total: 1000, metadata: { payment_kind: kind, vacante_reservation_id: "r1" }, ...extra });
const ev = (type, object, id = "evt_1") => ({ id, type, livemode: false, data: { object } });

function harness({ existing = null, confirmError, reclaimWins = true } = {}) {
  const log = [], events = new Map(existing ? [["evt_1", existing]] : []);
  const deps = {
    events: {
      async insert(e) { if (events.has(e.id)) return { conflict: true }; events.set(e.id, { status: "processing", ageMs: 0 }); return { conflict: false }; },
      async get(id) { return events.get(id) || null; },
      async reclaim(id) { log.push("reclaim"); if (reclaimWins) events.set(id, { status: "processing", ageMs: 0 }); return reclaimWins; },
      async finish(id, status, msg) { log.push(`finish:${status}`); events.set(id, { status, ageMs: 0, msg }); },
    },
    paymentDetail: async () => ({ intentId: "pi", chargeId: "ch", transferId: "tr" }),
    reviveFailedHold: async (s) => log.push(`revive:${s}`),
    confirm: async (k) => { log.push(`confirm:${k}`); return { error: confirmError }; },
    releaseHold: async (ref, status) => log.push(`release:${JSON.stringify(ref)}:${status}`),
    refundLatePayment: async (k, s, d, reason) => log.push(`refund:${k}:${reason}`),
    other: async () => log.push("other"),
  };
  return { deps, log, events };
}

test("successful payment confirms once; replay is a duplicate", async () => {
  const h = harness();
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session()), h.deps)).status, 200);
  assert.ok(h.log.includes("confirm:initial"));
  const again = await processWebhookEvent(ev("checkout.session.completed", session()), h.deps);
  assert.equal(again.body.duplicate, true);
  assert.equal(h.log.filter(l => l === "confirm:initial").length, 1);
});
test("previously failed event is reclaimed AND processed (known bug)", async () => {
  const h = harness({ existing: { status: "failed", ageMs: 1000 } });
  const r = await processWebhookEvent(ev("checkout.session.completed", session()), h.deps);
  assert.equal(r.status, 200); assert.ok(h.log.includes("confirm:initial")); assert.ok(h.log.includes("finish:processed"));
});
test("stuck processing event is recovered only after the stale window", async () => {
  const fresh = harness({ existing: { status: "processing", ageMs: 1000 } });
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session()), fresh.deps)).body.duplicate, true);
  assert.ok(!fresh.log.includes("confirm:initial"));
  const stale = harness({ existing: { status: "processing", ageMs: STALE_PROCESSING_MS + 1 } });
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session()), stale.deps)).status, 200);
  assert.ok(stale.log.includes("confirm:initial"));
  const lost = harness({ existing: { status: "failed", ageMs: 1 }, reclaimWins: false });
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session()), lost.deps)).body.duplicate, true);
});
test("late payment on an expired hold is refunded, not left failing", async () => {
  const h = harness({ confirmError: "checkout hold expired" });
  const r = await processWebhookEvent(ev("checkout.session.completed", session()), h.deps);
  assert.equal(r.status, 200); assert.ok(h.log.some(l => l.startsWith("refund:initial:checkout hold expired")));
});
test("late/duplicate balance and extension payments are refunded too", async () => {
  for (const [kind, err] of [["balance", "balance payment does not match reservation"], ["extension", "capacity unavailable for extension"]]) {
    const h = harness({ confirmError: err });
    await processWebhookEvent(ev("checkout.session.completed", session(kind)), h.deps);
    assert.ok(h.log.some(l => l.startsWith(`refund:${kind}:`)));
  }
});
test("transient confirm errors fail the event for retry without refunding", async () => {
  const h = harness({ confirmError: "connection reset" });
  const r = await processWebhookEvent(ev("checkout.session.completed", session()), h.deps);
  assert.equal(r.status, 500); assert.ok(h.log.includes("finish:failed")); assert.ok(!h.log.some(l => l.startsWith("refund")));
});
test("unpaid, non-CAD and live events are rejected", async () => {
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session("initial", { payment_status: "unpaid" })), harness().deps)).status, 500);
  assert.equal((await processWebhookEvent(ev("checkout.session.completed", session("initial", { currency: "usd" })), harness().deps)).status, 500);
  assert.equal((await processWebhookEvent({ ...ev("x", {}), livemode: true }, harness().deps)).status, 400);
});
test("failed payments and expiry release the right hold", async () => {
  const h = harness();
  await processWebhookEvent(ev("payment_intent.payment_failed", { metadata: { vacante_hold_id: "h1" } }, "evt_2"), h.deps);
  await processWebhookEvent(ev("checkout.session.expired", { id: "cs_9" }, "evt_3"), h.deps);
  assert.ok(h.log.includes('release:{"holdId":"h1"}:failed'));
  assert.ok(h.log.includes('release:{"sessionId":"cs_9"}:expired'));
});
test("80/20 allocation uses integer cents and sums exactly", () => {
  for (const amount of [1, 999, 1001, 12345, 5000]) {
    const { commission, earnings } = revenueSplit(amount, 2000);
    assert.ok(Number.isInteger(commission) && Number.isInteger(earnings)); assert.equal(commission + earnings, amount);
  }
  assert.deepEqual(revenueSplit(10000, 2000), { commission: 2000, earnings: 8000 });
  // deposit + balance reconcile with full-payment allocation within one cent of rounding per payment
  const dep = revenueSplit(2000, 2000), bal = revenueSplit(8000, 2000);
  assert.equal(dep.commission + bal.commission, 2000);
});
test("terminal vs transient error classification", () => {
  for (const m of ["checkout hold expired", "capacity unavailable after payment", "Stripe payment does not match locked quote", "reservation changed while extension was pending"]) assert.ok(isTerminalConfirmError(m), m);
  for (const m of ["fetch failed", "connection reset", "permission denied for function"]) assert.ok(!isTerminalConfirmError(m), m);
});
test("checkout expiry is stable across retries and satisfies Stripe's 30 minute minimum", () => {
  const created = "2030-06-01T10:00:00.000Z";
  assert.equal(sessionExpiryFor(created), sessionExpiryFor(created));
  assert.ok(sessionExpiryFor(created) - Date.parse(created) / 1000 >= 30 * 60);
});
