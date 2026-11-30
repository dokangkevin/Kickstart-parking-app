import { NextRequest, NextResponse } from "next/server";
import type { DestinationSuggestion, GeocodingSource } from "@/lib/geocoding";

type Feature = { geometry?: { coordinates?: unknown[] }; properties?: Record<string, unknown> };
type Cached = { expires: number; results: DestinationSuggestion[] };

const cache = new Map<string, Cached>();
const visitors = new Map<string, { started: number; count: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 30;
const METRO_VANCOUVER_BBOX = "-123.6,49.0,-122.4,49.6";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const unique = (items: string[]) => [...new Set(items.filter(Boolean))];
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;

function limited(request: NextRequest) {
  const key = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const current = visitors.get(key);
  if (!current || now - current.started >= RATE_WINDOW_MS) {
    visitors.set(key, { started: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > RATE_LIMIT;
}

function photonResult(feature: Feature, index: number): DestinationSuggestion | null {
  const coordinates = feature.geometry?.coordinates || [];
  const lng = number(coordinates[0]);
  const lat = number(coordinates[1]);
  if (lat === null || lng === null) return null;
  const p = feature.properties || {};
  const street = text(p.street);
  const house = text(p.housenumber);
  const name = text(p.name) || [house, street].filter(Boolean).join(" ") || text(p.city) || "Destination";
  const locality = text(p.city) || text(p.locality) || text(p.district) || text(p.county);
  const address = [house && street ? `${house} ${street}` : street, locality, text(p.state), text(p.postcode)].filter(Boolean);
  const secondary = unique(address.filter((part) => part.toLowerCase() !== name.toLowerCase())).join(", ");
  return {
    id: `photon-${text(p.osm_type)}-${text(p.osm_id) || index}`,
    label: name,
    secondary,
    kind: text(p.osm_value) || text(p.osm_key) || "place",
    lat,
    lng,
    source: "photon",
  };
}

function bcResult(feature: Feature, index: number): DestinationSuggestion | null {
  const coordinates = feature.geometry?.coordinates || [];
  const lng = number(coordinates[0]);
  const lat = number(coordinates[1]);
  if (lat === null || lng === null) return null;
  const p = feature.properties || {};
  const full = text(p.fullAddress);
  const locality = text(p.localityName);
  const province = text(p.provinceCode);
  return {
    id: `bc-${text(p.siteID) || text(p.accessPointID) || index}`,
    label: full || text(p.streetName) || "British Columbia address",
    secondary: unique([locality, province, text(p.postalCode)]).join(", "),
    kind: text(p.matchPrecision) || "address",
    lat,
    lng,
    source: "bc-address-geocoder",
  };
}

async function requestJson(url: URL, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    headers: { accept: "application/geo+json, application/json", "user-agent": "Vacante/1.0 destination search" },
    next: { revalidate: 600 },
  });
  if (!response.ok) throw new Error(`Geocoding provider returned ${response.status}.`);
  return response.json() as Promise<{ features?: Feature[] }>;
}

async function searchPhoton(query: string, limit: number, signal: AbortSignal) {
  const base = process.env.PHOTON_BASE_URL || "https://photon.komoot.io";
  const url = new URL("api", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("lang", "en");
  url.searchParams.set("lat", "49.2827");
  url.searchParams.set("lon", "-123.1207");
  url.searchParams.set("zoom", "11");
  url.searchParams.set("location_bias_scale", "0.15");
  url.searchParams.set("bbox", METRO_VANCOUVER_BBOX);
  url.searchParams.set("countrycode", "CA");
  const body = await requestJson(url, signal);
  return (body.features || []).map(photonResult).filter(Boolean) as DestinationSuggestion[];
}

async function searchBcAddress(query: string, limit: number, signal: AbortSignal) {
  const base = process.env.BC_GEOCODER_BASE_URL || "https://geocoder.api.gov.bc.ca";
  const url = new URL("addresses.json", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("addressString", query);
  url.searchParams.set("maxResults", String(limit));
  url.searchParams.set("minScore", "50");
  url.searchParams.set("autoComplete", "true");
  url.searchParams.set("brief", "true");
  url.searchParams.set("echo", "false");
  url.searchParams.set("outputSRS", "4326");
  url.searchParams.set("centre", "-123.1207,49.2827");
  url.searchParams.set("maxDistance", "80000");
  const body = await requestJson(url, signal);
  return (body.features || []).map(bcResult).filter(Boolean) as DestinationSuggestion[];
}

function merge(primary: DestinationSuggestion[], secondary: DestinationSuggestion[], limit: number) {
  const seen = new Set<string>();
  return [...primary, ...secondary].filter((item) => {
    const key = `${item.label.toLowerCase()}|${item.lat.toFixed(5)}|${item.lng.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
}

export async function GET(request: NextRequest) {
  if (limited(request)) return NextResponse.json({ error: "Too many destination searches. Please wait a moment." }, { status: 429 });
  const query = (request.nextUrl.searchParams.get("q") || "").trim().slice(0, 160);
  const limit = Math.min(8, Math.max(1, Number(request.nextUrl.searchParams.get("limit")) || 6));
  if (query.length < 2) return NextResponse.json({ results: [], provider: "photon" });
  const configured = (process.env.GEOCODING_PROVIDER || "photon").toLowerCase();
  const provider: GeocodingSource | "hybrid" = configured === "bc" ? "bc-address-geocoder" : configured === "hybrid" ? "hybrid" : "photon";
  const cacheKey = `${provider}:${limit}:${query.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return NextResponse.json({ results: cached.results, provider, cached: true });
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    let results: DestinationSuggestion[];
    if (provider === "bc-address-geocoder") results = await searchBcAddress(query, limit, signal);
    else if (provider === "hybrid") {
      const [photon, bc] = await Promise.allSettled([searchPhoton(query, limit, signal), searchBcAddress(query, limit, signal)]);
      if (photon.status === "rejected" && bc.status === "rejected") throw photon.reason;
      results = merge(photon.status === "fulfilled" ? photon.value : [], bc.status === "fulfilled" ? bc.value : [], limit);
    } else results = await searchPhoton(query, limit, signal);
    if (cache.size > 100) cache.delete(cache.keys().next().value as string);
    cache.set(cacheKey, { expires: Date.now() + CACHE_TTL_MS, results });
    return NextResponse.json({ results, provider }, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return NextResponse.json({ error: timedOut ? "Destination search timed out. Please try again." : "Destination search is temporarily unavailable." }, { status: 503 });
  }
}
