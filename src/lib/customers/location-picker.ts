export interface GooglePlaceCandidate {
  id: string;
  title: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export const DEFAULT_MAP_CENTER = {
  lat: 21.1702,
  lng: 72.8311,
} as const;

export function formatCoord(value: number): string {
  return value.toFixed(6);
}

export function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function parseCoordStringPair(
  rawLat: string | number | null | undefined,
  rawLng: string | number | null | undefined
): { lat: number; lng: number } | null {
  if (rawLat === "" || rawLat == null || rawLng === "" || rawLng == null) return null;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  return isValidCoordinates(lat, lng) ? { lat, lng } : null;
}

/**
 * Parses direct "lat, lng" pairs or full Google Maps URLs containing @lat,lng / ?q=lat,lng / !3d...!4d...
 */
export function parseCoordinatesOrMapsUrl(rawInput: string): GooglePlaceCandidate | null {
  const input = rawInput.trim();
  if (!input) return null;

  // 1. Direct "lat, lng" or "lat lng"
  const plainMatch = input.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (plainMatch) {
    const lat = Number(plainMatch[1]);
    const lng = Number(plainMatch[2]);
    if (isValidCoordinates(lat, lng)) {
      return {
        id: `coord-${formatCoord(lat)}-${formatCoord(lng)}`,
        title: `${formatCoord(lat)}, ${formatCoord(lng)}`,
        subtitle: "Coordinates",
        lat,
        lng,
      };
    }
  }

  // 2. Full Google Maps URLs with embedded coordinates
  const isMapLikeUrl =
    /^https?:\/\//i.test(input) || /google\.[^/]+\/maps/i.test(input) || input.includes("@");
  if (!isMapLikeUrl) return null;

  const patterns = [
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,
    /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/,
    /[?&](?:q|query|ll)=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/,
  ];

  for (const re of patterns) {
    const m = input.match(re);
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (isValidCoordinates(lat, lng)) {
      return {
        id: `gmaps-${formatCoord(lat)}-${formatCoord(lng)}`,
        title: `${formatCoord(lat)}, ${formatCoord(lng)}`,
        subtitle: "Google Maps link",
        lat,
        lng,
      };
    }
  }

  return null;
}

/**
 * Validates strict allowlisted Google Maps short share URLs before optional redirect expansion.
 */
export function isGoogleShortMapsUrl(rawInput: string): boolean {
  const trimmed = rawInput.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "maps.app.goo.gl" || (host === "goo.gl" && parsed.pathname.startsWith("/maps"));
  } catch {
    return false;
  }
}

export function buildCustomerAddressSearchQuery(fields: {
  shop_name?: string;
  delivery_address?: string;
  city?: string;
  district?: string;
  state?: string;
  pin?: string;
}): string {
  return [
    fields.shop_name?.trim(),
    fields.delivery_address?.trim(),
    fields.city?.trim(),
    fields.state?.trim(),
    fields.pin?.trim(),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Builds an official Google Maps embed URL showing either pinned coordinates or a searched shop/area.
 */
export function buildGoogleMapsEmbedUrl(options: {
  lat?: number | null;
  lng?: number | null;
  query?: string;
}): string {
  const lat = options.lat;
  const lng = options.lng;
  if (typeof lat === "number" && typeof lng === "number" && isValidCoordinates(lat, lng)) {
    return `https://maps.google.com/maps?q=${formatCoord(lat)},${formatCoord(lng)}&z=16&output=embed`;
  }
  const cleanQuery = (options.query || "").trim();
  if (cleanQuery.length >= 2) {
    return `https://maps.google.com/maps?q=${encodeURIComponent(cleanQuery)}&z=16&output=embed`;
  }
  return `https://maps.google.com/maps?q=${DEFAULT_MAP_CENTER.lat},${DEFAULT_MAP_CENTER.lng}&z=12&output=embed`;
}
