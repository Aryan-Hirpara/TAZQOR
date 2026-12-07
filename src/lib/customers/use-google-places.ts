"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import {
  DEFAULT_MAP_CENTER,
  formatCoord,
  type GooglePlaceCandidate,
  isValidCoordinates,
} from "./location-picker";

export interface UseGooglePlacesState {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
  resetSession: () => void;
  resolveSuggestion: (
    suggestion: google.maps.places.AutocompleteSuggestion
  ) => Promise<GooglePlaceCandidate | null>;
  searchTextPlaces: (query: string) => Promise<GooglePlaceCandidate[]>;
}

/**
 * Modern Places API (New) hook backed by @vis.gl/react-google-maps inside APIProvider.
 * Uses AutocompleteSessionToken + AutocompleteSuggestion and Place.searchByText with zero legacy APIs.
 */
export function useGooglePlaces(
  inputString: string,
  biasLat: number = DEFAULT_MAP_CENTER.lat,
  biasLng: number = DEFAULT_MAP_CENTER.lng
): UseGooglePlacesState {
  const placesLib = useMapsLibrary("places");

  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>(
    []
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();
  const safeLat = isValidCoordinates(biasLat, biasLng) ? biasLat : DEFAULT_MAP_CENTER.lat;
  const safeLng = isValidCoordinates(biasLat, biasLng) ? biasLng : DEFAULT_MAP_CENTER.lng;

  useEffect(() => {
    if (!placesLib || trimmed.length < 3) {
      lastFetchedKeyRef.current = null;
      return;
    }

    const requestKey = `${trimmed}::${safeLat.toFixed(2)},${safeLng.toFixed(2)}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ["in"],
        locationBias: {
          center: { lat: safeLat, lng: safeLng },
          radius: 50000,
        },
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions || []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // Latch key so errors (e.g. quota/billing) never retry automatically inside useEffect
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          setError(err instanceof Error ? err : new Error(String(err)));
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed && lastFetchedKeyRef.current === requestKey) {
        lastFetchedKeyRef.current = null;
      }
    };
  }, [placesLib, trimmed, safeLat, safeLng, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setError(null);
    setSuggestions([]);
    setIsLoading(false);
  }, []);

  const resolveSuggestion = useCallback(
    async (
      suggestion: google.maps.places.AutocompleteSuggestion
    ): Promise<GooglePlaceCandidate | null> => {
      const pred = suggestion.placePrediction;
      if (!pred) return null;
      const place = pred.toPlace();
      await place.fetchFields({
        fields: ["id", "displayName", "formattedAddress", "location"],
      });
      const loc = place.location;
      if (!loc) return null;
      const lat = loc.lat();
      const lng = loc.lng();
      if (!isValidCoordinates(lat, lng)) return null;

      const candidate: GooglePlaceCandidate = {
        id: place.id || pred.placeId || `gplace-${formatCoord(lat)}-${formatCoord(lng)}`,
        title: place.displayName || pred.mainText?.text || pred.text?.text || formatCoord(lat),
        subtitle: place.formattedAddress || pred.text?.text || "",
        lat,
        lng,
      };
      resetSession();
      return candidate;
    },
    [resetSession]
  );

  const searchTextPlaces = useCallback(
    async (query: string): Promise<GooglePlaceCandidate[]> => {
      if (!placesLib?.Place?.searchByText) return [];
      const clean = query.trim();
      if (clean.length < 2) return [];

      const { places } = await placesLib.Place.searchByText({
        textQuery: clean,
        fields: ["id", "displayName", "formattedAddress", "location"],
        locationBias: {
          center: { lat: safeLat, lng: safeLng },
          radius: 50000,
        },
        region: "in",
        maxResultCount: 6,
      });

      return (places || [])
        .map((p, idx): GooglePlaceCandidate | null => {
          const loc = p.location;
          if (!loc) return null;
          const lat = loc.lat();
          const lng = loc.lng();
          if (!isValidCoordinates(lat, lng)) return null;
          return {
            id: p.id || `gsearch-${idx}-${formatCoord(lat)}-${formatCoord(lng)}`,
            title: p.displayName || p.formattedAddress || `${formatCoord(lat)}, ${formatCoord(lng)}`,
            subtitle: p.formattedAddress || `${formatCoord(lat)}, ${formatCoord(lng)}`,
            lat,
            lng,
          };
        })
        .filter((x): x is GooglePlaceCandidate => Boolean(x));
    },
    [placesLib, safeLat, safeLng]
  );

  return {
    suggestions: trimmed.length >= 3 ? suggestions : [],
    isLoading: trimmed.length >= 3 ? isLoading : false,
    error: trimmed.length >= 3 ? error : null,
    retry,
    resetSession,
    resolveSuggestion,
    searchTextPlaces,
  };
}
