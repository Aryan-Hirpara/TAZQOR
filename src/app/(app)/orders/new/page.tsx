"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Plus,
  Trash2,
  ShoppingCart,
  MapPin,
  Save,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { formatINR } from "@/lib/formatting/currency";
import { getCustomers, Customer, CustomerCategory } from "@/lib/services/customers";
import { getProducts } from "@/lib/services/products";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { CUSTOMER_CATEGORY_META } from "@/lib/customers/customer-category";
import {
  type CategoryVariantLike,
  filterVariantsForCustomerCategory,
  findMatchingVariantForCategory,
  formatVariantPackDisplay,
  getCategoryVariantSellingPrice,
  getLineStockAndCostForSource,
  resolveDefaultLineStockSource,
  supportsGeneralPackaging,
} from "@/lib/products/variant-category";
import {
  computeGeneralPackagingCharge,
  type StockDeductionSource,
} from "@/lib/orders/order-packaging";
import { LineStockSourceSelector } from "@/components/orders/LineStockSourceSelector";

interface VariantOption extends CategoryVariantLike {
  variant_id: string;
  prod_name: string;
  pack: string;
}

interface OrderLine {
  variant_id: string;
  product_name: string;
  pack_size: string;
  quantity: number;
  unit_price: number;
  cost_price: number;
  stock_available: number;
  stock_source: StockDeductionSource;
}

function getCustomerOptionLabel(c: Customer): string {
  const firm = (c.raw_shop_name || "").trim();
  if (firm && firm.toLowerCase() !== c.name.trim().toLowerCase()) {
    return `${firm} (${c.name})`;
  }
  return c.name;
}

export default function NewOrderPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [customerList, setCustomerList] = useState<Customer[]>([]);
  const [allVariants, setAllVariants] = useState<VariantOption[]>([]);

  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const [takePackaging, setTakePackaging] = useState(false);
  const [packagingChargeInput, setPackagingChargeInput] = useState<number | "">("");
  const [lines, setLines] = useState<OrderLine[]>([]);

  const selectedCustomerObj = useMemo(
    () => customerList.find((c) => c.id === customer) || null,
    [customerList, customer]
  );

  const activeCategory: CustomerCategory = selectedCustomerObj?.type || "retailer";
  const categoryMeta = CUSTOMER_CATEGORY_META[activeCategory];

  const eligibleVariants = useMemo(
    () => filterVariantsForCustomerCategory(allVariants, activeCategory),
    [allVariants, activeCategory]
  );

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      try {
        const preselectedCustId = new URLSearchParams(window.location.search).get("customerId");
        const [custs, prods] = await Promise.all([getCustomers(), getProducts()]);
        setCustomerList(custs);

        const initialCust =
          (preselectedCustId && custs.find((c) => c.id === preselectedCustId)) ||
          custs[0] ||
          null;

        if (initialCust) {
          setCustomer(initialCust.id);
        }

        const flattened: VariantOption[] = [];
        for (const p of prods) {
          if (p.status !== "active") continue;
          for (const v of p.variants) {
            flattened.push({
              id: v.id,
              variant_id: v.id,
              product_id: v.product_id,
              prod_name: p.name,
              name: v.name || v.pack_size || "Standard",
              pack: v.pack_size || v.name || "Standard",
              pack_size: v.pack_size || v.name || "Standard",
              sku: v.sku || "",
              cost_price: Number(v.cost_price) || 0,
              selling_price: Number(v.selling_price) || 0,
              wholesale_price: v.wholesale_price,
              wholesale_cost: v.wholesale_cost,
              retail_price: v.retail_price,
              retail_cost: v.retail_cost,
              reseller_price: v.reseller_price,
              reseller_cost: v.reseller_cost,
              current_stock: Number(v.current_stock) || 0,
              is_combo: v.is_combo,
              packaging_type: v.packaging_type ?? null,
              is_pre_packed: v.is_pre_packed,
              has_batches: v.has_batches,
              bulk_liquid_liters: p.bulk_liquid_liters,
              bulk_liquid_cost: p.bulk_liquid_cost,
            });
          }
        }
        setAllVariants(flattened);

        const initialCategory: CustomerCategory = initialCust?.type || "retailer";
        const initialEligible = filterVariantsForCustomerCategory(flattened, initialCategory);

        if (initialEligible.length > 0) {
          const first = initialEligible[0];
          const defaultSrc = resolveDefaultLineStockSource({
            variant: first,
            allCatalogVariants: flattened,
            customerCategory: initialCategory,
          });
          const stockInfo = getLineStockAndCostForSource({
            variant: first,
            allCatalogVariants: flattened,
            customerCategory: initialCategory,
            stockSource: defaultSrc,
          });
          setLines([
            {
              variant_id: first.variant_id,
              product_name: first.prod_name,
              pack_size: first.pack,
              quantity: 1,
              unit_price: getCategoryVariantSellingPrice(first, initialCategory),
              cost_price: stockInfo.costPrice,
              stock_available: stockInfo.availableUnits,
              stock_source: defaultSrc,
            },
          ]);
        }
      } catch (e) {
        console.warn("Could not load data for order form", e);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  const handleCustomerChange = (newCustId: string) => {
    setCustomer(newCustId);
    const nextCust = customerList.find((c) => c.id === newCustId);
    const nextCategory: CustomerCategory = nextCust?.type || "retailer";
    const nextEligible = filterVariantsForCustomerCategory(allVariants, nextCategory);

    if (!supportsGeneralPackaging(nextCategory)) {
      setTakePackaging(false);
      setPackagingChargeInput("");
    }

    if (nextEligible.length === 0) {
      setLines([]);
      return;
    }

    setLines((prev) => {
      if (prev.length === 0) {
        const first = nextEligible[0];
        const defaultSrc = resolveDefaultLineStockSource({
          variant: first,
          allCatalogVariants: allVariants,
          customerCategory: nextCategory,
        });
        const stockInfo = getLineStockAndCostForSource({
          variant: first,
          allCatalogVariants: allVariants,
          customerCategory: nextCategory,
          stockSource: defaultSrc,
        });
        return [
          {
            variant_id: first.variant_id,
            product_name: first.prod_name,
            pack_size: first.pack,
            quantity: 1,
            unit_price: getCategoryVariantSellingPrice(first, nextCategory),
            cost_price: stockInfo.costPrice,
            stock_available: stockInfo.availableUnits,
            stock_source: defaultSrc,
          },
        ];
      }

      return prev.map((line) => {
        const currentVar = allVariants.find((v) => v.variant_id === line.variant_id);
        const matched =
          findMatchingVariantForCategory(currentVar, allVariants, nextCategory) ||
          nextEligible[0];
        const defaultSrc = resolveDefaultLineStockSource({
          variant: matched,
          allCatalogVariants: allVariants,
          customerCategory: nextCategory,
        });
        const stockInfo = getLineStockAndCostForSource({
          variant: matched,
          allCatalogVariants: allVariants,
          customerCategory: nextCategory,
          stockSource: defaultSrc,
        });
        return {
          ...line,
          variant_id: matched.variant_id,
          product_name: matched.prod_name,
          pack_size: matched.pack,
          unit_price: getCategoryVariantSellingPrice(matched, nextCategory),
          cost_price: stockInfo.costPrice,
          stock_available: stockInfo.availableUnits,
          stock_source: defaultSrc,
        };
      });
    });
  };

  const addLine = () => {
    if (eligibleVariants.length === 0) {
      toast.error(`No products or packages configured for ${categoryMeta.label} customers yet`);
      return;
    }
    const picked = eligibleVariants[lines.length % eligibleVariants.length];
    const defaultSrc = resolveDefaultLineStockSource({
      variant: picked,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
    });
    const stockInfo = getLineStockAndCostForSource({
      variant: picked,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
      stockSource: defaultSrc,
    });
    setLines([
      ...lines,
      {
        variant_id: picked.variant_id,
        product_name: picked.prod_name,
        pack_size: picked.pack,
        quantity: 1,
        unit_price: getCategoryVariantSellingPrice(picked, activeCategory),
        cost_price: stockInfo.costPrice,
        stock_available: stockInfo.availableUnits,
        stock_source: defaultSrc,
      },
    ]);
  };

  const handleProductChange = (idx: number, variantId: string) => {
    const match = allVariants.find((p) => p.variant_id === variantId);
    if (!match) return;
    const defaultSrc = resolveDefaultLineStockSource({
      variant: match,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
    });
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
      stockSource: defaultSrc,
    });
    const copy = [...lines];
    copy[idx] = {
      ...copy[idx],
      variant_id: match.variant_id,
      product_name: match.prod_name,
      pack_size: match.pack,
      unit_price: getCategoryVariantSellingPrice(match, activeCategory),
      cost_price: stockInfo.costPrice,
      stock_available: stockInfo.availableUnits,
      stock_source: defaultSrc,
    };
    setLines(copy);
  };

  const handleLineStockSourceChange = (idx: number, nextSource: StockDeductionSource) => {
    const copy = [...lines];
    const line = copy[idx];
    const match = allVariants.find((v) => v.variant_id === line.variant_id);
    if (!match) return;
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
      stockSource: nextSource,
    });
    copy[idx] = {
      ...line,
      stock_source: nextSource,
      cost_price: stockInfo.costPrice,
      stock_available: stockInfo.availableUnits,
    };
    setLines(copy);
  };

  const handleToggleGeneralPackaging = (nextTake: boolean) => {
    setTakePackaging(nextTake);
    if (!nextTake) {
      setPackagingChargeInput("");
      // Loose sale (No Packaging) must revert any ready-made toggle back to bulk tank (when bulk applies)
      setLines((prev) =>
        prev.map((line) => {
          const match = allVariants.find((v) => v.variant_id === line.variant_id);
          if (!match) return line;
          const revertedSrc = resolveDefaultLineStockSource({
            variant: match,
            allCatalogVariants: allVariants,
            customerCategory: activeCategory,
          });
          const stockInfo = getLineStockAndCostForSource({
            variant: match,
            allCatalogVariants: allVariants,
            customerCategory: activeCategory,
            stockSource: revertedSrc,
          });
          return {
            ...line,
            stock_source: revertedSrc,
            cost_price: stockInfo.costPrice,
            stock_available: stockInfo.availableUnits,
          };
        })
      );
    }
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) {
      toast.error("Order must contain at least one item");
      return;
    }
    setLines(lines.filter((_, i) => i !== idx));
  };

  const productsSubtotal = lines.reduce(
    (acc, l) => acc + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0),
    0
  );
  const packagingSubtotal = computeGeneralPackagingCharge({
    category: activeCategory,
    takePackaging,
    packagingCharge: packagingChargeInput,
  });
  const orderSubtotal = productsSubtotal + packagingSubtotal;

  const saveOrder = async (targetStatus: "draft" | "confirmed") => {
    if (!customer) {
      toast.error("Please select a customer");
      return;
    }
    if (lines.length === 0 || lines.some((l) => !l.variant_id || l.quantity <= 0)) {
      toast.error("Please add at least one valid product line with quantity > 0");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customer,
          status: targetStatus,
          notes: notes || null,
          packaging_charge: packagingSubtotal,
          items: lines.map((l) => ({
            product_variant_id: l.variant_id,
            quantity: l.quantity,
            unit_price: Number(l.unit_price) || 0,
            stock_source: l.stock_source,
          })),
        }),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success || !payload?.order) {
        throw new Error(payload?.error || `Failed to create order (${res.status})`);
      }

      const generatedOrderNumber = payload.order.order_number;

      toast.success(
        targetStatus === "draft"
          ? `Order ${generatedOrderNumber} saved as draft.`
          : `Order ${generatedOrderNumber} confirmed and saved!`
      );
      router.push("/orders");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save order");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen pb-12">
      <TopHeader
        title="Create Customer Order"
        subtitle="Select customer to auto-apply category pricing and calculate the bill"
      />

      <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto">
        <div>
          <Link
            href="/orders"
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Cancel and back to orders</span>
          </Link>
        </div>

        {loading ? (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-10 text-center border border-white/65 text-xs text-neutral-500">
            Loading customers and catalog...
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveOrder("confirmed");
            }}
            className="space-y-6"
          >
            {/* Customer Selection */}
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 pb-3">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">Customer Account</h2>
                  <p className="text-xs font-light text-neutral-500">
                    Customer category is automatically fetched from their profile
                  </p>
                </div>
                <Link
                  href="/customers/new"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/80 border border-black/10 text-xs font-medium text-neutral-800 hover:bg-black hover:text-white transition-all"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Customer</span>
                </Link>
              </div>

              {customerList.length === 0 ? (
                <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                  <span>No active customers found. Add a customer before creating an order.</span>
                  <Link
                    href="/customers/new"
                    className="px-4 py-2 rounded-full bg-black text-white text-xs font-medium"
                  >
                    + Add Customer
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <label className="block text-xs font-light text-neutral-600 mb-1.5">
                      Select Customer *
                    </label>
                    <StyledSelect
                      aria-label="Select Customer"
                      value={customer}
                      onChange={(e) => handleCustomerChange(e.target.value)}
                      className="h-10 py-0 text-xs bg-white/80 border-white/80"
                    >
                      {customerList.map((c) => (
                        <option key={c.id} value={c.id}>
                          {getCustomerOptionLabel(c)}
                        </option>
                      ))}
                    </StyledSelect>

                    {selectedCustomerObj && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-black text-[#D7FF00] tracking-wide">
                          {categoryMeta.label}
                        </span>
                        {selectedCustomerObj.city && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500 font-light">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{selectedCustomerObj.city}</span>
                          </span>
                        )}
                        <span className="text-[11px] text-neutral-500 font-light">
                          • Auto-pricing active for {categoryMeta.label} rates
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-light text-neutral-600 mb-1.5">
                      Order Delivery Instructions
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Deliver before 2:00 PM on Tuesday"
                      className="w-full h-10 px-4 text-xs bg-white/80 backdrop-blur-md rounded-full border border-white/80 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Line Items */}
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 space-y-4">
              <div className="flex items-center justify-between border-b border-white/40 pb-3 gap-2">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">Order Items</h2>
                  <p className="text-xs font-light text-neutral-500">
                    Showing products &amp; prices configured for {categoryMeta.label} customers
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addLine}
                  disabled={eligibleVariants.length === 0}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/75 text-neutral-800 text-xs font-medium border border-white/80 hover:bg-black hover:text-white transition-all cursor-pointer disabled:opacity-40 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Product</span>
                </button>
              </div>

              {eligibleVariants.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white/50 border border-white/70 text-center space-y-3">
                  <p className="text-xs text-neutral-600">
                    No active products or packages found for {categoryMeta.label} customers.
                  </p>
                  <Link
                    href="/products/new"
                    className="inline-flex items-center px-4 py-2 rounded-full bg-black text-white text-xs font-medium"
                  >
                    + Add Product
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {lines.map((line, idx) => {
                    const packRate = Number(line.unit_price) || 0;
                    const lineTotal = (Number(line.quantity) || 0) * packRate;
                    const lineVariant = allVariants.find((v) => v.variant_id === line.variant_id);

                    return (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl bg-white/60 border border-white/80 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                      >
                        <div className="sm:col-span-5 min-w-0">
                          <label className="block text-[11px] font-light text-neutral-600 mb-1">
                            Select Product &amp; Package *
                          </label>
                          <StyledSelect
                            aria-label="Select Product & Package"
                            value={line.variant_id}
                            onChange={(e) => handleProductChange(idx, e.target.value)}
                            className="h-10 py-0 text-xs bg-white/90 border-black/10"
                          >
                            {eligibleVariants.map((p) => {
                              const catPrice = getCategoryVariantSellingPrice(p, activeCategory);
                              return (
                                <option key={p.variant_id} value={p.variant_id}>
                                  {p.prod_name} — {formatVariantPackDisplay(p)} ({formatINR(catPrice)})
                                </option>
                              );
                            })}
                          </StyledSelect>
                        </div>

                        <div className="sm:col-span-2 min-w-0">
                          <label className="block text-[11px] font-light text-neutral-600 mb-1">
                            Qty (Packs)
                          </label>
                          <input
                            type="number"
                            min="1"
                            step="any"
                            value={line.quantity}
                            onChange={(e) => {
                              const copy = [...lines];
                              copy[idx].quantity = Number(e.target.value);
                              setLines(copy);
                            }}
                            className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900 text-center font-normal"
                          />
                        </div>

                        <div className="sm:col-span-2 min-w-0">
                          <label className="block text-[11px] font-light text-neutral-600 mb-1">
                            Price / Pack (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={line.unit_price}
                            onChange={(e) => {
                              const copy = [...lines];
                              copy[idx].unit_price = Number(e.target.value);
                              setLines(copy);
                            }}
                            className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900 text-right font-normal"
                          />
                        </div>

                        <div className="sm:col-span-2 text-right min-w-0">
                          <span className="block text-[11px] font-light text-neutral-500 mb-1">
                            Line Total
                          </span>
                          <span className="font-semibold text-sm text-neutral-900 block truncate">
                            {formatINR(lineTotal)}
                          </span>
                        </div>

                        <div className="sm:col-span-1 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            aria-label="Remove item line"
                            className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-white/80 rounded-full transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Dynamic Ready-Made vs Bulk Tank Stock Selector + Availability */}
                        <div className="sm:col-span-12">
                          <LineStockSourceSelector
                            variant={lineVariant}
                            allVariants={allVariants}
                            customerCategory={activeCategory}
                            takePackaging={takePackaging}
                            quantity={line.quantity}
                            stockSource={line.stock_source}
                            costPrice={line.cost_price}
                            unitPrice={line.unit_price}
                            onChangeSource={(nextSource) =>
                              handleLineStockSourceChange(idx, nextSource)
                            }
                          />
                        </div>
                      </div>
                    );
                  })}

                  {/* General Packaging Option at end of product list (Retailer & Reseller) */}
                  {supportsGeneralPackaging(activeCategory) && (
                    <div className="p-4 rounded-2xl bg-white/70 border border-white/85 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-neutral-900">
                            Packaging Option (General — Whole Order)
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-black/5 text-neutral-700">
                            {categoryMeta.label}
                          </span>
                        </div>
                        <p className="text-[11px] font-light text-neutral-500 mt-0.5">
                          {takePackaging
                            ? "Enter manual packaging cost, or tick any line's ready-made stock box above if pre-packed."
                            : "No packaging taken — draws loose from Bulk Tank & keeps ready-made packs intact."}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <div className="flex items-center gap-1 p-1 bg-neutral-100/90 rounded-full border border-black/5">
                          <button
                            type="button"
                            onClick={() => handleToggleGeneralPackaging(false)}
                            className={`px-3.5 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                              !takePackaging
                                ? "bg-black text-white font-medium"
                                : "text-neutral-600 hover:text-black font-light"
                            }`}
                          >
                            No Packaging
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleGeneralPackaging(true)}
                            className={`px-3.5 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                              takePackaging
                                ? "bg-black text-[#D7FF00] font-medium"
                                : "text-neutral-600 hover:text-black font-light"
                            }`}
                          >
                            With Packaging
                          </button>
                        </div>

                        {takePackaging && (
                          <div className="relative">
                            <span className="absolute left-3 top-2.5 text-xs text-neutral-400 select-none">
                              ₹
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              aria-label="General Packaging Cost"
                              value={packagingChargeInput}
                              onChange={(e) =>
                                setPackagingChargeInput(
                                  e.target.value === "" ? "" : Number(e.target.value)
                                )
                              }
                              placeholder="Packaging cost"
                              className="w-36 h-9 pl-6 pr-3 text-xs bg-white rounded-full border border-black/15 text-neutral-900 font-medium focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Total and Submit */}
              <div className="pt-4 border-t border-white/40 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="text-xs font-light text-neutral-500">
                    Estimated Bill Total ({categoryMeta.label} Rates):
                  </span>
                  <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 tracking-tight">
                    {formatINR(orderSubtotal)}
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={submitting || customerList.length === 0 || lines.length === 0}
                    onClick={() => void saveOrder("draft")}
                    className="px-5 h-11 rounded-full bg-white/80 text-neutral-800 border border-black/10 text-xs font-medium flex items-center justify-center gap-2 hover:bg-white transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save as Draft</span>
                  </button>

                  <button
                    type="submit"
                    disabled={submitting || customerList.length === 0 || lines.length === 0}
                    className="px-7 h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal flex items-center justify-center gap-2 hover:bg-neutral-800 active:scale-95 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <ShoppingCart className="w-4 h-4 text-[#D7FF00]" />
                    <span>{submitting ? "Booking Order..." : "Confirm & Book Order"}</span>
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
