"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Boxes,
  Building2,
  Calculator,
  Droplets,
  Handshake,
  Layers,
  Lock,
  Package,
  Plus,
  Save,
  Store,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  calculateComboPackSummary,
  COMBO_PACK_CATEGORY_DESCRIPTION,
  COMBO_PACK_CATEGORY_NAME,
  isComboPackCategoryName,
} from "@/lib/products/combo-pack";
import { encodeTierPricing } from "@/lib/products/tier-pricing";
import { createProduct, getProducts } from "@/lib/services/products";
import { createClient } from "@/lib/supabase/client";
import {
  buildBaseProductSku,
  buildVariantSkusForProduct,
} from "@/lib/identifiers/codes";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";
const MIN_COMBO_ITEMS = 2;
const MAX_COMBO_ITEMS = 10;
const QUICK_COMBO_COUNTS = [2, 3, 4, 5, 6] as const;

type EntryMode = "single" | "combo";

// Stage 1: Physical Package (What exists in workshop / shelf)
interface PhysicalPackageRow {
  pack_size: string;
  sku: string;
  skuManual?: boolean;
  cost_price: number | "";
  ready_made_stock: number | ""; // Entered once here!
  tax_rate: number;
}

// Stage 2: Customer Tier Pricing Matrix (Selling prices per customer tier)
interface TierPricingEntry {
  retail_price: number | "";
  wholesale_price: number | "";
  reseller_price: number | "";
}

interface CategoryOption {
  id: string;
  name: string;
  sort_order?: number | null;
}

interface CatalogVariantOption {
  id: string;
  productId: string;
  productName: string;
  categoryName: string;
  packSize: string;
  sku: string;
  costPrice: number;
  sellingPrice: number;
  taxRate: number;
  currentStock: number;
}

interface ComboSlotSelection {
  variantId: string;
  quantity: number;
}

export default function NewProductPage() {
  const router = useRouter();
  const baseId = useId();
  const [entryMode, setEntryMode] = useState<EntryMode>("single");
  const [submitting, setSubmitting] = useState(false);

  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [catalogVariants, setCatalogVariants] = useState<CatalogVariantOption[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [form, setForm] = useState({
    name: "",
    category_id: "",
    sku: "",
    hsn: "",
    description: "",
  });
  const [baseSkuManual, setBaseSkuManual] = useState(false);

  // STAGE 1A: Bulk Chemical Liquid (Storage Tank) - Locked strictly to Liters (L)
  const [hasBulkLiquid, setHasBulkLiquid] = useState(true);
  const [bulkLiquidLiters, setBulkLiquidLiters] = useState<number | "">("");
  const [bulkLiquidCostPerLiter, setBulkLiquidCostPerLiter] = useState<number | "">("");
  const [includeBulkAsVariant, setIncludeBulkAsVariant] = useState(true);
  const [looseRefillRetailPrice, setLooseRefillRetailPrice] = useState<number | "">("");

  // STAGE 1B: Physical Packages (Finished packs on hand)
  const [physicalPackages, setPhysicalPackages] = useState<PhysicalPackageRow[]>([
    {
      pack_size: "",
      sku: "",
      skuManual: false,
      cost_price: "",
      ready_made_stock: "",
      tax_rate: 18,
    },
  ]);

  // STAGE 2: Pricing Matrix per Package (keyed by index or pack_size)
  const [tierPricingMap, setTierPricingMap] = useState<Record<number, TierPricingEntry>>({
    0: { retail_price: "", wholesale_price: "", reseller_price: "" },
  });

  // Active pricing tab in Stage 2
  const [activePricingTab, setActivePricingTab] = useState<"wholesaler" | "retailer" | "reseller">("wholesaler");

  // Combo mode state
  const [comboCount, setComboCount] = useState<number>(2);
  const [comboSlots, setComboSlots] = useState<ComboSlotSelection[]>([
    { variantId: "", quantity: 1 },
    { variantId: "", quantity: 1 },
  ]);
  const [comboSellingPrice, setComboSellingPrice] = useState<number | "">("");
  const [comboTaxRate, setComboTaxRate] = useState<number>(18);

  useEffect(() => {
    async function loadInitialData() {
      setLoadingInitial(true);
      try {
        const supabase = createClient();
        const [{ data: catData, error: catError }, products] = await Promise.all([
          supabase
            .from("categories")
            .select("id, name, sort_order")
            .eq("business_id", BUSINESS_ID)
            .order("sort_order", { ascending: true })
            .order("name", { ascending: true }),
          getProducts().catch(() => []),
        ]);

        let catList = (!catError && catData ? catData : []) as CategoryOption[];

        if (!catList.some((c) => isComboPackCategoryName(c.name))) {
          const nextSort =
            catList.reduce((max, c) => Math.max(max, c.sort_order ?? 0), 0) + 1;
          const { data: insertedCombo } = await supabase
            .from("categories")
            .insert({
              business_id: BUSINESS_ID,
              name: COMBO_PACK_CATEGORY_NAME,
              description: COMBO_PACK_CATEGORY_DESCRIPTION,
              sort_order: nextSort,
            })
            .select("id, name, sort_order")
            .maybeSingle();

          if (insertedCombo) {
            catList = [...catList, insertedCombo];
          }
        }

        setCategories(catList);

        const defaultSingleCat =
          catList.find((c) => !isComboPackCategoryName(c.name)) || catList[0];
        if (defaultSingleCat) {
          setForm((prev) => ({
            ...prev,
            category_id: prev.category_id || defaultSingleCat.id,
          }));
        }

        const flattened: CatalogVariantOption[] = [];
        for (const product of products) {
          if (isComboPackCategoryName(product.category_name)) continue;
          for (const variant of product.variants || []) {
            flattened.push({
              id: variant.id,
              productId: product.id,
              productName: product.name,
              categoryName: product.category_name || "Uncategorised",
              packSize: variant.pack_size || variant.name || variant.sku,
              sku: variant.sku,
              costPrice: Number(variant.cost_price) || 0,
              sellingPrice: Number(variant.selling_price) || 0,
              taxRate: Number(variant.tax_rate) || 0,
              currentStock: Number(variant.current_stock) || 0,
            });
          }
        }
        setCatalogVariants(flattened);
      } catch (err) {
        console.warn("Could not load product creation metadata", err);
      } finally {
        setLoadingInitial(false);
      }
    }

    loadInitialData();
  }, []);

  const comboCategory = useMemo(
    () => categories.find((c) => isComboPackCategoryName(c.name)) || null,
    [categories]
  );

  const firstSingleCategory = useMemo(
    () => categories.find((c) => !isComboPackCategoryName(c.name)) || null,
    [categories]
  );

  const variantLookup = useMemo(() => {
    const map = new Map<string, CatalogVariantOption>();
    for (const v of catalogVariants) {
      map.set(v.id, v);
    }
    return map;
  }, [catalogVariants]);

  const existingCatalogSkus = useMemo(
    () =>
      new Set(
        catalogVariants
          .map((v) => v.sku?.trim().toUpperCase())
          .filter(Boolean)
      ),
    [catalogVariants]
  );

  // Auto-generate standardized Base SKU (`TQR-[PROD]`)
  useEffect(() => {
    if (baseSkuManual) return;
    const nextBase = form.name.trim()
      ? buildBaseProductSku(form.name, { isCombo: entryMode === "combo" })
      : "";
    setForm((prev) => (prev.sku === nextBase ? prev : { ...prev, sku: nextBase }));
  }, [form.name, entryMode, baseSkuManual]);

  // Auto-generate SKU for each physical package
  const variantSignature = physicalPackages
    .map((v) => `${v.pack_size}::${Boolean(v.skuManual)}`)
    .join("|");

  useEffect(() => {
    if (entryMode !== "single") return;
    const suggested = buildVariantSkusForProduct({
      productName: form.name.trim() || "Product",
      isCombo: false,
      variants: physicalPackages.map((v) => ({
        pack_size: v.pack_size || "STD",
        name: v.pack_size || "Standard",
      })),
      existingCatalogSkus,
    });

    setPhysicalPackages((prev) => {
      let changed = false;
      const next = prev.map((v, idx) => {
        if (v.skuManual) return v;
        const target =
          form.name.trim() && v.pack_size.trim() ? suggested[idx] : "";
        if (v.sku === target) return v;
        changed = true;
        return { ...v, sku: target };
      });
      return changed ? next : prev;
    });
  }, [entryMode, form.name, variantSignature, existingCatalogSkus]);

  const handleModeChange = (nextMode: EntryMode) => {
    setEntryMode(nextMode);
    if (nextMode === "combo") {
      if (comboCategory) {
        setForm((prev) => ({ ...prev, category_id: comboCategory.id }));
      }
    } else if (comboCategory && form.category_id === comboCategory.id) {
      setForm((prev) => ({
        ...prev,
        category_id: firstSingleCategory?.id || "",
      }));
    }
  };

  const handleCategoryDropdownChange = (selectedId: string) => {
    const selectedCategory = categories.find((c) => c.id === selectedId);
    if (selectedCategory && isComboPackCategoryName(selectedCategory.name)) {
      setForm((prev) => ({ ...prev, category_id: selectedId }));
      setEntryMode("combo");
      return;
    }
    setForm((prev) => ({ ...prev, category_id: selectedId }));
  };

  const handleComboCountChange = (rawCount: number) => {
    const clamped = Math.max(MIN_COMBO_ITEMS, Math.min(MAX_COMBO_ITEMS, rawCount));
    setComboCount(clamped);
    setComboSlots((prev) =>
      Array.from({ length: clamped }, (_, idx) => prev[idx] ?? { variantId: "", quantity: 1 })
    );
  };

  const updateComboSlot = (idx: number, patch: Partial<ComboSlotSelection>) => {
    setComboSlots((prev) =>
      prev.map((slot, i) => (i === idx ? { ...slot, ...patch } : slot))
    );
  };

  const resolvedComboInputs = useMemo(() => {
    return comboSlots
      .map((slot) => {
        const option = slot.variantId ? variantLookup.get(slot.variantId) : undefined;
        if (!option) return null;
        return {
          variantId: option.id,
          productName: option.productName,
          packSize: option.packSize,
          costPrice: option.costPrice,
          currentStock: option.currentStock,
          quantity: Math.max(1, Math.floor(slot.quantity || 1)),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [comboSlots, variantLookup]);

  const comboSummary = useMemo(
    () => calculateComboPackSummary(resolvedComboInputs),
    [resolvedComboInputs]
  );

  const allComboSlotsFilled =
    comboSlots.length === comboCount &&
    comboSlots.every((slot) => Boolean(slot.variantId) && slot.quantity >= 1);

  // Add a new physical package row
  const addPhysicalPackageRow = () => {
    const newIdx = physicalPackages.length;
    setPhysicalPackages([
      ...physicalPackages,
      {
        pack_size: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        ready_made_stock: "",
        tax_rate: 18,
      },
    ]);
    setTierPricingMap((prev) => ({
      ...prev,
      [newIdx]: { retail_price: "", wholesale_price: "", reseller_price: "" },
    }));
  };

  const removePhysicalPackageRow = (idx: number) => {
    if (physicalPackages.length <= 1) {
      toast.error("At least one physical package format is required.");
      return;
    }
    setPhysicalPackages(physicalPackages.filter((_, i) => i !== idx));

    // Shift pricing map keys
    const newMap: Record<number, TierPricingEntry> = {};
    let cursor = 0;
    for (let i = 0; i < physicalPackages.length; i++) {
      if (i === idx) continue;
      newMap[cursor] = tierPricingMap[i] || {
        retail_price: "",
        wholesale_price: "",
        reseller_price: "",
      };
      cursor++;
    }
    setTierPricingMap(newMap);
  };

  const updateTierPrice = (
    pkgIdx: number,
    field: "retail_price" | "wholesale_price" | "reseller_price",
    value: number | ""
  ) => {
    setTierPricingMap((prev) => ({
      ...prev,
      [pkgIdx]: {
        ...(prev[pkgIdx] || { retail_price: "", wholesale_price: "", reseller_price: "" }),
        [field]: value,
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.sku.trim()) {
      toast.error("Please fill in product name and base SKU");
      return;
    }

    if (entryMode === "combo") {
      if (!allComboSlotsFilled || !comboSummary.packSizeLabel) {
        toast.error(`Please select all ${comboCount} products included in this combo pack`);
        return;
      }
      if (comboSellingPrice === "" || Number(comboSellingPrice) < 0) {
        toast.error("Please enter a valid selling price for this combo pack");
        return;
      }

      const descriptionLines = [`Includes: ${comboSummary.componentsSummary}`];
      if (form.description.trim()) {
        descriptionLines.push(form.description.trim());
      }

      setSubmitting(true);
      try {
        await createProduct({
          name: form.name.trim(),
          sku: form.sku.trim(),
          hsn: form.hsn.trim() || undefined,
          description: descriptionLines.join("\n"),
          category_id: comboCategory?.id || form.category_id || undefined,
          combo_items: resolvedComboInputs.map((item) => ({
            variant_id: item.variantId,
            quantity: item.quantity,
          })),
          variants: [
            {
              pack_size: comboSummary.packSizeLabel,
              name: comboSummary.packSizeLabel,
              sku: form.sku.trim(),
              cost_price: comboSummary.totalCostPrice,
              selling_price: Number(comboSellingPrice) || 0,
              tax_rate: Number(comboTaxRate) || 0,
            },
          ],
        });
        toast.success(`Combo pack "${form.name.trim()}" created!`);
        router.push("/products");
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to create combo pack");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Single Product Validation
    const activePackages = physicalPackages.filter((p) => p.pack_size.trim().length > 0);
    if (activePackages.length === 0 && (!hasBulkLiquid || !bulkLiquidLiters)) {
      toast.error("Please add at least one physical package or enter bulk liquid quantity.");
      return;
    }

    // Prepare Variants Array for API
    const finalVariants: Array<{
      pack_size: string;
      name: string;
      sku: string;
      cost_price: number;
      selling_price: number;
      tax_rate: number;
      opening_stock: number;
    }> = [];

    const tierPricingRecords: Record<
      string,
      { wholesale_price?: number; reseller_price?: number; retail_price?: number }
    > = {};

    // 1. If bulk liquid is configured and included as a variant
    if (hasBulkLiquid && (bulkLiquidLiters !== "" || bulkLiquidCostPerLiter !== "") && includeBulkAsVariant) {
      const bulkSku = `${form.sku.trim()}-BULK-LOOSE`;
      const bulkCost = Number(bulkLiquidCostPerLiter) || 0;
      const bulkSell = Number(looseRefillRetailPrice) || bulkCost;
      const bulkStock = Math.max(0, Number(bulkLiquidLiters) || 0);

      finalVariants.push({
        pack_size: "Loose Refill (L)",
        name: "Loose Refill (Bulk Liquid)",
        sku: bulkSku,
        cost_price: bulkCost,
        selling_price: bulkSell,
        tax_rate: 18,
        opening_stock: bulkStock,
      });

      tierPricingRecords[bulkSku] = {
        retail_price: bulkSell,
        wholesale_price: bulkCost,
      };
      tierPricingRecords["Loose Refill (L)"] = tierPricingRecords[bulkSku];
    }

    // 2. Add physical packages
    for (let i = 0; i < physicalPackages.length; i++) {
      const pkg = physicalPackages[i];
      if (!pkg.pack_size.trim()) continue;

      const pricing = tierPricingMap[i] || { retail_price: "", wholesale_price: "", reseller_price: "" };
      const costPrice = Number(pkg.cost_price) || 0;
      // Default selling price is Retail Price, fallback to Wholesale Price or Cost
      const retailPrice = pricing.retail_price !== "" ? Number(pricing.retail_price) : 0;
      const wholesalePrice = pricing.wholesale_price !== "" ? Number(pricing.wholesale_price) : undefined;
      const resellerPrice = pricing.reseller_price !== "" ? Number(pricing.reseller_price) : undefined;
      const finalSellingPrice = retailPrice > 0 ? retailPrice : (wholesalePrice ?? costPrice);
      const readyMadeStock = Math.max(0, Number(pkg.ready_made_stock) || 0);

      finalVariants.push({
        pack_size: pkg.pack_size.trim(),
        name: pkg.pack_size.trim(),
        sku: pkg.sku.trim(),
        cost_price: costPrice,
        selling_price: finalSellingPrice,
        tax_rate: Number(pkg.tax_rate) || 18,
        opening_stock: readyMadeStock, // Logged once directly into inventory!
      });

      tierPricingRecords[pkg.sku.trim()] = {
        retail_price: retailPrice > 0 ? retailPrice : undefined,
        wholesale_price: wholesalePrice,
        reseller_price: resellerPrice,
      };
      tierPricingRecords[pkg.pack_size.trim()] = tierPricingRecords[pkg.sku.trim()];
    }

    if (finalVariants.length === 0) {
      toast.error("Please add at least one valid package size with a name.");
      return;
    }

    const encodedTiers = encodeTierPricing({
      tiers: tierPricingRecords,
      bulk_liquid: hasBulkLiquid
        ? {
            quantity_liters: Number(bulkLiquidLiters) || 0,
            cost_per_liter: Number(bulkLiquidCostPerLiter) || 0,
            retail_selling_price: Number(looseRefillRetailPrice) || 0,
          }
        : undefined,
    });

    setSubmitting(true);
    try {
      await createProduct({
        name: form.name.trim(),
        sku: form.sku.trim(),
        hsn: form.hsn.trim() || undefined,
        description: form.description.trim() || undefined,
        category_id: form.category_id || undefined,
        tier_pricing: encodedTiers,
        variants: finalVariants,
      });

      toast.success(
        `Product "${form.name.trim()}" created with ${finalVariants.length} variant(s)!`
      );
      router.push("/products");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create product");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen pb-16">
      <TopHeader
        title={entryMode === "combo" ? "Add Combo Pack" : "Add New Product"}
        subtitle={
          entryMode === "combo"
            ? "Bundle existing products with auto-calculated pack size and cost price"
            : "Define physical chemical assets, ready-made pack stock, and customer pricing"
        }
      />

      <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto">
        <div>
          <Link
            href="/products"
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Cancel and back to products</span>
          </Link>
        </div>

        {/* Product Mode Switcher */}
        <fieldset className="bg-white/55 backdrop-blur-xl rounded-[28px] p-2 border border-white/65">
          <legend className="sr-only">Product Type</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              htmlFor={`${baseId}-mode-single`}
              className={`flex items-center gap-3 px-4 py-3 rounded-[22px] cursor-pointer transition-colors ${
                entryMode === "single"
                  ? "bg-black text-white shadow-sm"
                  : "bg-white/85 text-neutral-800 border border-black/10 hover:bg-white"
              }`}
            >
              <input
                id={`${baseId}-mode-single`}
                type="radio"
                name="product-entry-mode"
                value="single"
                checked={entryMode === "single"}
                onChange={() => handleModeChange("single")}
                className="sr-only"
              />
              <Package
                className={`w-4 h-4 shrink-0 ${
                  entryMode === "single" ? "text-[#D4F732]" : "text-neutral-600"
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold leading-tight">Physical Product &amp; Packaging</p>
                <p
                  className={`text-[11px] leading-tight mt-0.5 ${
                    entryMode === "single" ? "text-neutral-300" : "text-neutral-500"
                  }`}
                >
                  Bulk chemical tank, ready-made packs &amp; tier pricing
                </p>
              </div>
            </label>

            <label
              htmlFor={`${baseId}-mode-combo`}
              className={`flex items-center gap-3 px-4 py-3 rounded-[22px] cursor-pointer transition-colors ${
                entryMode === "combo"
                  ? "bg-black text-white shadow-sm"
                  : "bg-white/85 text-neutral-800 border border-black/10 hover:bg-white"
              }`}
            >
              <input
                id={`${baseId}-mode-combo`}
                type="radio"
                name="product-entry-mode"
                value="combo"
                checked={entryMode === "combo"}
                onChange={() => handleModeChange("combo")}
                className="sr-only"
              />
              <Boxes
                className={`w-4 h-4 shrink-0 ${
                  entryMode === "combo" ? "text-[#D4F732]" : "text-neutral-600"
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold leading-tight">Combo Pack</p>
                <p
                  className={`text-[11px] leading-tight mt-0.5 ${
                    entryMode === "combo" ? "text-neutral-300" : "text-neutral-500"
                  }`}
                >
                  Bundle catalog products (auto size &amp; cost)
                </p>
              </div>
            </label>
          </div>
        </fieldset>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* General Information */}
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-white/40">
              <Layers className="w-5 h-5 text-neutral-700" />
              <h2 className="text-base font-normal text-neutral-900">
                {entryMode === "combo" ? "Combo Pack Details" : "Product Specifications"}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="min-w-0">
                <label
                  htmlFor={`${baseId}-name`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  Product Name *
                </label>
                <input
                  id={`${baseId}-name`}
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Laundry Liquid"
                  required
                  className="w-full h-11 px-4 text-base sm:text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div className="min-w-0">
                <div className="flex items-center justify-between mb-1.5 gap-2">
                  <label
                    htmlFor={`${baseId}-category`}
                    className="block text-xs font-normal text-neutral-700"
                  >
                    Category
                  </label>
                  <Link
                    href="/categories"
                    className="text-[11px] font-medium text-neutral-600 hover:text-black underline shrink-0"
                  >
                    Manage categories
                  </Link>
                </div>

                <StyledSelect
                  id={`${baseId}-category`}
                  aria-label="Product Category"
                  value={form.category_id}
                  onChange={(e) => handleCategoryDropdownChange(e.target.value)}
                  disabled={loadingInitial}
                  className="w-full h-11 pl-4 text-base sm:text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                >
                  {categories.length === 0 ? (
                    <option value="">
                      {loadingInitial ? "Loading categories..." : "Uncategorised"}
                    </option>
                  ) : (
                    <>
                      <option value="">Uncategorised</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </>
                  )}
                </StyledSelect>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${baseId}-sku`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  Base SKU Code *
                </label>
                <input
                  id={`${baseId}-sku`}
                  type="text"
                  value={form.sku}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setBaseSkuManual(val.trim().length > 0);
                    setForm({ ...form, sku: val });
                  }}
                  placeholder="e.g. TQR-LL"
                  required
                  className="w-full h-11 px-4 text-base sm:text-xs font-mono bg-white/85 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${baseId}-hsn`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  HSN / SAC Code
                </label>
                <input
                  id={`${baseId}-hsn`}
                  type="text"
                  value={form.hsn}
                  onChange={(e) => setForm({ ...form, hsn: e.target.value })}
                  placeholder="Optional HSN (e.g. 3402)"
                  className="w-full h-11 px-4 text-base sm:text-xs font-mono bg-white/85 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div className="sm:col-span-2 min-w-0">
                <label
                  htmlFor={`${baseId}-desc`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  Product Notes / Description
                </label>
                <textarea
                  id={`${baseId}-desc`}
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  rows={2}
                  placeholder="Formulation details, packaging specifications, application areas..."
                  className="w-full p-3.5 text-base sm:text-xs bg-white/85 rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>
          </div>

          {entryMode === "combo" ? (
            /* Combo Mode preserved */
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
              <h2 className="text-base font-normal text-neutral-900">
                Combo Items Selection
              </h2>
              <div className="space-y-3">
                {comboSlots.map((slot, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-8 min-w-0">
                      <StyledSelect
                        value={slot.variantId}
                        onChange={(e) => updateComboSlot(idx, { variantId: e.target.value })}
                        className="h-10 py-0 text-xs bg-white rounded-xl border border-black/10"
                      >
                        <option value="">Select Catalog Product</option>
                        {catalogVariants.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.productName} — {item.packSize}
                          </option>
                        ))}
                      </StyledSelect>
                    </div>
                    <div className="sm:col-span-4 min-w-0">
                      <input
                        type="number"
                        min="1"
                        value={slot.quantity}
                        onChange={(e) =>
                          updateComboSlot(idx, {
                            quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                          })
                        }
                        className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="pt-2">
                <label className="block text-xs font-normal text-neutral-700 mb-1">
                  Combo Selling Price (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={comboSellingPrice}
                  onChange={(e) =>
                    setComboSellingPrice(e.target.value === "" ? "" : Number(e.target.value))
                  }
                  className="w-full h-11 px-4 text-xs bg-white rounded-full border border-black/10 text-neutral-900"
                />
              </div>
            </div>
          ) : (
            <>
              {/* STAGE 1: Physical Inventory & Production Cost */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-6">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-medium flex items-center justify-center">
                      1
                    </span>
                    <div>
                      <h2 className="text-base font-normal text-neutral-900">
                        Physical Assets &amp; Manufacturing Cost
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Record raw chemical liquid in your tank and ready-made packages on hand
                      </p>
                    </div>
                  </div>
                </div>

                {/* Part A: Bulk Chemical Liquid (Storage Tank) */}
                <div className="p-5 rounded-2xl bg-sky-50/70 border border-sky-200/70 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-sky-950">
                      <Droplets className="w-4 h-4 text-sky-600 shrink-0" />
                      <span>Bulk Chemical Liquid (Storage Tank / Drum)</span>
                    </div>

                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hasBulkLiquid}
                        onChange={(e) => setHasBulkLiquid(e.target.checked)}
                        className="rounded accent-sky-600 w-3.5 h-3.5 cursor-pointer"
                      />
                      <span className="text-[11px] font-medium text-sky-900">I have bulk chemical liquid</span>
                    </label>
                  </div>

                  {hasBulkLiquid && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Bulk Liquid Quantity (Liters) *
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={bulkLiquidLiters}
                            onChange={(e) =>
                              setBulkLiquidLiters(
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            placeholder="e.g. 90"
                            className="w-full h-10 pl-3 pr-10 text-xs bg-white rounded-xl border border-sky-200 text-neutral-900 font-semibold"
                          />
                          <span className="absolute right-3 top-2.5 text-xs text-neutral-500 font-medium">
                            Liters
                          </span>
                        </div>
                        <p className="text-[10px] text-sky-800 font-light mt-1">
                          Measured strictly in Liters (L). No KG.
                        </p>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Chemical Liquid Cost / Liter (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={bulkLiquidCostPerLiter}
                          onChange={(e) =>
                            setBulkLiquidCostPerLiter(
                              e.target.value === "" ? "" : Number(e.target.value)
                            )
                          }
                          placeholder="e.g. 46.80"
                          className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-sky-200 text-neutral-900"
                        />
                        <p className="text-[10px] text-sky-800 font-light mt-1">
                          Raw liquid cost without packaging material.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Part B: Physical Ready-Made Packages Table */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-neutral-800">
                        Ready-Made Physical Packages
                      </h3>
                      <p className="text-[11px] text-neutral-500 font-light">
                        Enter each packet size, manufacturing cost, and ready stock. Initial stock is entered only here.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={addPhysicalPackageRow}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-all cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Add Physical Package</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {physicalPackages.map((pkg, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-2xl bg-white/80 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                      >
                        <div className="sm:col-span-4 min-w-0">
                          <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                            Package Format / Size *
                          </label>
                          <input
                            type="text"
                            required
                            value={pkg.pack_size}
                            onChange={(e) => {
                              const copy = [...physicalPackages];
                              copy[idx].pack_size = e.target.value;
                              setPhysicalPackages(copy);
                            }}
                            placeholder="e.g. 1 Liter Pouch"
                            className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-medium"
                          />
                        </div>

                        <div className="sm:col-span-3 min-w-0">
                          <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                            Production Cost (₹) *
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={pkg.cost_price}
                            onChange={(e) => {
                              const copy = [...physicalPackages];
                              copy[idx].cost_price =
                                e.target.value === "" ? "" : Number(e.target.value);
                              setPhysicalPackages(copy);
                            }}
                            placeholder="e.g. 49.80"
                            className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                          />
                        </div>

                        <div className="sm:col-span-3 min-w-0">
                          <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                            Ready-Made Stock (Units)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={pkg.ready_made_stock}
                            onChange={(e) => {
                              const copy = [...physicalPackages];
                              copy[idx].ready_made_stock =
                                e.target.value === "" ? "" : Number(e.target.value);
                              setPhysicalPackages(copy);
                            }}
                            placeholder="e.g. 10 (or 0)"
                            className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                          />
                        </div>

                        <div className="sm:col-span-2 flex items-center justify-end pb-1">
                          <button
                            type="button"
                            onClick={() => removePhysicalPackageRow(idx)}
                            className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                            title="Remove package"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* STAGE 2: Customer Category Pricing Matrix */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-medium flex items-center justify-center">
                      2
                    </span>
                    <div>
                      <h2 className="text-base font-normal text-neutral-900">
                        Customer Category Pricing Matrix
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Set your selling prices for Wholesalers, Retailers, and Resellers. Stock is not re-entered.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Tier Switcher Pills */}
                <div className="flex flex-wrap items-center gap-2 p-1.5 bg-black/[0.04] rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setActivePricingTab("wholesaler")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activePricingTab === "wholesaler"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Wholesaler Pricing</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePricingTab("retailer")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activePricingTab === "retailer"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>Retailer Pricing</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActivePricingTab("reseller")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activePricingTab === "reseller"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    <span>Reseller Pricing</span>
                  </button>
                </div>

                {/* Tab 1: Wholesaler Pricing */}
                {activePricingTab === "wholesaler" && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 flex items-center justify-between text-xs text-emerald-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>Wholesaler Pricing: Wholesalers always buy With Packaging included.</span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-200 text-emerald-900 font-semibold">
                        With Packaging
                      </span>
                    </div>

                    <div className="space-y-2">
                      {physicalPackages.map((pkg, idx) => {
                        const pricing = tierPricingMap[idx] || {
                          retail_price: "",
                          wholesale_price: "",
                          reseller_price: "",
                        };
                        return (
                          <div
                            key={idx}
                            className="p-3.5 rounded-2xl bg-white/80 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                          >
                            <div className="sm:col-span-4 min-w-0">
                              <span className="text-xs font-medium text-neutral-900 block truncate">
                                {pkg.pack_size || `Package #${idx + 1}`}
                              </span>
                              <span className="text-[11px] text-neutral-500 font-light">
                                Production Cost: ₹{pkg.cost_price || 0}
                              </span>
                            </div>

                            <div className="sm:col-span-4 min-w-0">
                              <span className="text-[11px] text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                                ✓ Cost Includes Packaging
                              </span>
                            </div>

                            <div className="sm:col-span-4 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Wholesale Selling Price (₹) *
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={pricing.wholesale_price}
                                onChange={(e) =>
                                  updateTierPrice(
                                    idx,
                                    "wholesale_price",
                                    e.target.value === "" ? "" : Number(e.target.value)
                                  )
                                }
                                placeholder="e.g. 58.00"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Tab 2: Retailer Pricing */}
                {activePricingTab === "retailer" && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/70 flex items-center justify-between text-xs text-amber-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Store className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Retailer Pricing: Retailers can buy loose refills or packaged pouches.</span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-900 font-semibold">
                        Refill / Retail
                      </span>
                    </div>

                    {/* Loose chemical refill rate */}
                    {hasBulkLiquid && (
                      <div className="p-3.5 rounded-2xl bg-white/90 border border-amber-200/90 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                        <div className="sm:col-span-6 min-w-0">
                          <span className="text-xs font-medium text-neutral-900 block">
                            Loose Refill Rate (Customer Brings Container)
                          </span>
                          <span className="text-[11px] text-neutral-500 font-light">
                            Cost: ₹{bulkLiquidCostPerLiter || 0} / Liter (Without Packaging)
                          </span>
                        </div>

                        <div className="sm:col-span-6 min-w-0">
                          <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                            Loose Selling Price / Liter (₹)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={looseRefillRetailPrice}
                            onChange={(e) =>
                              setLooseRefillRetailPrice(
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            placeholder="e.g. 62.00"
                            className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                          />
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      {physicalPackages.map((pkg, idx) => {
                        const pricing = tierPricingMap[idx] || {
                          retail_price: "",
                          wholesale_price: "",
                          reseller_price: "",
                        };
                        return (
                          <div
                            key={idx}
                            className="p-3.5 rounded-2xl bg-white/80 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                          >
                            <div className="sm:col-span-6 min-w-0">
                              <span className="text-xs font-medium text-neutral-900 block truncate">
                                {pkg.pack_size || `Package #${idx + 1}`} (Packaged Pack)
                              </span>
                              <span className="text-[11px] text-neutral-500 font-light">
                                Production Cost: ₹{pkg.cost_price || 0}
                              </span>
                            </div>

                            <div className="sm:col-span-6 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Retail Selling Price (₹)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={pricing.retail_price}
                                onChange={(e) =>
                                  updateTierPrice(
                                    idx,
                                    "retail_price",
                                    e.target.value === "" ? "" : Number(e.target.value)
                                  )
                                }
                                placeholder="e.g. 65.00"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Tab 3: Reseller Pricing */}
                {activePricingTab === "reseller" && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/70 flex items-center justify-between text-xs text-indigo-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Handshake className="w-4 h-4 text-indigo-700 shrink-0" />
                        <span>Reseller Pricing: Negotiated distributor prices for resellers.</span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-200 text-indigo-900 font-semibold">
                        Reseller Tier
                      </span>
                    </div>

                    <div className="space-y-2">
                      {physicalPackages.map((pkg, idx) => {
                        const pricing = tierPricingMap[idx] || {
                          retail_price: "",
                          wholesale_price: "",
                          reseller_price: "",
                        };
                        return (
                          <div
                            key={idx}
                            className="p-3.5 rounded-2xl bg-white/80 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                          >
                            <div className="sm:col-span-6 min-w-0">
                              <span className="text-xs font-medium text-neutral-900 block truncate">
                                {pkg.pack_size || `Package #${idx + 1}`}
                              </span>
                              <span className="text-[11px] text-neutral-500 font-light">
                                Production Cost: ₹{pkg.cost_price || 0}
                              </span>
                            </div>

                            <div className="sm:col-span-6 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Reseller Selling Price (₹)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={pricing.reseller_price}
                                onChange={(e) =>
                                  updateTierPrice(
                                    idx,
                                    "reseller_price",
                                    e.target.value === "" ? "" : Number(e.target.value)
                                  )
                                }
                                placeholder="e.g. 60.00"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="px-8 h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal flex items-center justify-center gap-2 hover:bg-neutral-800 active:scale-95 transition-all shadow-sm disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4 text-[#D4F732]" />
              <span>
                {submitting
                  ? "Saving..."
                  : entryMode === "combo"
                  ? "Save Combo Pack"
                  : "Save Product & Inventory"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
