// Pure aggregation of recorded sandbox transactions for the administrator dashboard.
export type Tx = { kind: string; status: string; amount_cents: number; platform_commission_cents: number };
export type Resv = { status: string; remaining_cents: number };

export function financialSummary(txs: Tx[], reservations: Resv[]) {
  const sum = (rows: Tx[], f: (t: Tx) => number) => rows.reduce((s, t) => s + f(t), 0);
  const paid = txs.filter((t) => t.status === "succeeded" && ["payment", "balance", "adjustment"].includes(t.kind));
  const refunds = txs.filter((t) => t.status === "succeeded" && t.kind === "refund");
  const recorded = [...paid, ...refunds];
  return {
    grossCents: sum(paid, (t) => t.amount_cents),
    refundedCents: Math.abs(sum(refunds, (t) => t.amount_cents)),
    commissionCents: sum(recorded, (t) => t.platform_commission_cents), // refund rows are negative
    outstandingCents: reservations.filter((r) => ["confirmed", "active"].includes(r.status)).reduce((s, r) => s + Math.max(0, r.remaining_cents), 0),
    failedRefunds: txs.filter((t) => t.kind === "refund" && t.status === "failed").length,
  };
}
