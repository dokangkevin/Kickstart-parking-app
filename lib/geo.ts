export type Coordinates = { lat: number; lng: number };

export type LocalDestination = Coordinates & { name: string; aliases: string[] };

export const VANCOUVER_CENTER: Coordinates = { lat: 49.2827, lng: -123.1207 };

export const localDestinations: LocalDestination[] = [
  { name: "Vancouver, BC", lat: 49.2827, lng: -123.1207, aliases: ["vancouver", "downtown vancouver", "downtown"] },
  { name: "Canada Place", lat: 49.2888, lng: -123.1111, aliases: ["canada place", "cruise terminal"] },
  { name: "Rogers Arena", lat: 49.2778, lng: -123.1088, aliases: ["rogers arena", "canucks"] },
  { name: "BC Place", lat: 49.2768, lng: -123.1119, aliases: ["bc place", "whitecaps"] },
  { name: "Vancouver General Hospital", lat: 49.2606, lng: -123.1239, aliases: ["vgh", "vancouver general hospital"] },
  { name: "Granville Island", lat: 49.2712, lng: -123.1340, aliases: ["granville island"] },
  { name: "Stanley Park", lat: 49.3043, lng: -123.1443, aliases: ["stanley park"] },
  { name: "University of British Columbia", lat: 49.2606, lng: -123.2460, aliases: ["ubc", "university of british columbia"] },
  { name: "Kitsilano", lat: 49.2684, lng: -123.1683, aliases: ["kitsilano", "kits"] },
  { name: "Yaletown", lat: 49.2744, lng: -123.1216, aliases: ["yaletown"] },
  { name: "Gastown", lat: 49.2838, lng: -123.1067, aliases: ["gastown"] },
  { name: "Commercial Drive", lat: 49.2734, lng: -123.0693, aliases: ["commercial drive", "the drive"] },
  { name: "Metrotown", lat: 49.2266, lng: -123.0039, aliases: ["metrotown", "metropolis at metrotown"] },
];

export type GeocodeResult = Coordinates & { label: string; source: "local" | "provider" };
export interface GeocodingProvider { geocode(query: string): Promise<GeocodeResult | null> }
export type RouteResult = { distanceMetres: number; durationSeconds: number; geometry?: GeoJSON.LineString; source: "provider" };
export interface RoutingProvider { walkingRoute(from: Coordinates, to: Coordinates): Promise<RouteResult | null> }

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function resolveLocalDestination(query: string | null | undefined): GeocodeResult {
  const value = normalize(query || "vancouver");
  const found = localDestinations.find((place) => place.aliases.some((alias) => value === normalize(alias)))
    || localDestinations.find((place) => place.aliases.some((alias) => value.includes(normalize(alias)) || normalize(alias).includes(value)));
  const destination = found || localDestinations[0];
  return { label: destination.name, lat: destination.lat, lng: destination.lng, source: "local" };
}

export function haversineKm(a: Coordinates, b: Coordinates) {
  const radius = 6371;
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function estimatedWalk(distanceKm: number) {
  const estimatedKm = distanceKm * 1.25;
  return { distanceKm: estimatedKm, minutes: Math.max(1, Math.ceil(estimatedKm / 4.8 * 60)), source: "estimate" as const };
}

