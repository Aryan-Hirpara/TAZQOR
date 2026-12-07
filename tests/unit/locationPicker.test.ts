import { describe, expect, it } from "vitest";
import {
  buildCustomerAddressSearchQuery,
  buildGoogleMapsEmbedUrl,
  isGoogleShortMapsUrl,
  parseCoordinatesOrMapsUrl,
  parseCoordStringPair,
} from "@/lib/customers/location-picker";

describe("Google Maps customer location helpers", () => {
  it("parses direct coordinates and Google Maps URL formats safely", () => {
    const plain = parseCoordinatesOrMapsUrl("21.170240, 72.831061");
    expect(plain?.lat).toBeCloseTo(21.17024, 5);
    expect(plain?.lng).toBeCloseTo(72.831061, 5);

    const atUrl = parseCoordinatesOrMapsUrl(
      "https://www.google.com/maps/place/Surat/@21.2050556,72.8406854,17z/data=!3m1!4b1"
    );
    expect(atUrl?.lat).toBeCloseTo(21.2050556, 5);
    expect(atUrl?.lng).toBeCloseTo(72.8406854, 5);

    const dataPinUrl = parseCoordinatesOrMapsUrl(
      "https://www.google.com/maps/place/APMC/@23.0,72.5,14z/data=!3d22.997123!4d72.536012"
    );
    expect(dataPinUrl?.lat).toBeCloseTo(22.997123, 5);
    expect(dataPinUrl?.lng).toBeCloseTo(72.536012, 5);

    const qUrl = parseCoordinatesOrMapsUrl("https://maps.google.com/?q=9.6701,76.5608");
    expect(qUrl?.lat).toBeCloseTo(9.6701, 4);
    expect(qUrl?.lng).toBeCloseTo(76.5608, 4);

    // Rejects invalid out-of-range coordinates and passes shop text searches through
    expect(parseCoordinatesOrMapsUrl("95.0, 200.0")).toBeNull();
    expect(parseCoordinatesOrMapsUrl("Joy's Provision Store, Ettumanoor")).toBeNull();

    expect(parseCoordStringPair("21.17", "72.83")).toEqual({ lat: 21.17, lng: 72.83 });
    expect(parseCoordStringPair("", "")).toBeNull();
  });

  it("validates strictly allowlisted Google Maps short share links", () => {
    expect(isGoogleShortMapsUrl("https://maps.app.goo.gl/abc123XYZ")).toBe(true);
    expect(isGoogleShortMapsUrl("https://goo.gl/maps/xyz789")).toBe(true);
    expect(isGoogleShortMapsUrl("http://maps.app.goo.gl/abc123XYZ")).toBe(false);
    expect(isGoogleShortMapsUrl("https://example.com/maps/abc")).toBe(false);
    expect(isGoogleShortMapsUrl("Joy's Provision Store")).toBe(false);
  });

  it("builds Google Maps embed URLs from coordinates or shop search queries", () => {
    expect(buildGoogleMapsEmbedUrl({ lat: 9.670123, lng: 76.560812 })).toBe(
      "https://maps.google.com/maps?q=9.670123,76.560812&z=16&output=embed"
    );

    expect(
      buildGoogleMapsEmbedUrl({ query: "Joy's Provision Store, Ettumanoor" })
    ).toBe(
      "https://maps.google.com/maps?q=Joy's%20Provision%20Store%2C%20Ettumanoor&z=16&output=embed"
    );

    expect(
      buildCustomerAddressSearchQuery({
        shop_name: "Joy's Provision Store",
        city: "Ettumanoor",
        state: "Kerala",
        pin: "686631",
      })
    ).toBe("Joy's Provision Store, Ettumanoor, Kerala, 686631");
  });
});
