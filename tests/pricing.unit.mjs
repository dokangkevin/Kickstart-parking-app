// Run with: npm run test:unit  (node:test, no browser/server needed)
import test from "node:test";
import assert from "node:assert/strict";
import { deterministicRecommendation as det, validateGeminiRecommendation as val, recommend, geminiRecommendation } from "../lib/pricing.ts";

const base = { strategy: "revenue", enabled: true, baseCents: 300, currentCents: 300, minCents: 200, maxCents: 400, capacity: 10, occupied: 8, recentBookings: 25, lotAgeDays: 30, bookableNow: true };
const good = { recommendedHourlyRateCents: 330, demandLevel: "High", explanation: "Busy.", factors: ["x"] };
const gemini = (text, ok = true) => async () => ({ ok, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });

test("fixed pricing keeps the base rate (clamped)", () => {
  assert.equal(det({ ...base, strategy: "fixed", currentCents: 350 }).cents, 300);
  assert.equal(det({ ...base, enabled: false }).cents, 300);
});
test("revenue raises price on high demand, within limits", () => {
  const r = det(base); assert.equal(r.cents, 330); assert.equal(r.demand, "High"); assert.ok(Number.isInteger(r.cents));
});
test("occupancy lowers price on low demand and never exceeds base", () => {
  assert.equal(det({ ...base, strategy: "occupancy", occupied: 0, recentBookings: 1, currentCents: 300 }).cents, 270);
  assert.ok(det({ ...base, strategy: "occupancy", currentCents: 380 }).cents <= 300);
});
test("minimum and maximum are enforced", () => {
  assert.equal(det({ ...base, currentCents: 395 }).cents, 400);
  assert.equal(det({ ...base, strategy: "occupancy", occupied: 0, recentBookings: 1, currentCents: 205, baseCents: 300 }).cents, 200);
});
test("missing history falls back to base rate", () => {
  const r = det({ ...base, occupied: 0, recentBookings: 0, lotAgeDays: 2, currentCents: 350 });
  assert.equal(r.cents, 300); assert.match(r.explanation, /Not enough booking history/);
});
test("invalid Gemini responses are rejected", () => {
  assert.ok(val(good, base));
  for (const bad of [null, "x", { ...good, recommendedHourlyRateCents: 3.3 }, { ...good, recommendedHourlyRateCents: "330" }, { ...good, recommendedHourlyRateCents: 500 },
    { ...good, recommendedHourlyRateCents: 100 }, { ...good, recommendedHourlyRateCents: 390 }, { ...good, demandLevel: "Extreme" }, { ...good, explanation: "" }]) assert.equal(val(bad, base), null);
  assert.equal(val({ ...good, recommendedHourlyRateCents: 310 }, { ...base, strategy: "occupancy" }), null);
});
test("Gemini success, failure, bad JSON, timeout and missing key all stay safe", async () => {
  const env = { key: "k" };
  assert.equal((await recommend(base, "Monday", 10, env, gemini(JSON.stringify(good)))).source, "Gemini");
  assert.equal((await recommend(base, "Monday", 10, env, gemini("{}", false))).source, "Fallback");
  assert.equal((await recommend(base, "Monday", 10, env, gemini("not json"))).source, "Fallback");
  assert.equal((await recommend(base, "Monday", 10, env, async () => { throw new Error("net"); })).source, "Fallback");
  assert.equal((await recommend(base, "Monday", 10, {}, async () => assert.fail("must not call without key"))).source, "Fallback");
  assert.equal(await geminiRecommendation(base, "Monday", 10, env, (_u, o) => new Promise((_r, rej) => o.signal.addEventListener("abort", () => rej(new Error("abort")))), 20), null);
});
test("Gemini is not called for fixed pricing or without demand data", async () => {
  const never = async () => assert.fail("no call expected");
  await recommend({ ...base, strategy: "fixed" }, "Monday", 10, { key: "k" }, never);
  await recommend({ ...base, occupied: 0, recentBookings: 0 }, "Monday", 10, { key: "k" }, never);
});
