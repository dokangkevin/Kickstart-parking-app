"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PricingControls } from "@/components/pricing-controls";
import { BarChart, Bar, ResponsiveContainer, XAxis, Tooltip } from "recharts";
import {
  Building2,
  CalendarDays,
  CarFront,
  CircleDollarSign,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { DashboardShell } from "@/components/dashboard-shell";
import { useApp } from "@/lib/store";
import { profileFirstName } from "@/lib/profile";

const demoChart = [
  { day: "Mon", revenue: 42 },
  { day: "Tue", revenue: 58 },
  { day: "Wed", revenue: 51 },
  { day: "Thu", revenue: 79 },
  { day: "Fri", revenue: 94 },
  { day: "Sat", revenue: 126 },
  { day: "Sun", revenue: 110 },
];

export default function Business() {
  const {
    role,
    setRole,
    lots,
    setLots,
    reservations,
    vehicles,
    commission,
    ownedLotIds,
    dataMode,
    profile,
    transactions,
    uploadBusinessDocument,
  } = useApp();
  const router = useRouter();
  const [recalc, setRecalc] = useState(false);
  const [stripeStatus, setStripeStatus] = useState<{
    status: string;
    chargesEnabled: boolean;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
    error?: string;
  }>({
    status: "loading",
    chargesEnabled: false,
    payoutsEnabled: false,
    detailsSubmitted: false,
  });
  const [verification, setVerification] = useState<{
    business?: {
      id: string;
      status: string;
      verification_feedback?: string;
    } | null;
    documents: {
      id: string;
      document_type: string;
      file_name: string;
      verification_status: string;
      administrator_feedback?: string;
    }[];
  }>({ documents: [] });
  const [documentUpload, setDocumentUpload] = useState("");
  const [documentError, setDocumentError] = useState("");
  const mine =
    dataMode === "supabase"
      ? lots.filter((l) => ownedLotIds.includes(l.id))
      : lots.slice(0, 3);
  const activeReservations = reservations.filter(
    (r) => r.status !== "cancelled",
  );
  const authorizedReservations = reservations.filter(
    (reservation) => reservation.status === "active",
  );
  const gross = activeReservations.reduce((sum, r) => sum + r.total, 0);
  const earnings = activeReservations.reduce(
    (sum, r) =>
      sum +
      (r.businessEarningsCents ??
        Math.round(r.total * 100 * (1 - commission / 100))) /
        100,
    0,
  );
  const stripeTransactions = transactions.filter(
    (t) => t.provider === "stripe_test",
  );
  // Recorded, verified movements only: payments, balances and extensions add; refunds are negative rows.
  const isPaid = (t: (typeof stripeTransactions)[number]) =>
    t.status === "succeeded" && (t.type === "payment" || t.type === "adjustment");
  const isRefund = (t: (typeof stripeTransactions)[number]) =>
    t.status === "succeeded" && t.type === "refund";
  const collected = stripeTransactions.filter(isPaid).reduce((s, t) => s + t.amountCents, 0);
  const refunds = Math.abs(stripeTransactions.filter(isRefund).reduce((s, t) => s + t.amountCents, 0));
  const outstanding = activeReservations.reduce(
    (s, r) => s + (r.remainingCents || 0),
    0,
  );
  const recorded = stripeTransactions.filter((t) => isPaid(t) || isRefund(t));
  const collectedCommission = recorded.reduce((s, t) => s + (t.commissionCents || 0), 0);
  const collectedEarnings = recorded.reduce((s, t) => s + (t.businessEarningsCents || 0), 0);
  const chart =
    dataMode === "demo"
      ? demoChart
      : Array.from({ length: 7 }, (_, index) => {
          const date = new Date();
          date.setHours(0, 0, 0, 0);
          date.setDate(date.getDate() - (6 - index));
          const end = new Date(date);
          end.setDate(end.getDate() + 1);
          return {
            day: date.toLocaleDateString("en-CA", { weekday: "short" }),
            revenue: recorded
              .filter((t) => {
                const created = new Date(t.createdAt);
                return created >= date && created < end;
              })
              .reduce((sum, t) => sum + (t.businessEarningsCents ?? 0) / 100, 0),
          };
        });
  useEffect(() => {
    if (dataMode !== "supabase" || role !== "business") return;
    void Promise.all([
      fetch("/api/stripe/connect/status").then(async (response) => {
        const body = await response.json();
        setStripeStatus(
          response.ok
            ? body
            : {
                status: "configuration_error",
                chargesEnabled: false,
                payoutsEnabled: false,
                detailsSubmitted: false,
                error: body.error,
              },
        );
      }),
      fetch("/api/business/verification")
        .then((response) => response.json())
        .then(setVerification),
    ]).catch((error) =>
      setStripeStatus({
        status: "configuration_error",
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        error:
          error instanceof Error
            ? error.message
            : "Connected services unavailable",
      }),
    );
  }, [dataMode, role]);
  if (role !== "business")
    return (
      <main className="guard">
        <h1>Business portal</h1>
        <p>Only a property owner can access listing and revenue data.</p>
        {dataMode === "demo" ? (
          <button className="button" onClick={() => setRole("business")}>
            Explore as Business
          </button>
        ) : (
          <button className="button" onClick={() => router.push("/auth")}>
            Sign in with a business account
          </button>
        )}
      </main>
    );
  const recalculate = async () => {
    setRecalc(true);
    try {
      const updates = await Promise.all(
        mine.map(async (l) => {
          const body =
            dataMode === "supabase"
              ? { lotId: l.id }
              : {
                  currentPrice: l.price,
                  minPrice: 1.5,
                  maxPrice: 4,
                  demand: l.demand,
                  remainingCapacity: l.available,
                  capacity: l.capacity,
                };
          const res = await fetch("/api/pricing", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          return await res.json();
        }),
      );
      const byId = new Map(mine.map((lot, index) => [lot.id, updates[index]]));
      setLots((current) =>
        current.map((l) => {
          const update = byId.get(l.id);
          return update?.recommendedHourlyPrice
            ? {
                ...l,
                previousPrice: l.price,
                price: update.recommendedHourlyPrice,
                pricingSource: update.source,
              }
            : l;
        }),
      );
    } finally {
      setRecalc(false);
    }
  };
  const weekRevenue = chart.reduce((sum, item) => sum + item.revenue, 0);
  const replaceDocument = async (documentType: string, file?: File) => {
    if (!file || !verification.business?.id) return;
    setDocumentError("");
    setDocumentUpload(documentType);
    try {
      await uploadBusinessDocument(
        verification.business.id,
        file,
        documentType,
      );
      const response = await fetch("/api/business/verification");
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Verification status could not be loaded.");
      setVerification(body);
    } catch (error) {
      setDocumentError(
        error instanceof Error ? error.message : "Document upload failed.",
      );
    } finally {
      setDocumentUpload("");
    }
  };
  return (
    <DashboardShell kind="business" active="Overview">
      <div className="dash-heading">
        <div>
          <span className="eyebrow">Business dashboard</span>
          <h1>Good evening, {profileFirstName(profile)}.</h1>
          <p>Your verified parking activity and earnings appear here.</p>
        </div>
        <span className="live-pill">
          <i />
          {mine.filter((l) => l.published).length}{" "}
          {mine.filter((l) => l.published).length === 1 ? "lot" : "lots"} live
        </span>
      </div>
      {dataMode === "supabase" &&
        (verification.business?.verification_feedback ||
          verification.documents.some((document) =>
            ["rejected", "replacement_requested"].includes(
              document.verification_status,
            ),
          )) && (
          <section className="dash-section verification-notice" role="alert">
            <span className="eyebrow">Action required</span>
            <h2>Additional verification information is needed</h2>
            {verification.business?.verification_feedback && (
              <p>{verification.business.verification_feedback}</p>
            )}
            {verification.documents
              .filter((document) =>
                ["rejected", "replacement_requested"].includes(
                  document.verification_status,
                ),
              )
              .map((document) => (
                <div key={document.id}>
                  <p>
                    <strong>{document.document_type}:</strong>{" "}
                    {document.administrator_feedback ||
                      "Please upload a replacement document."}
                  </p>
                  <label className="button secondary small">
                    {documentUpload === document.document_type
                      ? "Uploading…"
                      : "Upload replacement"}
                    <input
                      hidden
                      type="file"
                      accept="application/pdf,image/jpeg,image/png"
                      disabled={Boolean(documentUpload)}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        void replaceDocument(document.document_type, file);
                        event.currentTarget.value = "";
                      }}
                    />
                  </label>
                </div>
              ))}
            {documentError && <p className="form-error">{documentError}</p>}
            <button
              className="button small"
              onClick={() => router.push("/business/onboarding")}
            >
              Resume business registration
            </button>
          </section>
        )}
      <div className="metric-grid">
        <article>
          <span>
            <Building2 />
            Total spaces
          </span>
          <strong>{mine.reduce((s, l) => s + l.capacity, 0)}</strong>
          <small>
            {mine.reduce((s, l) => s + l.available, 0)} available now
          </small>
        </article>
        <article>
          <span>
            <CalendarDays />
            Reservations
          </span>
          <strong>{activeReservations.length}</strong>
          <small>non-cancelled reservations</small>
        </article>
        <article>
          <span>
            <CircleDollarSign />
            Gross revenue
          </span>
          <strong>CA${(dataMode === "supabase" ? collected / 100 : gross).toFixed(2)}</strong>
          <small>{dataMode === "supabase" ? "collected via Stripe test payments" : "confirmed marketplace bookings"}</small>
        </article>
        <article>
          <span>
            <TrendingUp />
            Your earnings
          </span>
          <strong>CA${(dataMode === "supabase" ? collectedEarnings / 100 : earnings).toFixed(2)}</strong>
          <small>{dataMode === "supabase" ? "net of commission and refunds" : `after ${commission}% commission`}</small>
        </article>
      </div>
      <div className="dashboard-columns">
        <section className="dash-section chart-card">
          <div className="dash-section-head">
            <div>
              <span className="eyebrow">Recorded transactions</span>
              <h2>Revenue this week</h2>
            </div>
            <strong>CA${weekRevenue.toFixed(2)}</strong>
          </div>
          {weekRevenue > 0 ? (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chart}>
                <XAxis dataKey="day" axisLine={false} tickLine={false} />
                <Tooltip />
                <Bar dataKey="revenue" fill="#16835D" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="empty-inline">
              <CircleDollarSign />
              <h3>No revenue this week</h3>
              <p>Completed and confirmed reservations will appear here.</p>
            </div>
          )}
        </section>
        <section className="dash-section">
          <span className="eyebrow">Right now</span>
          <h2>Authorized vehicles</h2>
          {authorizedReservations.length ? (
            <div className="vehicle-list">
              {authorizedReservations.map((r) => {
                const vehicle = vehicles.find((v) => v.id === r.vehicleId);
                return (
                  <article key={r.id}>
                    <CarFront />
                    <div>
                      <strong>{vehicle?.plate || "Registered vehicle"}</strong>
                      <small>
                        {r.id} · until{" "}
                        {new Date(r.end).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </small>
                    </div>
                    <span className="status-badge">Authorized</span>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-inline">
              <CarFront />
              <h3>No active vehicles</h3>
              <p>Authorized vehicles appear when a reservation is active.</p>
            </div>
          )}
        </section>
      </div>
      <section className="dash-section">
        <div className="dash-section-head">
          <div>
            <span className="eyebrow">Stripe Connect · test mode</span>
            <h2>Payment connection</h2>
          </div>
          <span className="status-badge">{stripeStatus.status}</span>
        </div>
        <p>
          {stripeStatus.error ||
            `Charges ${stripeStatus.chargesEnabled ? "enabled" : "not enabled"} · bank payouts ${stripeStatus.payoutsEnabled ? "enabled" : "not enabled"}. Transfers to the Stripe connected balance are not bank payouts.`}
        </p>
        {!stripeStatus.chargesEnabled && (
          <button
            className="button"
            onClick={async () => {
              const response = await fetch("/api/stripe/connect/onboard", {
                method: "POST",
              });
              const body = await response.json();
              if (body.url) window.location.assign(body.url);
              else
                setStripeStatus((current) => ({
                  ...current,
                  error: body.error || "Stripe onboarding unavailable",
                }));
            }}
          >
            Continue Stripe test onboarding
          </button>
        )}
        <div className="metric-grid">
          <article>
            <span>Verified collected</span>
            <strong>CA${(collected / 100).toFixed(2)}</strong>
            <small>successful Stripe test charges</small>
          </article>
          <article>
            <span>Outstanding</span>
            <strong>CA${(outstanding / 100).toFixed(2)}</strong>
            <small>not counted as revenue</small>
          </article>
          <article>
            <span>Refunds</span>
            <strong>CA${(refunds / 100).toFixed(2)}</strong>
            <small>verified Stripe refunds</small>
          </article>
          <article>
            <span>Net allocation</span>
            <strong>CA${(collectedEarnings / 100).toFixed(2)}</strong>
            <small>
              CA${(collectedCommission / 100).toFixed(2)} platform
              commission after refunds
            </small>
          </article>
        </div>
      </section>
      <section id="lots" className="dash-section">
        <div className="dash-section-head">
          <div>
            <span className="eyebrow">Inventory</span>
            <h2>My parking lots</h2>
          </div>
        </div>
        {mine.length ? (
          <div className="table">
            <div className="table-row head">
              <span>Parking lot</span>
              <span>Availability</span>
              <span>Rate</span>
              <span>Status</span>
            </div>
            {mine.map((l) => (
              <div className="table-row" key={l.id}>
                <span>
                  <strong>{l.name}</strong>
                  <small>{l.address}</small>
                </span>
                <span>
                  {l.available}/{l.capacity} spaces
                </span>
                <span>CA${l.price.toFixed(2)}/hr</span>
                <span className="status-badge">
                  {l.published ? "Published" : "Pending verification"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-inline">
            <Building2 />
            <h3>No parking lots yet</h3>
            <p>Complete business verification to submit your first listing.</p>
          </div>
        )}
      </section>
      <section id="pricing" className="dash-section pricing-section">
        <div>
          <span className="eyebrow">Automatic pricing</span>
          <h2>AI pricing</h2>
          <p>
            Rates are constrained to business limits and cached. This
            environment uses the deterministic fallback unless a server-side
            Gemini key is configured.
          </p>
          {dataMode === "demo" && (
            <button
              className="button"
              onClick={recalculate}
              disabled={recalc || !mine.length}
            >
              <Sparkles />
              {recalc ? "Calculating…" : "Recalculate AI Pricing"}
            </button>
          )}
        </div>
        {dataMode === "supabase" ? <PricingControls lots={mine} /> : <div className="pricing-list">
          {mine.map((l) => (
            <article key={l.id}>
              <div>
                <strong>{l.name}</strong>
                <span>
                  {l.demand} demand · {l.pricingSource}
                </span>
              </div>
              <div>
                <del>CA${l.previousPrice.toFixed(2)}</del>
                <strong>CA${l.price.toFixed(2)}</strong>
              </div>
            </article>
          ))}
        </div>}
      </section>
    </DashboardShell>
  );
}
