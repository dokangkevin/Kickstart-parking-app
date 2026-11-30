// Mocked tests (no email provider or database contact).
import test from "node:test";
import assert from "node:assert/strict";
import { dispatchPendingEmails, renderEmail, emailConfigured } from "../lib/email.ts";
import { financialSummary } from "../lib/admin-metrics.ts";

const env = { apiKey: "k", from: "Vacante <no-reply@example.com>", baseUrl: "https://app.test" };
const mkStore = (rows, { claimWins = true, address = "a@example.com" } = {}) => {
  const log = [];
  return { log, store: {
    listPending: async () => rows,
    claim: async (id) => { log.push(`claim:${id}`); return claimWins; },
    address: async () => address,
    markSent: async (id) => log.push(`sent:${id}`),
    markError: async (id, m) => log.push(`error:${id}:${m}`),
  } };
};
const row = { id: "n1", userId: "u1", title: "Reservation confirmed", body: "Reference VAC-1", link: "/dashboard" };

test("email is skipped (not failed) without credentials", async () => {
  const { store, log } = mkStore([row]);
  const r = await dispatchPendingEmails(store, {}, async () => assert.fail("no network"));
  assert.deepEqual(r, { sent: 0, failed: 0, skipped: true }); assert.equal(log.length, 0); assert.equal(emailConfigured({}), false);
});
test("sends once and marks sent; a lost claim never sends (no duplicates)", async () => {
  let calls = 0; const ok = async () => { calls++; return { ok: true }; };
  const a = mkStore([row]); assert.equal((await dispatchPendingEmails(a.store, env, ok)).sent, 1); assert.ok(a.log.includes("sent:n1"));
  const b = mkStore([row], { claimWins: false }); assert.equal((await dispatchPendingEmails(b.store, env, ok)).sent, 0);
  assert.equal(calls, 1);
});
test("provider failures, timeouts and missing recipients are recorded and never throw", async () => {
  for (const fetchImpl of [async () => ({ ok: false, status: 500 }), async () => { throw new Error("network"); }]) {
    const s = mkStore([row]); const r = await dispatchPendingEmails(s.store, env, fetchImpl);
    assert.equal(r.failed, 1); assert.ok(s.log.some(l => l.startsWith("error:n1")));
  }
  const none = mkStore([row], { address: null }); assert.equal((await dispatchPendingEmails(none.store, env, async () => ({ ok: true }))).failed, 1);
  const broken = { ...mkStore([row]).store, listPending: async () => { throw new Error("db down"); } };
  assert.deepEqual(await dispatchPendingEmails(broken, env, async () => ({ ok: true })), { sent: 0, failed: 0, skipped: false });
});
test("rendered email carries only the notification text and a link", () => {
  const { subject, text } = renderEmail(row, "https://app.test/");
  assert.equal(subject, "Reservation confirmed"); assert.match(text, /VAC-1/); assert.match(text, /https:\/\/app\.test\/dashboard/);
});
test("admin financial summary separates paid, refunded, outstanding and failed", () => {
  const s = financialSummary([
    { kind: "payment", status: "succeeded", amount_cents: 2000, platform_commission_cents: 400 },
    { kind: "balance", status: "succeeded", amount_cents: 8000, platform_commission_cents: 1600 },
    { kind: "adjustment", status: "succeeded", amount_cents: 1000, platform_commission_cents: 200 },
    { kind: "refund", status: "succeeded", amount_cents: -2000, platform_commission_cents: -400 },
    { kind: "refund", status: "failed", amount_cents: -500, platform_commission_cents: -100 },
    { kind: "payment", status: "failed", amount_cents: 999, platform_commission_cents: 0 },
    { kind: "payout", status: "paid", amount_cents: 5000, platform_commission_cents: 0 },
  ], [{ status: "confirmed", remaining_cents: 8000 }, { status: "cancelled", remaining_cents: 5000 }, { status: "active", remaining_cents: 0 }]);
  assert.deepEqual(s, { grossCents: 11000, refundedCents: 2000, commissionCents: 1800, outstandingCents: 8000, failedRefunds: 1 });
  assert.deepEqual(financialSummary([], []), { grossCents: 0, refundedCents: 0, commissionCents: 0, outstandingCents: 0, failedRefunds: 0 });
});
