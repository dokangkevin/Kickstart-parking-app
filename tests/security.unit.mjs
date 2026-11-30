// Static regression checks for audit findings (no network or database).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("connected mode cannot create reservations from simulated receipts", () => {
  for (const p of ["app/api/reservations/confirm/route.ts", "app/api/payments/simulate/route.ts", "app/api/payments/verify/route.ts"]) {
    assert.match(read(p), /NEXT_PUBLIC_DATA_MODE\s*===\s*"supabase"[\s\S]{0,200}410/, p);
  }
});
test("client roles cannot execute the unpaid reservation RPCs (latest migration revokes them)", () => {
  const latest = readdirSync(new URL("../supabase/migrations", import.meta.url)).filter((f) => f.endsWith(".sql")).sort()
    .map((f) => read(`supabase/migrations/${f}`));
  const all = latest.join("\n");
  for (const fn of ["create_reservation_atomic", "cancel_reservation_atomic"]) {
    const lastGrant = all.lastIndexOf(`grant execute on function public.${fn}`);
    const lastRevoke = all.lastIndexOf(`revoke execute on function public.${fn}`);
    assert.ok(lastRevoke > lastGrant, `${fn} must be revoked after its last grant`);
  }
});
test("Stripe stays in sandbox mode", () => {
  const s = read("lib/stripe.ts");
  assert.match(s, /sk_test_/); assert.match(read("app/api/stripe/webhook/route.ts"), /livemode/);
});

test("parking photographs: Supabase host allowed for next/image and unpublished photos stay restricted", () => {
  assert.match(read("next.config.ts"), /NEXT_PUBLIC_SUPABASE_URL/);
  const sql = read("supabase/migrations/202611290015_parking_photo_storage_policy.sql");
  assert.match(sql, /drop policy if exists "public reads parking photos"/);
  assert.match(sql, /status='published'/);
  assert.doesNotMatch(sql, /business-verification/.source ? /create policy[^;]*business-verification/ : /x^/);
  assert.match(read("components/safe-image.tsx"), /onError/);
});
