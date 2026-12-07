"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { APIProvider } from "@vis.gl/react-google-maps";
import { Crosshair, Loader2, MapPin, Search, X } from "lucide-react";
import { toast } from "sonner";
import { GoogleMapCanvas } from "./GoogleMapCanvas";
import {
  buildCustomerAddressSearchQuery,
  buildGoogleMapsEmbedUrl,
  DEFAULT_MAP_CENTER,
  formatCoord,
  type GooglePlaceCandidate,
  isGoogleShortMapsUrl,
  parseCoordinatesOrMapsUrl,
  parseCoordStringPair,
} from "@/lib/customers/location-picker";
import { useGooglePlaces } from "@/lib/customers/use-google-places";

const GOOGLE_MAPS_API_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();

interface DropdownItem {
  id: string;
  title: string;
  subtitle: string;
  candidate?: GooglePlaceCandidate;
  prediction?: google.maps.places.AutocompleteSuggestion;
}

interface LocationMapPickerProps {
  lat: string;
  lng: string;
  shopName?: string;
  deliveryAddress?: string;
  city?: string;
  district?: string;
  state?: string;
  pin?: string;
  defaultExpanded?: boolean;
  heightClass?: string;
  onChangeCoordinates: (coords: { lat: string; lng: string }) => void;
}

interface LocationMapPickerCoreProps extends LocationMapPickerProps {
  interactiveSdkActive: boolean;
  placesSuggestions?: google.maps.places.AutocompleteSuggestion[];
  placesLoading?: boolean;
  onSdkQueryChange?: (q: string) => void;
  onSelectPrediction?: (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => Promise<GooglePlaceCandidate | null>;
  onSearchTextPlaces?: (query: string) => Promise<GooglePlaceCandidate[]>;
  onFallbackEmbed: () => void;
}

function LocationMapPickerCore({
  lat,
  lng,
  shopName,
  deliveryAddress,
  city,
  state,
  pin,
  defaultExpanded = true,
  heightClass = "h-[260px] sm:h-[310px]",
  onChangeCoordinates,
  interactiveSdkActive,
  placesSuggestions = [],
  placesLoading = false,
  onSdkQueryChange,
  onSelectPrediction,
  onSearchTextPlaces,
  onFallbackEmbed,
}: LocationMapPickerCoreProps) {
  const uid = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);

  const parsedPin = parseCoordStringPair(lat, lng);
  const [mapOpen, setMapOpen] = useState(defaultExpanded || Boolean(parsedPin));
  const [cameraRevision, setCameraRevision] = useState(0);
  const [zoom, setZoom] = useState<number>(parsedPin ? 16 : 12);

  const [searchQuery, setSearchQuery] = useState("");
  const [embedSearchQuery, setEmbedSearchQuery] = useState("");
  const [embedPreferQuery, setEmbedPreferQuery] = useState(false);
  const [previewSearchedWithoutPin, setPreviewSearchedWithoutPin] = useState(false);
  const [searching, setSearching] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [textCandidates, setTextCandidates] = useState<GooglePlaceCandidate[]>([]);
  const [resultsOpen, setResultsOpen] = useState(false);

  const typedFormQuery = buildCustomerAddressSearchQuery({
    shop_name: shopName,
    delivery_address: deliveryAddress,
    city,
    state,
    pin,
  });

  // Gently mirror typed shop/address into Google Maps embed preview when unpinned
  useEffect(() => {
    if (interactiveSdkActive || parsedPin || searchQuery.trim()) return;
    const t = setTimeout(() => {
      setEmbedSearchQuery(typedFormQuery);
    }, 650);
    return () => clearTimeout(t);
  }, [interactiveSdkActive, parsedPin, searchQuery, typedFormQuery]);

  // Dismiss dropdown when clicking outside
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setResultsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const applyCoordinates = (nextLat: number, nextLng: number, recenterCamera: boolean) => {
    setEmbedPreferQuery(false);
    setPreviewSearchedWithoutPin(false);
    onChangeCoordinates({
      lat: formatCoord(nextLat),
      lng: formatCoord(nextLng),
    });
    setZoom(16);
    setMapOpen(true);
    if (recenterCamera) {
      setCameraRevision((r) => r + 1);
    }
  };

  const applyPickedCandidate = (candidate: GooglePlaceCandidate) => {
    requestSeqRef.current += 1;
    onSdkQueryChange?.("");
    setSearchQuery(candidate.title);
    setTextCandidates([]);
    setResultsOpen(false);
    applyCoordinates(candidate.lat, candidate.lng, true);
    toast.success(`Pinned "${candidate.title}"`);
  };

  const handleSelectDropdownItem = async (item: DropdownItem) => {
    if (item.candidate) {
      applyPickedCandidate(item.candidate);
      return;
    }
    if (item.prediction && onSelectPrediction) {
      setSearching(true);
      try {
        const resolved = await onSelectPrediction(item.prediction);
        if (resolved) {
          applyPickedCandidate(resolved);
        }
      } catch {
        toast.error("Could not load details for that place.");
      } finally {
        setSearching(false);
      }
    }
  };

  const handleSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (!q) {
      if (typedFormQuery) {
        setEmbedSearchQuery(typedFormQuery);
        setMapOpen(true);
      }
      return;
    }

    // 1. Direct coordinates ("lat, lng") or full Google Maps link
    const direct = parseCoordinatesOrMapsUrl(q);
    if (direct) {
      requestSeqRef.current += 1;
      onSdkQueryChange?.("");
      setTextCandidates([]);
      setResultsOpen(false);
      setPreviewSearchedWithoutPin(false);
      applyCoordinates(direct.lat, direct.lng, true);
      toast.success("Location pinned from Google Maps link!");
      return;
    }

    // 2. Short Google Maps mobile share links (maps.app.goo.gl / goo.gl/maps)
    if (isGoogleShortMapsUrl(q)) {
      const seq = ++requestSeqRef.current;
      setSearching(true);
      try {
        const res = await fetch(`/api/locations/resolve-link?url=${encodeURIComponent(q)}`, {
          cache: "no-store",
        });
        if (seq !== requestSeqRef.current) return;
        const json = (await res.json().catch(() => null)) as {
          result?: GooglePlaceCandidate | null;
        } | null;
        if (json?.result) {
          setPreviewSearchedWithoutPin(false);
          applyCoordinates(json.result.lat, json.result.lng, true);
          toast.success("Location pinned from Google Maps link!");
          return;
        }
        toast.error("Could not extract coordinates from short link — paste full URL or lat, lng.");
      } finally {
        if (seq === requestSeqRef.current) setSearching(false);
      }
      return;
    }

    // 3. Google Places (New) Text Search when interactive SDK is active
    if (interactiveSdkActive && onSearchTextPlaces) {
      if (q.length < 2) return;
      const seq = ++requestSeqRef.current;
      setSearching(true);
      try {
        const matches = await onSearchTextPlaces(q);
        if (seq !== requestSeqRef.current) return;
        setTextCandidates(matches);
        setPreviewSearchedWithoutPin(false);
        if (matches.length >= 1) {
          // Immediately pin top Google Places match when explicitly searching; keep other matches selectable if > 1
          const top = matches[0];
          applyCoordinates(top.lat, top.lng, true);
          setResultsOpen(matches.length > 1);
          toast.success(`Pinned "${top.title}"`);
        } else {
          setResultsOpen(false);
          toast.info("No exact match — tap or drag pin directly on Google Maps.");
        }
      } catch {
        if (seq === requestSeqRef.current) {
          toast.error("Could not search Google Places right now.");
        }
      } finally {
        if (seq === requestSeqRef.current) setSearching(false);
      }
      return;
    }

    // 4. Google Maps Embed preview search (does NOT wipe previously saved coordinates)
    setEmbedSearchQuery(q);
    setEmbedPreferQuery(true);
    setMapOpen(true);
    setResultsOpen(false);
    if (!parsedPin) {
      setPreviewSearchedWithoutPin(true);
      toast.info("Showing map preview — paste a Google Maps link or coordinates, or tap Use GPS to save pin.");
    }
  };

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      toast.error("GPS geolocation is not supported on this device.");
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        applyCoordinates(pos.coords.latitude, pos.coords.longitude, true);
        toast.success("GPS location pinned!");
      },
      (err) => {
        setLocatingGps(false);
        toast.error("Could not get GPS location: " + err.message);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleClearPin = () => {
    setEmbedPreferQuery(false);
    setPreviewSearchedWithoutPin(false);
    onChangeCoordinates({ lat: "", lng: "" });
    setResultsOpen(false);
    toast.info("Location pin cleared");
  };

  const dropdownItems: DropdownItem[] =
    textCandidates.length > 0
      ? textCandidates.map((c) => ({
          id: c.id,
          title: c.title,
          subtitle: c.subtitle,
          candidate: c,
        }))
      : placesSuggestions
          .map((s, idx): DropdownItem | null => {
            const pred = s.placePrediction;
            if (!pred) return null;
            return {
              id: pred.placeId || `pred-${idx}`,
              title: pred.mainText?.text || pred.text?.text || "",
              subtitle: pred.secondaryText?.text || pred.text?.text || "",
              prediction: s,
            };
          })
          .filter((x): x is DropdownItem => Boolean(x));

  const embedUrl = buildGoogleMapsEmbedUrl({
    lat: !embedPreferQuery ? parsedPin?.lat ?? null : null,
    lng: !embedPreferQuery ? parsedPin?.lng ?? null : null,
    query: embedSearchQuery || searchQuery.trim() || typedFormQuery,
  });

  const busySearching = searching || placesLoading;

  return (
    <div
      ref={containerRef}
      className="rounded-2xl bg-white/50 border border-white/70 p-4 space-y-3 min-w-0"
    >
      {/* Clean Single Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <span className="block text-xs font-medium text-neutral-900">
            Store Location (Optional)
          </span>
          {parsedPin ? (
            <div className="flex items-center gap-2 text-[11px] mt-0.5">
              <span className="font-medium text-emerald-700 tabular-nums">
                Pinned: {formatCoord(parsedPin.lat)}, {formatCoord(parsedPin.lng)}
              </span>
              <button
                type="button"
                onClick={handleClearPin}
                className="text-rose-500 hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          ) : previewSearchedWithoutPin && !interactiveSdkActive ? (
            <span className="block text-[11px] font-medium text-amber-700 mt-0.5">
              Preview only — pin not saved yet (paste Google Maps link / coords or tap Use GPS)
            </span>
          ) : (
            <span className="block text-[11px] font-light text-neutral-500 mt-0.5">
              Search shop on Google Maps or capture GPS
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={locatingGps}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-white/85 hover:bg-white border border-black/10 text-xs font-normal text-neutral-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {locatingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Crosshair className="w-3.5 h-3.5 text-neutral-700" aria-hidden="true" />
            )}
            <span>Use GPS</span>
          </button>

          <button
            type="button"
            aria-expanded={mapOpen}
            onClick={() => setMapOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
            <span>{mapOpen ? "Hide Map" : "Open Map"}</span>
          </button>
        </div>
      </div>

      {mapOpen && (
        <div className="space-y-2.5">
          {/* Clean Single Google Maps Search Bar */}
          <search className="relative z-20">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-3.5 h-3.5 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  id={`${uid}-gmaps-search`}
                  type="text"
                  inputMode="search"
                  enterKeyHint="search"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  role={interactiveSdkActive ? "combobox" : undefined}
                  aria-label="Search shop on Google Maps or paste link or coordinates"
                  aria-expanded={interactiveSdkActive ? resultsOpen && dropdownItems.length > 0 : undefined}
                  aria-controls={interactiveSdkActive ? `${uid}-gmaps-listbox` : undefined}
                  value={searchQuery}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSearchQuery(nextVal);
                    setTextCandidates([]);
                    if (
                      interactiveSdkActive &&
                      !parseCoordinatesOrMapsUrl(nextVal) &&
                      !isGoogleShortMapsUrl(nextVal)
                    ) {
                      onSdkQueryChange?.(nextVal);
                      setResultsOpen(nextVal.trim().length >= 3);
                    } else {
                      onSdkQueryChange?.("");
                      setResultsOpen(false);
                    }
                  }}
                  onFocus={() => {
                    if (interactiveSdkActive && dropdownItems.length > 0) {
                      setResultsOpen(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      void handleSearchSubmit();
                    } else if (e.key === "Escape") {
                      setResultsOpen(false);
                    }
                  }}
                  placeholder="Search shop on Google Maps or paste link / coords..."
                  className="w-full h-10 pl-9 pr-9 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      requestSeqRef.current += 1;
                      onSdkQueryChange?.("");
                      setSearching(false);
                      setSearchQuery("");
                      setTextCandidates([]);
                      setResultsOpen(false);
                      searchInputRef.current?.focus();
                    }}
                    className="w-7 h-7 rounded-full hover:bg-neutral-100 text-neutral-400 hover:text-neutral-700 flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 z-10 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleSearchSubmit()}
                disabled={busySearching}
                className="inline-flex items-center justify-center gap-1.5 px-5 h-10 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                {busySearching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E0FE52]" aria-hidden="true" />
                ) : (
                  <Search className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
                )}
                <span>Search</span>
              </button>
            </div>

            {/* Clean Google Places Suggestions Dropdown (Active when Google Maps API Key is configured) */}
            {interactiveSdkActive && resultsOpen && dropdownItems.length > 0 && (
              <ul
                id={`${uid}-gmaps-listbox`}
                role="listbox"
                aria-label="Google Maps shop results"
                className="absolute left-0 right-0 mt-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-2xl bg-white border border-black/10 shadow-lg divide-y divide-black/5 z-30"
              >
                {dropdownItems.map((item) => (
                  <li key={item.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onClick={() => void handleSelectDropdownItem(item)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-neutral-50 transition-colors flex items-start gap-2.5 cursor-pointer"
                    >
                      <MapPin
                        className="w-3.5 h-3.5 text-neutral-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-neutral-900 truncate">{item.title}</p>
                        {item.subtitle && (
                          <p className="text-[11px] text-neutral-500 truncate">{item.subtitle}</p>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </search>

          {/* Interactive Google Map Canvas (with AdvancedMarker) or Embedded Google Maps */}
          {interactiveSdkActive ? (
            <GoogleMapCanvas
              center={parsedPin || DEFAULT_MAP_CENTER}
              pinnedCoords={parsedPin}
              zoom={zoom}
              cameraRevision={cameraRevision}
              heightClass={heightClass}
              onPinMove={(nextLat, nextLng) => applyCoordinates(nextLat, nextLng, false)}
              onFallbackEmbed={onFallbackEmbed}
            />
          ) : (
            <div
              className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-black/10 bg-neutral-100`}
            >
              <iframe
                title="Google Maps Store Location"
                src={embedUrl}
                width="100%"
                height="100%"
                style={{ border: 0 }}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="w-full h-full"
              />
            </div>
          )}

          {!interactiveSdkActive && !parsedPin && (
            <p className="text-[11px] font-light text-neutral-500">
              Showing Google Maps preview. Paste any Google Maps link or coordinates above, or tap Use GPS to save exact pin coordinates.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SdkBackedLocationPicker(props: LocationMapPickerProps & { onFallbackEmbed: () => void }) {
  const [autocompleteQuery, setAutocompleteQuery] = useState("");
  const bias = parseCoordStringPair(props.lat, props.lng) || DEFAULT_MAP_CENTER;
  const { suggestions, isLoading, resolveSuggestion, searchTextPlaces } = useGooglePlaces(
    autocompleteQuery,
    bias.lat,
    bias.lng
  );

  return (
    <LocationMapPickerCore
      {...props}
      interactiveSdkActive
      placesSuggestions={suggestions}
      placesLoading={isLoading}
      onSdkQueryChange={setAutocompleteQuery}
      onSelectPrediction={resolveSuggestion}
      onSearchTextPlaces={searchTextPlaces}
    />
  );
}

export function LocationMapPicker(props: LocationMapPickerProps) {
  const [sdkFallback, setSdkFallback] = useState(false);

  if (GOOGLE_MAPS_API_KEY && !sdkFallback) {
    return (
      <APIProvider
        apiKey={GOOGLE_MAPS_API_KEY}
        libraries={["places", "marker"]}
        language="en"
        region="IN"
      >
        <SdkBackedLocationPicker {...props} onFallbackEmbed={() => setSdkFallback(true)} />
      </APIProvider>
    );
  }

  return (
    <LocationMapPickerCore
      {...props}
      interactiveSdkActive={false}
      onFallbackEmbed={() => setSdkFallback(true)}
    />
  );
}
