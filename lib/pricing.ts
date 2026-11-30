// Pure pricing logic: integer cents only, no imports (also runs under `node --test`).
export type Strategy = "fixed" | "occupancy" | "revenue";
export type Demand = "Low" | "Moderate" | "High";
export type PriceSource = "Gemini" | "Fallback" | "Fixed";
export type PricingInput = {
  strategy: Strategy; enabled: boolean; baseCents: number; currentCents: number; minCents: number; maxCents: number;
  capacity: number; occupied: number; recentBookings: number; lotAgeDays: number; bookableNow: boolean;
};
export type Recommendation = { cents: number; demand: Demand; explanation: string; factors: string[]; source: PriceSource };

export const MAX_STEP = 0.1; // deterministic change per recalculation
export const GEMINI_MAX_DEVIATION = 0.2;
export const STRATEGIES: Strategy[] = ["fixed", "occupancy", "revenue"];

export const clampCents = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
export const boundsValid = (min: number, base: number, max: number) =>
  [min, base, max].every(Number.isInteger) && min > 0 && min <= base && base <= max;

export function deterministicRecommendation(i: PricingInput): Recommendation {
  const base = clampCents(i.baseCents, i.minCents, i.maxCents);
  if (!i.enabled || i.strategy === "fixed") {
    return { cents: base, demand: "Moderate", source: "Fixed", explanation: "Fixed pricing keeps the business base rate.", factors: ["fixed pricing strategy"] };
  }
  const hold = (reason: string, factors: string[]): Recommendation => ({ cents: clampCents(i.currentCents, i.minCents, i.maxCents), demand: "Moderate", source: "Fallback", explanation: reason, factors });
  if (i.capacity <= 0) return hold("Capacity is unavailable, so the current rate is kept.", ["no capacity data"]);
  if (i.recentBookings === 0 && i.occupied === 0 && i.lotAgeDays < 7) {
    return { ...hold("Not enough booking history yet; the base rate is used.", ["less than 7 days of history"]), cents: base };
  }
  if (!i.bookableNow) return hold("The lot is not bookable right now (business operating hours); the current rate is kept.", ["not bookable at this time"]);
  const utilization = i.occupied / i.capacity, weekly = i.recentBookings / i.capacity;
  const demand: Demand = utilization >= 0.75 || weekly >= 2 ? "High" : utilization < 0.25 && weekly < 0.5 ? "Low" : "Moderate";
  const step = demand === "High" ? 1 : demand === "Low" ? -1 : 0;
  let target = i.currentCents;
  if (i.strategy === "revenue") target = i.currentCents * (1 + (step > 0 ? MAX_STEP : step < 0 ? -0.03 : 0.02));
  else target = i.currentCents * (1 + (step < 0 ? -MAX_STEP : step === 0 ? -0.03 : 0));
  // Occupancy strategy never prices above the base rate.
  const ceiling = i.strategy === "occupancy" ? Math.min(i.maxCents, base) : i.maxCents;
  const cents = clampCents(target, i.minCents, Math.max(i.minCents, ceiling));
  return {
    cents, demand, source: "Fallback",
    explanation: `${demand} demand under the ${i.strategy === "revenue" ? "maximize revenue" : "maximize occupancy"} strategy.`,
    factors: [`${i.recentBookings} bookings in the last 7 days`, `${i.occupied} of ${i.capacity} spaces occupied now`, "business price limits"],
  };
}

// Validates an untrusted Gemini payload; returns null when anything is wrong.
export function validateGeminiRecommendation(raw: unknown, i: PricingInput): Recommendation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const cents = r.recommendedHourlyRateCents;
  if (typeof cents !== "number" || !Number.isInteger(cents)) return null;
  if (cents < i.minCents || cents > i.maxCents) return null;
  if (Math.abs(cents - i.currentCents) > i.currentCents * GEMINI_MAX_DEVIATION) return null;
  if (i.strategy === "occupancy" && cents > Math.max(i.baseCents, i.minCents)) return null;
  if (r.demandLevel !== "Low" && r.demandLevel !== "Moderate" && r.demandLevel !== "High") return null;
  if (typeof r.explanation !== "string" || !r.explanation.trim()) return null;
  const factors = Array.isArray(r.factors) ? r.factors.filter((f): f is string => typeof f === "string").map((f) => f.slice(0, 120)).slice(0, 6) : [];
  return { cents, demand: r.demandLevel, explanation: r.explanation.trim().slice(0, 300), factors, source: "Gemini" };
}

export function geminiPrompt(i: PricingInput, weekday: string, hour: number) {
  return `Return JSON only: {"recommendedHourlyRateCents":integer,"demandLevel":"Low"|"Moderate"|"High","explanation":string (max 200 chars),"factors":string[]}. Strategy: ${i.strategy === "revenue" ? "maximize revenue" : "maximize occupancy (never above baseRateCents)"}. Use only these aggregated inputs; do not invent competitor prices, events or history: ${JSON.stringify({ currentRateCents: i.currentCents, baseRateCents: i.baseCents, minRateCents: i.minCents, maxRateCents: i.maxCents, capacity: i.capacity, currentlyOccupied: i.occupied, bookingsLast7Days: i.recentBookings, weekday, hour })}. Stay within min/max and within 20% of currentRateCents.`;
}

export async function geminiRecommendation(i: PricingInput, weekday: string, hour: number, env: { key?: string; model?: string }, fetchImpl: typeof fetch = fetch, timeoutMs = 6000): Promise<Recommendation | null> {
  if (!env.key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.model || "gemini-2.5-flash")}:generateContent`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": env.key },
      body: JSON.stringify({ contents: [{ parts: [{ text: geminiPrompt(i, weekday, hour) }] }], generationConfig: { responseMimeType: "application/json" } }),
    });
    if (!response.ok) return null;
    const body = await response.json();
    return validateGeminiRecommendation(JSON.parse(body?.candidates?.[0]?.content?.parts?.[0]?.text || "null"), i);
  } catch { return null; } finally { clearTimeout(timer); }
}

export async function recommend(i: PricingInput, weekday: string, hour: number, env: { key?: string; model?: string }, fetchImpl?: typeof fetch): Promise<Recommendation> {
  const safe = deterministicRecommendation(i);
  // Gemini is only consulted when there is observed demand data to reason about.
  if (!i.enabled || i.strategy === "fixed" || !i.bookableNow || i.capacity <= 0 || (i.recentBookings === 0 && i.occupied === 0)) return safe;
  return (await geminiRecommendation(i, weekday, hour, env, fetchImpl)) ?? safe;
}
