"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Handshake, MapPin, Save, Store, User } from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { createCustomer } from "@/lib/services/customers";
import {
  CUSTOMER_CATEGORY_META,
  type CustomerCategory,
  isCustomerCategory,
} from "@/lib/customers/customer-category";

export default function NewCustomerPage() {
  const router = useRouter();
  const uid = useId();

  const [category, setCategory] = useState<CustomerCategory>("wholesaler");
  const [submitting, setSubmitting] = useState(false);
  const [sameAsShopName, setSameAsShopName] = useState(false);
  const [sameAsPrimaryPhone, setSameAsPrimaryPhone] = useState(false);

  const [form, setForm] = useState({
    name: "",
    shop_name: "",
    contact_person: "",
    customer_code: "",
    phone: "",
    whatsapp: "",
    email: "",
    billing_address: "",
    delivery_address: "",
    city: "",
    district: "",
    state: "",
    pin: "",
    lat: "",
    lng: "",
    notes: "",
  });

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("category");
    if (isCustomerCategory(param)) {
      setCategory(param);
    }
  }, []);

  const meta = CUSTOMER_CATEGORY_META[category];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = form.name.trim();
    const trimmedShop = form.shop_name.trim();
    const trimmedPhone = form.phone.trim();

    if (category === "wholesaler") {
      if (!trimmedShop || !trimmedName || !trimmedPhone) {
        toast.error("Please fill in firm/shop name, billing name, and primary phone");
        return;
      }
    } else if (!trimmedName || !trimmedPhone) {
      toast.error(
        category === "reseller"
          ? "Please fill in reseller full name and primary phone"
          : "Please fill in customer full name and primary phone"
      );
      return;
    }

    setSubmitting(true);
    try {
      await createCustomer({
        name: trimmedName,
        shop_name:
          category === "wholesaler"
            ? trimmedShop
            : category === "reseller"
            ? trimmedShop
            : "",
        contact_person: category === "wholesaler" ? form.contact_person.trim() : "",
        customer_code: category === "wholesaler" ? form.customer_code.trim() : "",
        phone: trimmedPhone,
        whatsapp: form.whatsapp.trim(),
        email: category === "retailer" ? "" : form.email.trim(),
        type: category,
        billing_address: category === "wholesaler" ? form.billing_address.trim() : "",
        delivery_address: form.delivery_address.trim(),
        city: form.city.trim(),
        district: form.district.trim(),
        state: form.state.trim(),
        pin: form.pin.trim(),
        lat: form.lat ? Number(form.lat) : undefined,
        lng: form.lng ? Number(form.lng) : undefined,
        notes: form.notes.trim(),
      });

      const displayLabel =
        category === "wholesaler" ? trimmedShop || trimmedName : trimmedName;
      toast.success(`${meta.label} "${displayLabel}" saved to Supabase!`);
      router.push("/customers");
    } catch (err: any) {
      toast.error(err?.message || "Failed to create customer");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGetCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported by your browser");
      return;
    }

    toast.info("Requesting GPS coordinates...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((prev) => ({
          ...prev,
          lat: pos.coords.latitude.toFixed(6),
          lng: pos.coords.longitude.toFixed(6),
        }));
        toast.success("Current location captured!");
      },
      (err) => {
        toast.error("Could not capture GPS location: " + err.message);
      }
    );
  };

  return (
    <div className="min-h-screen pb-28 sm:pb-12">
      <TopHeader
        title="Add New Customer"
        subtitle={
          category === "wholesaler"
            ? "Onboard a wholesaler firm or commercial bulk buyer"
            : category === "reseller"
            ? "Onboard an independent reseller or distribution partner"
            : "Onboard an individual or direct retail customer"
        }
      />

      <div className="p-4 sm:p-6 lg:p-8 space-y-5 max-w-4xl mx-auto">
        <div>
          <Link
            href="/customers"
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cancel and back to customers</span>
          </Link>
        </div>

        {/* Three-Option Customer Category Selector */}
        <fieldset className="bg-white/65 backdrop-blur-xl rounded-[24px] p-2 border border-black/10">
          <legend className="sr-only">Select customer category</legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {
                  key: "wholesaler" as const,
                  title: "Wholesaler",
                  subtitle: "Wholesale firms & traders",
                  Icon: Store,
                },
                {
                  key: "retailer" as const,
                  title: "Retailer",
                  subtitle: "Individual, walk-in & direct buyers",
                  Icon: User,
                },
                {
                  key: "reseller" as const,
                  title: "Reseller",
                  subtitle: "Resellers & local partners",
                  Icon: Handshake,
                },
              ] as const
            ).map(({ key, title, subtitle, Icon }) => {
              const active = category === key;
              return (
                <label
                  key={key}
                  htmlFor={`${uid}-mode-${key}`}
                  className={`relative flex items-center gap-3.5 rounded-[18px] px-4 py-3 cursor-pointer ${
                    active
                      ? "bg-black text-white shadow-sm"
                      : "bg-white/85 text-neutral-800 border border-black/10 hover:bg-white"
                  }`}
                >
                  <input
                    id={`${uid}-mode-${key}`}
                    type="radio"
                    name="customer_category"
                    value={key}
                    checked={active}
                    onChange={() => setCategory(key)}
                    className="sr-only"
                  />
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                      active
                        ? "bg-[#E0FE52] text-black"
                        : "bg-neutral-100 text-neutral-700 border border-black/10"
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-medium leading-tight">{title}</div>
                    <div
                      className={`text-[11px] font-light mt-0.5 truncate ${
                        active ? "text-neutral-300" : "text-neutral-500"
                      }`}
                    >
                      {subtitle}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </fieldset>

        <form
          onSubmit={handleSubmit}
          className="bg-white/65 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-black/10 shadow-none space-y-6"
        >
          {category === "wholesaler" && (
            <>
              <div className="border-b border-white/40 pb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">
                    Wholesaler Firm & Identity
                  </h2>
                  <p className="text-xs font-light text-neutral-500 mt-0.5">
                    Business identity, billing entity, and store point of contact
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full text-[11px] font-medium bg-black text-[#E0FE52]">
                  {meta.label} • {meta.packagingTag}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label
                    htmlFor={`${uid}-shop-name`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    Shop / Firm Name <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id={`${uid}-shop-name`}
                    name="shop_name"
                    type="text"
                    value={form.shop_name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        shop_name: val,
                        ...(sameAsShopName ? { name: val } : {}),
                      }));
                    }}
                    placeholder="e.g. Shreeji Trading Co."
                    required
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor={`${uid}-billing-name`}
                      className="block text-xs font-light text-neutral-600"
                    >
                      Account / Billing Name <span aria-hidden="true">*</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={sameAsShopName}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSameAsShopName(checked);
                          if (checked) {
                            setForm((prev) => ({ ...prev, name: prev.shop_name }));
                          }
                        }}
                        className="w-3.5 h-3.5 rounded text-neutral-900 focus:ring-[#E0FE52] accent-neutral-900 cursor-pointer"
                      />
                      <span className="text-[11px] font-light text-neutral-600">
                        Same as firm name
                      </span>
                    </label>
                  </div>
                  <input
                    id={`${uid}-billing-name`}
                    name="name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Enter billing or proprietor name"
                    required
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor={`${uid}-contact-person`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    Contact Person Name
                  </label>
                  <input
                    id={`${uid}-contact-person`}
                    name="contact_person"
                    type="text"
                    value={form.contact_person}
                    onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                    placeholder="e.g. Haresh Bhai (Manager)"
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor={`${uid}-gstin`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    GSTIN / Party Code (Optional)
                  </label>
                  <input
                    id={`${uid}-gstin`}
                    name="customer_code"
                    type="text"
                    value={form.customer_code}
                    onChange={(e) =>
                      setForm({ ...form, customer_code: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g. 24AABCU9603R1ZM"
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>
              </div>
            </>
          )}

          {category === "retailer" && (
            <>
              <div className="border-b border-white/40 pb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">
                    Retailer / Individual Details
                  </h2>
                  <p className="text-xs font-light text-neutral-500 mt-0.5">
                    Direct individual buyer profile without commercial firm fields
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full text-[11px] font-medium bg-black text-[#E0FE52]">
                  {meta.label} • {meta.packagingTag}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 min-w-0">
                  <label
                    htmlFor={`${uid}-retailer-name`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    Customer Full Name <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id={`${uid}-retailer-name`}
                    name="name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Rohan Patel"
                    required
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>
              </div>
            </>
          )}

          {category === "reseller" && (
            <>
              <div className="border-b border-white/40 pb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">
                    Reseller Profile & Identity
                  </h2>
                  <p className="text-xs font-light text-neutral-500 mt-0.5">
                    Independent reseller details for unpacked resale supply
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full text-[11px] font-medium bg-black text-[#E0FE52]">
                  {meta.label} • {meta.packagingTag}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label
                    htmlFor={`${uid}-reseller-name`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    Reseller Full Name <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id={`${uid}-reseller-name`}
                    name="name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Maheshbhai Desai"
                    required
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor={`${uid}-reseller-brand`}
                    className="block text-xs font-light text-neutral-600 mb-1.5"
                  >
                    Reselling / Brand Name (Optional)
                  </label>
                  <input
                    id={`${uid}-reseller-brand`}
                    name="shop_name"
                    type="text"
                    value={form.shop_name}
                    onChange={(e) => setForm({ ...form, shop_name: e.target.value })}
                    placeholder="e.g. Desai Home Care (optional)"
                    className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                  />
                </div>
              </div>
            </>
          )}

          {/* Communication & Contact */}
          <div className="border-b border-white/40 pb-4 pt-2">
            <h2 className="text-base font-normal text-neutral-900">Communication & Contact</h2>
            <p className="text-xs font-light text-neutral-500 mt-0.5">
              Phone numbers for WhatsApp ordering and payment reminders
            </p>
          </div>

          <div
            className={`grid grid-cols-1 ${
              category === "retailer" ? "sm:grid-cols-2" : "sm:grid-cols-3"
            } gap-4`}
          >
            <div className="min-w-0">
              <label
                htmlFor={`${uid}-phone`}
                className="block text-xs font-light text-neutral-600 mb-1.5"
              >
                Primary Phone <span aria-hidden="true">*</span>
              </label>
              <input
                id={`${uid}-phone`}
                name="phone"
                type="tel"
                value={form.phone}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    phone: val,
                    ...(sameAsPrimaryPhone ? { whatsapp: val } : {}),
                  }));
                }}
                placeholder="+91 98250 11223"
                required
                className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor={`${uid}-whatsapp`}
                  className="block text-xs font-light text-neutral-600"
                >
                  WhatsApp Number
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={sameAsPrimaryPhone}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setSameAsPrimaryPhone(checked);
                      if (checked) {
                        setForm((prev) => ({ ...prev, whatsapp: prev.phone }));
                      }
                    }}
                    className="w-3.5 h-3.5 rounded text-neutral-900 focus:ring-[#E0FE52] accent-neutral-900 cursor-pointer"
                  />
                  <span className="text-[11px] font-light text-neutral-600">Same as primary</span>
                </label>
              </div>
              <input
                id={`${uid}-whatsapp`}
                name="whatsapp"
                type="tel"
                value={form.whatsapp}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                placeholder="+91 98250 11223"
                className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
              />
            </div>

            {category !== "retailer" && (
              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-email`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  Email Address (Optional)
                </label>
                <input
                  id={`${uid}-email`}
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder={
                    category === "wholesaler" ? "billing@firm.com" : "reseller@email.com"
                  }
                  className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>
            )}
          </div>

          {/* Address & Map Location */}
          <div className="border-b border-white/40 pb-4 pt-2">
            <h2 className="text-base font-normal text-neutral-900">Address & Map Location</h2>
            <p className="text-xs font-light text-neutral-500 mt-0.5">
              {category === "retailer"
                ? "Home or drop-off location for deliveries"
                : category === "reseller"
                ? "Drop-off address for reseller stock dispatches"
                : "Billing and warehouse delivery details for wholesale routes"}
            </p>
          </div>

          <div className="space-y-4">
            {category === "wholesaler" && (
              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-billing-address`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  Billing Address (Optional)
                </label>
                <textarea
                  id={`${uid}-billing-address`}
                  name="billing_address"
                  value={form.billing_address}
                  onChange={(e) => setForm({ ...form, billing_address: e.target.value })}
                  rows={2}
                  placeholder="Registered office / GST billing address..."
                  className="w-full p-3.5 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>
            )}

            <div className="min-w-0">
              <label
                htmlFor={`${uid}-address`}
                className="block text-xs font-light text-neutral-600 mb-1.5"
              >
                {category === "wholesaler"
                  ? "Shop / Warehouse Delivery Address"
                  : category === "reseller"
                  ? "Dispatch / Drop-off Address"
                  : "Delivery Address"}
              </label>
              <textarea
                id={`${uid}-address`}
                name="delivery_address"
                value={form.delivery_address}
                onChange={(e) => setForm({ ...form, delivery_address: e.target.value })}
                rows={2}
                placeholder={
                  category === "retailer"
                    ? "House / Flat No., Society, Road, Landmark..."
                    : category === "reseller"
                    ? "Area, Building, Road, Landmark..."
                    : "Shop / Godown No., Building, Road, Landmark..."
                }
                className="w-full p-3.5 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-city`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  City
                </label>
                <input
                  id={`${uid}-city`}
                  name="city"
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-district`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  District
                </label>
                <input
                  id={`${uid}-district`}
                  name="district"
                  type="text"
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                  className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-state`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  State
                </label>
                <input
                  id={`${uid}-state`}
                  name="state"
                  type="text"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${uid}-pin`}
                  className="block text-xs font-light text-neutral-600 mb-1.5"
                >
                  PIN Code
                </label>
                <input
                  id={`${uid}-pin`}
                  name="pin"
                  type="text"
                  inputMode="numeric"
                  value={form.pin}
                  onChange={(e) => setForm({ ...form, pin: e.target.value })}
                  className="w-full h-10 px-4 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label
                htmlFor={`${uid}-notes`}
                className="block text-xs font-light text-neutral-600 mb-1.5"
              >
                Notes (Optional)
              </label>
              <textarea
                id={`${uid}-notes`}
                name="notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
                placeholder={
                  category === "retailer"
                    ? "Preferred pack sizes, delivery timing, or notes..."
                    : category === "reseller"
                    ? "Reseller territory, credit terms, or preferred supply sizes..."
                    : "Wholesale credit terms, transport, or delivery slot notes..."
                }
                className="w-full p-3.5 text-base sm:text-xs bg-white/85 backdrop-blur-md rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0FE52]"
              />
            </div>

            {/* GPS Coordinates Capture */}
            <div className="p-4 rounded-2xl bg-white/50 border border-white/70 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs font-normal text-neutral-900 block">
                  {category === "retailer"
                    ? "GPS Coordinates for Delivery Pin"
                    : category === "reseller"
                    ? "GPS Coordinates for Drop-off Map"
                    : "GPS Coordinates for Store Map"}
                </span>
                <span className="text-[11px] font-light text-neutral-500">
                  Latitude: {form.lat || "Not captured"} • Longitude: {form.lng || "Not captured"}
                </span>
              </div>
              <button
                type="button"
                onClick={handleGetCurrentLocation}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white text-xs font-light shadow-sm hover:scale-105 active:scale-95 transition-all shrink-0 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
                <span>Capture GPS</span>
              </button>
            </div>

            {/* Google Maps Pin Location Preview */}
            {form.lat && form.lng ? (
              <div className="rounded-2xl overflow-hidden border border-white/70 h-48 bg-neutral-100 relative">
                <iframe
                  title="Google Maps Location Preview"
                  src={`https://www.google.com/maps?q=${form.lat},${form.lng}&z=14&output=embed`}
                  width="100%"
                  height="100%"
                  style={{ border: 0 }}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-black/15 h-28 bg-white/30 flex items-center justify-center text-xs text-neutral-500 font-light px-4 text-center">
                {category === "retailer"
                  ? "Click Capture GPS to preview the delivery pin on the map"
                  : category === "reseller"
                  ? "Click Capture GPS to preview the drop-off pin on the map"
                  : "Click Capture GPS to preview the store pin on the map"}
              </div>
            )}
          </div>

          <div className="pt-4">
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-8 h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal flex items-center justify-center gap-2 hover:scale-105 active:scale-95 transition-all shadow-md disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4 text-[#E0FE52]" aria-hidden="true" />
              <span>
                {submitting ? "Saving..." : `Save ${meta.label}`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
