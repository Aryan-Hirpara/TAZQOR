"use client";

import { useEffect, useRef } from "react";
import {
  AdvancedMarker,
  APIProvider,
  APILoadingStatus,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";
import type { Customer } from "@/lib/services/customers";

const GOOGLE_MAPS_API_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
const GOOGLE_MAP_ID = (process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || "DEMO_MAP_ID").trim();

interface StoreCameraSyncProps {
  centerLat: number;
  centerLng: number;
}

function StoreCameraSync({ centerLat, centerLng }: StoreCameraSyncProps) {
  const map = useMap();
  const prevRef = useRef("");

  useEffect(() => {
    const key = `${centerLat.toFixed(6)},${centerLng.toFixed(6)}`;
    if (!map || key === prevRef.current) return;
    prevRef.current = key;
    map.panTo({ lat: centerLat, lng: centerLng });
  }, [map, centerLat, centerLng]);

  return null;
}

interface StoreMapMultiProps {
  pinnedCustomers: Customer[];
  selectedCustomerId: string | null;
  focusCoords: { lat: number; lng: number };
  onSelectCustomer: (customer: Customer) => void;
  onFallbackEmbed: () => void;
}

function StoreMapMultiInner({
  pinnedCustomers,
  selectedCustomerId,
  focusCoords,
  onSelectCustomer,
  onFallbackEmbed,
}: StoreMapMultiProps) {
  const status = useApiLoadingStatus();
  const fallbackRef = useRef(onFallbackEmbed);

  useEffect(() => {
    fallbackRef.current = onFallbackEmbed;
  });

  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
      fallbackRef.current();
    }
  }, [status]);

  return (
    <GoogleMap
      mapId={GOOGLE_MAP_ID}
      defaultCenter={focusCoords}
      defaultZoom={12}
      gestureHandling="greedy"
      mapTypeControl
      streetViewControl={false}
      fullscreenControl
      internalUsageAttributionIds={["gmp_git_agentskills_v1"]}
      className="w-full h-full"
    >
      <StoreCameraSync centerLat={focusCoords.lat} centerLng={focusCoords.lng} />

      {pinnedCustomers.map((c) => {
        if (c.lat == null || c.lng == null) return null;
        const isSelected = c.id === selectedCustomerId;
        return (
          <AdvancedMarker
            key={c.id}
            position={{ lat: Number(c.lat), lng: Number(c.lng) }}
            clickable
            title={c.shop_name || c.name}
            zIndex={isSelected ? 50 : 10}
            onClick={() => onSelectCustomer(c)}
          >
            <Pin
              background={isSelected ? "#000000" : "#ffffff"}
              borderColor="#000000"
              glyphColor={isSelected ? "#D7FF00" : "#111113"}
              scale={isSelected ? 1.25 : 1}
            />
          </AdvancedMarker>
        );
      })}
    </GoogleMap>
  );
}

export function canUseStoreMapSdk(): boolean {
  return Boolean(GOOGLE_MAPS_API_KEY);
}

export function StoreMapMultiCanvas(props: StoreMapMultiProps) {
  if (!GOOGLE_MAPS_API_KEY) return null;

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={["marker"]}
      language="en"
      region="IN"
    >
      <StoreMapMultiInner {...props} />
    </APIProvider>
  );
}
