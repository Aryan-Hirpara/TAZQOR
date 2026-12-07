"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  List,
  Map as MapIcon,
  MapPin,
  Pencil,
  Phone,
  Search,
} from "lucide-react";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  canUseStoreMapSdk,
  StoreMapMultiCanvas,
} from "@/components/customers/StoreMapCanvas";
import { formatINR } from "@/lib/formatting/currency";
import { Customer, getCustomers } from "@/lib/services/customers";
import {
  getCustomerCategoryMeta,
  getCustomerSecondaryLine,
} from "@/lib/customers/customer-category";
import {
  buildCustomerAddressSearchQuery,
  buildGoogleMapsEmbedUrl,
  formatCoord,
} from "@/lib/customers/location-picker";

function hasValidPin(c: Customer): boolean {
  return (
    c.lat != null &&
    c.lng != null &&
    Number.isFinite(Number(c.lat)) &&
    Number.isFinite(Number(c.lng))
  );
}

function hasAddressLocation(c: Customer): boolean {
  return Boolean(
    c.delivery_address?.trim() ||
      c.billing_address?.trim() ||
      c.city?.trim() ||
      c.district?.trim() ||
      c.state?.trim() ||
      c.pin?.trim()
  );
}

function getCustomerMapQuery(c: Customer): string {
  if (!hasAddressLocation(c)) return "";
  return buildCustomerAddressSearchQuery({
    shop_name: c.raw_shop_name || c.shop_name || c.name,
    delivery_address: c.delivery_address || c.billing_address,
    city: c.city,
    district: c.district,
    state: c.state,
    pin: c.pin,
  });
}

function hasCustomerLocation(c: Customer): boolean {
  return hasValidPin(c) || hasAddressLocation(c);
}

export default function StoreMapPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"map" | "list">("map");
  const [search, setSearch] = useState("");
  const [selectedType, setSelectedType] = useState("all");
  const [selectedLocation, setSelectedLocation] = useState("all");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [sdkFallback, setSdkFallback] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      const data = await getCustomers({ search, type: selectedType });
      if (!active) return;
      setCustomers(data);
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [search, selectedType]);

  // Extract distinct City / State locations from matching customers for location-wise filtering
  const locationOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of customers) {
      const city = (c.city || "").trim();
      const state = (c.state || "").trim();
      const label = [city, state].filter(Boolean).join(", ");
      if (label && !seen.has(label.toLowerCase())) {
        seen.set(label.toLowerCase(), label);
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [customers]);

  const filteredByLocation = useMemo(() => {
    if (selectedLocation === "all") return customers;
    const wanted = selectedLocation.toLowerCase();
    return customers.filter((c) => {
      const label = [c.city?.trim(), c.state?.trim()].filter(Boolean).join(", ").toLowerCase();
      return label === wanted || (c.city || "").toLowerCase() === wanted;
    });
  }, [customers, selectedLocation]);

  const mapPins = useMemo(
    () => filteredByLocation.filter((c) => hasValidPin(c)),
    [filteredByLocation]
  );

  const locatedCustomers = useMemo(
    () => filteredByLocation.filter((c) => hasCustomerLocation(c)),
    [filteredByLocation]
  );

  const selectedCustomer = useMemo(() => {
    if (locatedCustomers.length === 0) return null;
    if (selectedCustomerId) {
      const match = locatedCustomers.find((c) => c.id === selectedCustomerId);
      if (match) return match;
    }
    return mapPins[0] || locatedCustomers[0];
  }, [locatedCustomers, mapPins, selectedCustomerId]);

  const useInteractiveMultiMap =
    canUseStoreMapSdk() &&
    !sdkFallback &&
    mapPins.length > 0 &&
    (!selectedCustomer || hasValidPin(selectedCustomer));

  const selectedAddressQuery = selectedCustomer ? getCustomerMapQuery(selectedCustomer) : "";
  const selectedHasPin = selectedCustomer ? hasValidPin(selectedCustomer) : false;

  const directionsHref = selectedCustomer
    ? selectedHasPin
      ? `https://www.google.com/maps/dir/?api=1&destination=${Number(selectedCustomer.lat)},${Number(
          selectedCustomer.lng
        )}`
      : selectedAddressQuery
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(selectedAddressQuery)}`
      : null
    : null;

  return (
    <div className="min-h-screen pb-12">
      <TopHeader title="Store Map" />

      <div className="space-y-6 pt-2">
        {/* Controls Bar */}
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="flex flex-col sm:flex-row flex-1 items-stretch sm:items-center gap-2.5 max-w-3xl min-w-0">
            <div className="relative flex-1 min-w-0 sm:min-w-[180px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 z-10 pointer-events-none" />
              <input
                type="search"
                aria-label="Search store locations"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search shops or city..."
                className="w-full h-10 pl-10 pr-4 text-base sm:text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm transition-all"
              />
            </div>

            <StyledSelect
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              aria-label="Filter stores by type"
              wrapperClassName="w-full sm:w-40 shrink-0"
              className="h-10 py-0 pl-3.5 text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-700 font-light focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm"
            >
              <option value="all">All Categories</option>
              <option value="wholesaler">Wholesaler</option>
              <option value="retailer">Retailer</option>
              <option value="reseller">Reseller</option>
            </StyledSelect>

            <StyledSelect
              value={selectedLocation}
              onChange={(e) => setSelectedLocation(e.target.value)}
              aria-label="Filter stores by location"
              wrapperClassName="w-full sm:w-44 shrink-0"
              className="h-10 py-0 pl-3.5 text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-700 font-light focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm"
            >
              <option value="all">All Locations</option>
              {locationOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </StyledSelect>
          </div>

          {/* Map vs List Toggle */}
          <div className="flex items-center gap-1.5 p-1 bg-white/55 backdrop-blur-md rounded-full border border-white/70 shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => setViewMode("map")}
              className={`flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-full text-xs font-light transition-all cursor-pointer ${
                viewMode === "map" ? "bg-black text-white font-normal shadow-sm" : "text-neutral-700 hover:text-black"
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>Map View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-full text-xs font-light transition-all cursor-pointer ${
                viewMode === "list" ? "bg-black text-white font-normal shadow-sm" : "text-neutral-700 hover:text-black"
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List View</span>
            </button>
          </div>
        </div>

        {/* View Mode: Map + Interactive Sidebar */}
        {viewMode === "map" ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Interactive Google Map Canvas Container */}
            <div className="lg:col-span-8 bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 shadow-sm flex flex-col justify-between min-h-[480px] sm:min-h-[520px] relative overflow-hidden">
              {selectedCustomer ? (
                <div className="absolute inset-0 bg-[#E8ECEF]">
                  {useInteractiveMultiMap ? (
                    <StoreMapMultiCanvas
                      pinnedCustomers={mapPins}
                      selectedCustomerId={selectedCustomer.id}
                      focusCoords={{
                        lat: Number(selectedCustomer.lat),
                        lng: Number(selectedCustomer.lng),
                      }}
                      onSelectCustomer={(c) => setSelectedCustomerId(c.id)}
                      onFallbackEmbed={() => setSdkFallback(true)}
                    />
                  ) : (
                    <iframe
                      title="Customer Location Map"
                      src={buildGoogleMapsEmbedUrl({
                        lat: selectedHasPin ? Number(selectedCustomer.lat) : null,
                        lng: selectedHasPin ? Number(selectedCustomer.lng) : null,
                        query: selectedAddressQuery,
                      })}
                      width="100%"
                      height="100%"
                      style={{ border: 0 }}
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                      className="w-full h-full"
                    />
                  )}

                  {/* Store Selector Strip overlaid on Map */}
                  <div className="absolute top-3 left-3 right-3 flex items-center gap-2 overflow-x-auto pb-2 no-scrollbar pointer-events-auto z-10">
                    {locatedCustomers.map((c) => {
                      const isSelected = selectedCustomer?.id === c.id;
                      const pinned = hasValidPin(c);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCustomerId(c.id)}
                          className={`px-3.5 py-1.5 rounded-full flex items-center gap-1.5 shadow-md transition-all shrink-0 cursor-pointer text-xs ${
                            isSelected
                              ? "bg-black text-[#E0FE52] font-normal"
                              : "bg-white/95 backdrop-blur-md text-neutral-800 font-light hover:bg-white"
                          }`}
                        >
                          <MapPin
                            className={`w-3.5 h-3.5 ${pinned ? "fill-current" : "opacity-60"}`}
                          />
                          <span>{c.raw_shop_name || c.shop_name || c.name}</span>
                          {c.city && <span className="text-[10px] opacity-75">({c.city})</span>}
                        </button>
                      );
                    })}
                  </div>

                  <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-sm px-3.5 py-1.5 rounded-full text-[11px] text-neutral-700 shadow-sm border border-white/80 pointer-events-none z-10">
                    {mapPins.length} Pinned • {locatedCustomers.length} Located Store
                    {locatedCustomers.length === 1 ? "" : "s"}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <MapPin className="w-10 h-10 text-neutral-300 mb-3" />
                  <h3 className="text-sm font-medium text-neutral-900">
                    {loading ? "Loading store locations..." : "No customer locations found"}
                  </h3>
                  {!loading && (
                    <>
                      <p className="text-xs font-light text-neutral-500 mt-1 max-w-sm">
                        Add a shop address, city, or Google Maps pin when creating or editing a customer profile to see stores on the map.
                      </p>
                      <Link
                        href="/customers/new"
                        className="mt-4 px-5 py-2.5 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-colors"
                      >
                        Add Customer
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Selected Store Detail Card */}
            <div className="lg:col-span-4 space-y-4">
              {selectedCustomer ? (
                <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 border border-white/65 shadow-none space-y-4">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/60">
                    <span
                      className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${
                        selectedHasPin
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                          : "bg-amber-50 border-amber-200 text-amber-800"
                      }`}
                    >
                      {selectedHasPin ? "GPS Pin Saved" : "Address Location"}
                    </span>
                    <span className="text-xs font-normal px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-800">
                      {getCustomerCategoryMeta(selectedCustomer.type).label}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-normal text-neutral-900">
                      {selectedCustomer.raw_shop_name || selectedCustomer.shop_name || selectedCustomer.name}
                    </h3>
                    <p className="text-xs text-neutral-500 font-light mt-0.5">
                      {getCustomerSecondaryLine(selectedCustomer)}
                    </p>
                    {selectedCustomer.type === "wholesaler" && selectedCustomer.contact_person && (
                      <p className="text-xs text-neutral-700 mt-2 font-light">
                        Contact: {selectedCustomer.contact_person}
                      </p>
                    )}
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white/60 border border-white/70 space-y-1 text-xs">
                    <span className="font-normal text-neutral-800 block">Store Location:</span>
                    <p className="text-neutral-600 font-light">
                      {selectedAddressQuery || "Address not entered"}
                    </p>
                    {selectedHasPin ? (
                      <p className="font-mono text-[11px] text-emerald-700 pt-0.5">
                        Pin: {formatCoord(Number(selectedCustomer.lat))},{" "}
                        {formatCoord(Number(selectedCustomer.lng))}
                      </p>
                    ) : (
                      <Link
                        href={`/customers/${selectedCustomer.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-800 hover:underline pt-1"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Save exact Google Maps pin in profile</span>
                      </Link>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2">
                    <span className="text-neutral-500 font-light">Outstanding Balance:</span>
                    <span className="font-semibold text-rose-600 text-sm">
                      {formatINR(selectedCustomer.outstanding)}
                    </span>
                  </div>

                  {/* Actions */}
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <a
                      href={`tel:${selectedCustomer.phone.replace(/\s+/g, "")}`}
                      className="flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-white/70 border border-white/80 text-neutral-800 text-xs font-normal hover:bg-white transition-all"
                    >
                      <Phone className="w-3.5 h-3.5 text-blue-600" />
                      <span>Call</span>
                    </a>

                    {directionsHref && (
                      <a
                        href={directionsHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-1.5 py-2.5 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-all"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#E0FE52]" />
                        <span>Directions</span>
                      </a>
                    )}
                  </div>

                  <Link
                    href={`/customers/${selectedCustomer.id}`}
                    className="block w-full py-2.5 rounded-full bg-black text-white text-xs font-normal text-center hover:bg-neutral-800 transition-all"
                  >
                    View Full Account Profile
                  </Link>
                </div>
              ) : (
                <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-8 text-center text-xs text-neutral-500 font-light border border-white/65 shadow-none">
                  Select a store to view location details
                </div>
              )}
            </div>
          </div>
        ) : (
          /* List View */
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none">
            <div className="divide-y divide-white/40">
              {filteredByLocation.map((c) => {
                const pinned = hasValidPin(c);
                const query = getCustomerMapQuery(c);
                const dirHref = pinned
                  ? `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`
                  : query
                  ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`
                  : null;
                return (
                  <div
                    key={c.id}
                    className="p-5 flex items-center justify-between gap-4 hover:bg-white/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-normal text-neutral-900">
                          {c.raw_shop_name || c.shop_name || c.name}
                        </span>
                        <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-white/80 border border-white/80 font-normal text-neutral-700">
                          {getCustomerCategoryMeta(c.type).label}
                        </span>
                        {pinned && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700">
                            Pinned
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {getCustomerSecondaryLine(c)} •{" "}
                        {[c.city, c.state].filter(Boolean).join(", ") || "Location not set"}
                      </p>
                      {pinned && (
                        <p className="text-[11px] font-mono text-neutral-600 mt-1">
                          Pin: {formatCoord(Number(c.lat))}, {formatCoord(Number(c.lng))}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {dirHref && (
                        <a
                          href={dirHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100"
                          title="Directions"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      <Link
                        href={`/customers/${c.id}`}
                        className="px-3.5 py-1.5 rounded-full bg-gray-100 text-gray-800 text-xs font-medium hover:bg-black hover:text-white transition-all"
                      >
                        Profile
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
