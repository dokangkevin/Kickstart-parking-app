import type { Coordinates } from "./geo";

export type GeocodingSource = "photon" | "bc-address-geocoder";
export type DestinationSuggestion = Coordinates & {
  id: string;
  label: string;
  secondary: string;
  kind: string;
  source: GeocodingSource;
};

export type GeocodingResponse = {
  results: DestinationSuggestion[];
  provider: GeocodingSource | "hybrid";
};

export async function fetchDestinationSuggestions(query: string, options?: { limit?: number; signal?: AbortSignal }) {
  const params = new URLSearchParams({ q: query.trim(), limit: String(options?.limit ?? 6) });
  const response = await fetch(`/api/geocode?${params}`, { signal: options?.signal, headers: { accept: "application/json" } });
  const payload = await response.json().catch(() => ({})) as Partial<GeocodingResponse> & { error?: string };
  if (!response.ok) throw new Error(payload.error || "Destination search is temporarily unavailable.");
  return payload.results || [];
}
