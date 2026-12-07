"use client";

import { useEffect, useRef } from "react";
import {
  AdvancedMarker,
  APILoadingStatus,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus,
  useMap,
} from "@vis.gl/react-google-maps";

const GOOGLE_MAP_ID = (process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || "DEMO_MAP_ID").trim();

interface CameraSyncProps {
  centerLat: number;
  centerLng: number;
  zoom: number;
  revision: number;
}

function CameraSync({ centerLat, centerLng, zoom, revision }: CameraSyncProps) {
  const map = useMap();
  const prevRevisionRef = useRef(0);

  useEffect(() => {
    if (!map || revision === prevRevisionRef.current) return;
    prevRevisionRef.current = revision;
    map.panTo({ lat: centerLat, lng: centerLng });
    map.setZoom(zoom);
  }, [map, centerLat, centerLng, zoom, revision]);

  return null;
}

interface GoogleMapCanvasProps {
  center: { lat: number; lng: number };
  pinnedCoords: { lat: number; lng: number } | null;
  zoom: number;
  cameraRevision: number;
  heightClass?: string;
  onPinMove: (lat: number, lng: number) => void;
  onFallbackEmbed: () => void;
}

export function GoogleMapCanvas({
  center,
  pinnedCoords,
  zoom,
  cameraRevision,
  heightClass = "h-[260px] sm:h-[310px]",
  onPinMove,
  onFallbackEmbed,
}: GoogleMapCanvasProps) {
  const status = useApiLoadingStatus();
  const onFallbackRef = useRef(onFallbackEmbed);

  useEffect(() => {
    onFallbackRef.current = onFallbackEmbed;
  });

  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
      onFallbackRef.current();
    }
  }, [status]);

  const initialPos = pinnedCoords || center;

  return (
    <div
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-black/10 bg-neutral-100`}
    >
      <GoogleMap
        mapId={GOOGLE_MAP_ID}
        defaultCenter={initialPos}
        defaultZoom={zoom}
        gestureHandling="greedy"
        mapTypeControl
        streetViewControl={false}
        fullscreenControl
        internalUsageAttributionIds={["gmp_git_agentskills_v1"]}
        className="w-full h-full"
        onClick={(ev) => {
          const latLng = ev.detail.latLng;
          if (!latLng) return;
          onPinMove(latLng.lat, latLng.lng);
        }}
      >
        <CameraSync
          centerLat={initialPos.lat}
          centerLng={initialPos.lng}
          zoom={zoom}
          revision={cameraRevision}
        />

        {pinnedCoords && (
          <AdvancedMarker
            position={pinnedCoords}
            draggable
            title="Store Pin (Drag to adjust)"
            onDragEnd={(ev) => {
              const lat = ev.latLng?.lat();
              const lng = ev.latLng?.lng();
              if (typeof lat !== "number" || typeof lng !== "number") return;
              onPinMove(lat, lng);
            }}
          >
            <Pin background="#111113" borderColor="#111113" glyphColor="#E0FE52" />
          </AdvancedMarker>
        )}
      </GoogleMap>
    </div>
  );
}
