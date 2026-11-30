"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Boxes,
  Building2,
  Droplets,
  Handshake,
  Layers,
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
import { buildBaseProductSku } from "@/lib/identifiers/codes";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";
const MIN_COMBO_ITEMS = 2;
const MAX_COMBO_ITEMS = 10;

type EntryMode = "single" | "combo";

// Section 1: Physical Pre-Packed Stock on Hand
interface PrePackedStockRow {
  id: string;
  capacity: string;
  quantity: number | "";
  cost_price: number | "";
}

// Section 2: Customer Category Package Row
interface CategoryPackageRow {
  id: string;
  capacity: string;
  sku: string;
  skuManual?: boolean;
  cost_price: number | "";
  selling_price: number | "";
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

function cleanCapacitySlug(capacity: string): string {
  const trimmed = capacity.trim().toUpperCase();
  if (!trimmed) return "STD";
  return trimmed
    .replace(/\s*LITERS?|\s*LITRES?/g, "L")
    .replace(/\s*MILLILITERS?|\s*MILLILITRES?|\s*ML/g, "ML")
    .replace(/\s*KILOGRAMS?|\s*KGS?|\s*KG/g, "KG")
    .replace(/\s*GRAMS?|\s*GM/g, "G")
    .replace(/[^A-Z0-9]/g, "");
}

function generateVariantSku(
  baseSku: string,
  tier: "WS" | "RET" | "RSL",
  capacity: string
): string {
  const cleanBase = baseSku.trim().toUpperCase() || "TQR-PROD";
  const slug = cleanCapacitySlug(capacity);
  return `${cleanBase}-${tier}-${slug}`;
}

function isCapacityMatch(a: string, b: string): boolean {
  const cleanA = cleanCapacitySlug(a);
  const cleanB = cleanCapacitySlug(b);
  return cleanA.length > 0 && cleanA === cleanB;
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

  // SECTION 1A: Bulk Chemical Liquid (Storage Tank) - Strictly Liters (L)
  const [hasBulkLiquid, setHasBulkLiquid] = useState(true);
  const [bulkLiquidLiters, setBulkLiquidLiters] = useState<number | "">("");
  const [bulkLiquidCostPerLiter, setBulkLiquidCostPerLiter] = useState<number | "">("");

  // SECTION 1B: Pre-Packed Ready-Made Packages on Hand (Only already sealed)
  const [prePackedPackages, setPrePackedPackages] = useState<PrePackedStockRow[]>([]);

  // SECTION 2: Customer Categories Packaging & Offerings
  const [activeCategoryTab, setActiveCategoryTab] = useState<"wholesaler" | "retailer" | "reseller">("wholesaler");

  const [wholesalerPackages, setWholesalerPackages] = useState<CategoryPackageRow[]>([
    { id: "ws-1", capacity: "", sku: "", skuManual: false, cost_price: "", selling_price: "" },
  ]);

  const [retailerPackages, setRetailerPackages] = useState<CategoryPackageRow[]>([
    { id: "ret-1", capacity: "", sku: "", skuManual: false, cost_price: "", selling_price: "" },
  ]);

  const [resellerPackages, setResellerPackages] = useState<CategoryPackageRow[]>([
    { id: "rsl-1", capacity: "", sku: "", skuManual: false, cost_price: "", selling_price: "" },
  ]);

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

  // Auto-generate standardized Base SKU (`TQR-[PROD]`)
  useEffect(() => {
    if (baseSkuManual) return;
    const nextBase = form.name.trim()
      ? buildBaseProductSku(form.name, { isCombo: entryMode === "combo" })
      : "";
    setForm((prev) => (prev.sku === nextBase ? prev : { ...prev, sku: nextBase }));
  }, [form.name, entryMode, baseSkuManual]);

  // Update auto-generated SKUs across categories when Base SKU changes
  useEffect(() => {
    if (entryMode !== "single" || !form.sku.trim()) return;
    const baseSku = form.sku.trim();

    setWholesalerPackages((prev) =>
      prev.map((item) =>
        !item.skuManual && item.capacity.trim()
          ? { ...item, sku: generateVariantSku(baseSku, "WS", item.capacity) }
          : item
      )
    );

    setRetailerPackages((prev) =>
      prev.map((item) =>
        !item.skuManual && item.capacity.trim()
          ? { ...item, sku: generateVariantSku(baseSku, "RET", item.capacity) }
          : item
      )
    );

    setResellerPackages((prev) =>
      prev.map((item) =>
        !item.skuManual && item.capacity.trim()
          ? { ...item, sku: generateVariantSku(baseSku, "RSL", item.capacity) }
          : item
      )
    );
  }, [form.sku, entryMode]);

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

  // Section 1 Pre-Packed Handlers
  const addPrePackedRow = () => {
    setPrePackedPackages((prev) => [
      ...prev,
      {
        id: `pp-${Date.now()}-${prev.length}`,
        capacity: "",
        quantity: "",
        cost_price: "",
      },
    ]);
  };

  const removePrePackedRow = (idx: number) => {
    setPrePackedPackages((prev) => prev.filter((_, i) => i !== idx));
  };

  // Section 2 Category Handlers
  const addWholesalerRow = () => {
    setWholesalerPackages((prev) => [
      ...prev,
      {
        id: `ws-${Date.now()}-${prev.length}`,
        capacity: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        selling_price: "",
      },
    ]);
  };

  const removeWholesalerRow = (idx: number) => {
    setWholesalerPackages((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateWholesalerRow = (idx: number, patch: Partial<CategoryPackageRow>) => {
    setWholesalerPackages((prev) => {
      const copy = [...prev];
      const item = { ...copy[idx], ...patch };
      if (patch.capacity !== undefined && !item.skuManual) {
        item.sku = patch.capacity.trim()
          ? generateVariantSku(form.sku, "WS", patch.capacity)
          : "";
      }
      copy[idx] = item;
      return copy;
    });
  };

  const addRetailerRow = () => {
    setRetailerPackages((prev) => [
      ...prev,
      {
        id: `ret-${Date.now()}-${prev.length}`,
        capacity: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        selling_price: "",
      },
    ]);
  };

  const removeRetailerRow = (idx: number) => {
    setRetailerPackages((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateRetailerRow = (idx: number, patch: Partial<CategoryPackageRow>) => {
    setRetailerPackages((prev) => {
      const copy = [...prev];
      const item = { ...copy[idx], ...patch };
      if (patch.capacity !== undefined && !item.skuManual) {
        item.sku = patch.capacity.trim()
          ? generateVariantSku(form.sku, "RET", patch.capacity)
          : "";
      }
      copy[idx] = item;
      return copy;
    });
  };

  const addResellerRow = () => {
    setResellerPackages((prev) => [
      ...prev,
      {
        id: `rsl-${Date.now()}-${prev.length}`,
        capacity: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        selling_price: "",
      },
    ]);
  };

  const removeResellerRow = (idx: number) => {
    setResellerPackages((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateResellerRow = (idx: number, patch: Partial<CategoryPackageRow>) => {
    setResellerPackages((prev) => {
      const copy = [...prev];
      const item = { ...copy[idx], ...patch };
      if (patch.capacity !== undefined && !item.skuManual) {
        item.sku = patch.capacity.trim()
          ? generateVariantSku(form.sku, "RSL", patch.capacity)
          : "";
      }
      copy[idx] = item;
      return copy;
    });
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

    // Single Product Validation:
    const activePrePacked = prePackedPackages.filter((p) => p.capacity.trim().length > 0);
    const activeWholesale = wholesalerPackages.filter((p) => p.capacity.trim().length > 0);
    const activeRetail = retailerPackages.filter((p) => p.capacity.trim().length > 0);
    const activeReseller = resellerPackages.filter((p) => p.capacity.trim().length > 0);

    const hasAnySection2Packages =
      activeWholesale.length > 0 || activeRetail.length > 0 || activeReseller.length > 0;

    if (
      !hasAnySection2Packages &&
      (!hasBulkLiquid || !bulkLiquidLiters) &&
      activePrePacked.length === 0
    ) {
      toast.error(
        "Please enter bulk liquid quantity or add package offerings under Wholesaler, Retailer, or Reseller."
      );
      return;
    }

    // Assemble Variants to Save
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

    // 1. Bulk chemical liquid variant (if present)
    if (hasBulkLiquid && (bulkLiquidLiters !== "" || bulkLiquidCostPerLiter !== "")) {
      const bulkSku = `${form.sku.trim()}-BULK-LOOSE`;
      const bulkCost = Number(bulkLiquidCostPerLiter) || 0;
      const bulkStock = Math.max(0, Number(bulkLiquidLiters) || 0);

      finalVariants.push({
        pack_size: "Loose Refill (L)",
        name: "Loose Refill (Bulk Liquid)",
        sku: bulkSku,
        cost_price: bulkCost,
        selling_price: bulkCost,
        tax_rate: 18,
        opening_stock: bulkStock,
      });

      tierPricingRecords[bulkSku] = {
        retail_price: bulkCost,
        wholesale_price: bulkCost,
      };
      tierPricingRecords["Loose Refill (L)"] = tierPricingRecords[bulkSku];
    }

    // 2. Track which pre-packed items have been matched to assign opening stock
    const usedPrePackedIndices = new Set<number>();

    // 3. Wholesaler Packages
    for (const pkg of activeWholesale) {
      const cost = Number(pkg.cost_price) || 0;
      const sell = Number(pkg.selling_price) || 0;
      const sku =
        pkg.sku.trim() || generateVariantSku(form.sku.trim(), "WS", pkg.capacity);

      // Match against pre-packed stock on hand from Section 1
      let openingStock = 0;
      for (let i = 0; i < prePackedPackages.length; i++) {
        if (!usedPrePackedIndices.has(i) && isCapacityMatch(prePackedPackages[i].capacity, pkg.capacity)) {
          openingStock = Math.max(0, Number(prePackedPackages[i].quantity) || 0);
          usedPrePackedIndices.add(i);
          break;
        }
      }

      finalVariants.push({
        pack_size: pkg.capacity.trim(),
        name: `${pkg.capacity.trim()} (Wholesale WP)`,
        sku,
        cost_price: cost,
        selling_price: sell,
        tax_rate: 18,
        opening_stock: openingStock,
      });

      tierPricingRecords[sku] = {
        wholesale_price: sell,
      };
      tierPricingRecords[pkg.capacity.trim()] = {
        ...(tierPricingRecords[pkg.capacity.trim()] || {}),
        wholesale_price: sell,
      };
    }

    // 4. Retailer Packages
    for (const pkg of activeRetail) {
      const cost = Number(pkg.cost_price) || 0;
      const sell = Number(pkg.selling_price) || 0;
      const sku =
        pkg.sku.trim() || generateVariantSku(form.sku.trim(), "RET", pkg.capacity);

      // Match against remaining pre-packed stock on hand from Section 1
      let openingStock = 0;
      for (let i = 0; i < prePackedPackages.length; i++) {
        if (!usedPrePackedIndices.has(i) && isCapacityMatch(prePackedPackages[i].capacity, pkg.capacity)) {
          openingStock = Math.max(0, Number(prePackedPackages[i].quantity) || 0);
          usedPrePackedIndices.add(i);
          break;
        }
      }

      finalVariants.push({
        pack_size: pkg.capacity.trim(),
        name: `${pkg.capacity.trim()} (Retail WOP)`,
        sku,
        cost_price: cost,
        selling_price: sell,
        tax_rate: 18,
        opening_stock: openingStock,
      });

      tierPricingRecords[sku] = {
        retail_price: sell,
      };
      tierPricingRecords[pkg.capacity.trim()] = {
        ...(tierPricingRecords[pkg.capacity.trim()] || {}),
        retail_price: sell,
      };
    }

    // 5. Reseller Packages
    for (const pkg of activeReseller) {
      const cost = Number(pkg.cost_price) || 0;
      const sell = Number(pkg.selling_price) || 0;
      const sku =
        pkg.sku.trim() || generateVariantSku(form.sku.trim(), "RSL", pkg.capacity);

      // Match against remaining pre-packed stock on hand from Section 1
      let openingStock = 0;
      for (let i = 0; i < prePackedPackages.length; i++) {
        if (!usedPrePackedIndices.has(i) && isCapacityMatch(prePackedPackages[i].capacity, pkg.capacity)) {
          openingStock = Math.max(0, Number(prePackedPackages[i].quantity) || 0);
          usedPrePackedIndices.add(i);
          break;
        }
      }

      finalVariants.push({
        pack_size: pkg.capacity.trim(),
        name: `${pkg.capacity.trim()} (Reseller WOP)`,
        sku,
        cost_price: cost,
        selling_price: sell,
        tax_rate: 18,
        opening_stock: openingStock,
      });

      tierPricingRecords[sku] = {
        reseller_price: sell,
      };
      tierPricingRecords[pkg.capacity.trim()] = {
        ...(tierPricingRecords[pkg.capacity.trim()] || {}),
        reseller_price: sell,
      };
    }

    // 6. Any unmatched Pre-Packed stock from Section 1 (ensure stock is never lost)
    for (let i = 0; i < prePackedPackages.length; i++) {
      if (!usedPrePackedIndices.has(i)) {
        const pp = prePackedPackages[i];
        if (!pp.capacity.trim()) continue;
        const ppQty = Math.max(0, Number(pp.quantity) || 0);
        if (ppQty <= 0) continue;
        const ppCost = Number(pp.cost_price) || 0;
        const ppSku = `${form.sku.trim()}-STK-${cleanCapacitySlug(pp.capacity)}`;

        finalVariants.push({
          pack_size: pp.capacity.trim(),
          name: `${pp.capacity.trim()} (Pre-Packed Stock)`,
          sku: ppSku,
          cost_price: ppCost,
          selling_price: ppCost,
          tax_rate: 18,
          opening_stock: ppQty,
        });
      }
    }

    if (finalVariants.length === 0) {
      toast.error("Please add at least one valid package size or enter bulk liquid quantity.");
      return;
    }

    const encodedTiers = encodeTierPricing({
      tiers: tierPricingRecords,
      bulk_liquid: hasBulkLiquid
        ? {
            quantity_liters: Number(bulkLiquidLiters) || 0,
            cost_per_liter: Number(bulkLiquidCostPerLiter) || 0,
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
                  Bulk chemical tank, ready-made packs &amp; tier packaging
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
            /* Combo Mode */
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/40">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">
                    Combo Items Selection
                  </h2>
                  <p className="text-xs text-neutral-500 font-light">
                    Select 2 to 10 products bundled into this combo pack
                  </p>
                </div>
                <div className="flex items-center gap-1 bg-white/70 rounded-full p-1 border border-black/10">
                  {[2, 3, 4, 5, 6].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => handleComboCountChange(count)}
                      className={`px-2.5 py-1 text-xs rounded-full transition-colors cursor-pointer ${
                        comboCount === count
                          ? "bg-black text-white font-medium shadow-sm"
                          : "text-neutral-600 hover:text-black"
                      }`}
                    >
                      {count} items
                    </button>
                  ))}
                </div>
              </div>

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
              {/* SECTION 1: Physical Inventory on Hand */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-6">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-medium flex items-center justify-center">
                      1
                    </span>
                    <div>
                      <h2 className="text-base font-normal text-neutral-900">
                        Section 1: Initial Physical Inventory on Hand
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Record raw chemical liquid in your tank and ready-made packages already packed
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
                      <span className="text-[11px] font-medium text-sky-900">
                        I have bulk chemical liquid
                      </span>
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
                            className="w-full h-10 pl-3 pr-16 text-xs bg-white rounded-xl border border-sky-200 text-neutral-900 font-semibold"
                          />
                          <span className="absolute right-3 top-2.5 text-xs text-sky-700 font-medium">
                            Liters
                          </span>
                        </div>
                        <p className="text-[10px] text-sky-800 font-light mt-1">
                          Measured strictly in Liters (L). No KG option.
                        </p>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Liquid Cost / Liter (₹)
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
                          Cost price of chemical liquid only. No selling price here.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Part B: Pre-Packed Ready-Made Packages on Hand */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-neutral-800">
                        Pre-Packed Ready Stock on Hand (Already Sealed)
                      </h3>
                      <p className="text-[11px] text-neutral-500 font-light">
                        Only enter packages that you have already packed and sealed (e.g. 10 pouches of 1 Liter). If none are packed yet, leave empty.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={addPrePackedRow}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-all cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Add Pre-Packed Stock</span>
                    </button>
                  </div>

                  {prePackedPackages.length === 0 ? (
                    <div className="p-4 rounded-2xl border border-dashed border-black/15 text-center text-xs text-neutral-500 bg-black/[0.01]">
                      No pre-packed packages added yet. If you have finished pouches or bottles ready on your shelf, click &quot;+ Add Pre-Packed Stock&quot;.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {prePackedPackages.map((pkg, idx) => (
                        <div
                          key={pkg.id || idx}
                          className="p-3.5 rounded-2xl bg-white/80 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                        >
                          <div className="sm:col-span-4 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Package Capacity / Size *
                            </label>
                            <input
                              type="text"
                              required
                              value={pkg.capacity}
                              onChange={(e) => {
                                const copy = [...prePackedPackages];
                                copy[idx].capacity = e.target.value;
                                setPrePackedPackages(copy);
                              }}
                              placeholder="e.g. 1 Liter Pouch"
                              className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-medium"
                            />
                          </div>

                          <div className="sm:col-span-3 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Total Cost / Pack (₹) *
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={pkg.cost_price}
                              onChange={(e) => {
                                const copy = [...prePackedPackages];
                                copy[idx].cost_price =
                                  e.target.value === "" ? "" : Number(e.target.value);
                                setPrePackedPackages(copy);
                              }}
                              placeholder={
                                pkg.capacity.trim()
                                  ? `Total cost for ${pkg.capacity.trim()}`
                                  : "e.g. 49.80 (full pack)"
                              }
                              className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                            />
                            <p className="text-[10px] text-neutral-500 font-light mt-0.5">
                              Whole pack cost (not per L/kg)
                            </p>
                          </div>

                          <div className="sm:col-span-3 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Quantity on Hand (Units) *
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={pkg.quantity}
                              onChange={(e) => {
                                const copy = [...prePackedPackages];
                                copy[idx].quantity =
                                  e.target.value === "" ? "" : Number(e.target.value);
                                setPrePackedPackages(copy);
                              }}
                              placeholder="e.g. 10"
                              className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                            />
                          </div>

                          <div className="sm:col-span-2 flex items-center justify-end pb-1">
                            <button
                              type="button"
                              onClick={() => removePrePackedRow(idx)}
                              className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                              title="Remove pre-packed package"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION 2: Customer Categories Packaging & Pricing Offerings */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-medium flex items-center justify-center">
                      2
                    </span>
                    <div>
                      <h2 className="text-base font-normal text-neutral-900">
                        Section 2: Customer Categories Packaging &amp; Offerings
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Add the packages offered to Wholesalers, Retailers, and Resellers with automatic SKUs, cost prices, and selling prices
                      </p>
                    </div>
                  </div>
                </div>

                {/* Important Package Pricing Rule Banner */}
                <div className="p-3.5 rounded-2xl bg-sky-50/80 border border-sky-200/80 flex items-start gap-2.5 text-xs text-sky-950 font-normal">
                  <span className="text-base shrink-0">💡</span>
                  <div>
                    <span className="font-semibold text-sky-900 block mb-0.5">
                      Total Package Pricing Rule (Whole Capacity, NOT per Liter / KG)
                    </span>
                    <span className="text-[11px] text-sky-800 leading-relaxed block">
                      All cost and selling prices entered below are the <strong>TOTAL price for that whole package capacity</strong>. For example, if you enter a <strong>5 Liter package</strong>, enter the total cost of all 5 Liters and the total selling price of all 5 Liters (<strong>do NOT enter per-liter or per-kg rates</strong>).
                    </span>
                  </div>
                </div>

                {/* Category Switcher Tabs */}
                <div className="flex flex-wrap items-center gap-2 p-1.5 bg-black/[0.04] rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setActiveCategoryTab("wholesaler")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeCategoryTab === "wholesaler"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Wholesaler Packages</span>
                    {wholesalerPackages.filter((p) => p.capacity.trim()).length > 0 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
                          activeCategoryTab === "wholesaler"
                            ? "bg-white/20 text-white"
                            : "bg-black/10 text-neutral-800"
                        }`}
                      >
                        {wholesalerPackages.filter((p) => p.capacity.trim()).length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveCategoryTab("retailer")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeCategoryTab === "retailer"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>Retailer Packages</span>
                    {retailerPackages.filter((p) => p.capacity.trim()).length > 0 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
                          activeCategoryTab === "retailer"
                            ? "bg-white/20 text-white"
                            : "bg-black/10 text-neutral-800"
                        }`}
                      >
                        {retailerPackages.filter((p) => p.capacity.trim()).length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveCategoryTab("reseller")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeCategoryTab === "reseller"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    <span>Reseller Packages</span>
                    {resellerPackages.filter((p) => p.capacity.trim()).length > 0 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
                          activeCategoryTab === "reseller"
                            ? "bg-white/20 text-white"
                            : "bg-black/10 text-neutral-800"
                        }`}
                      >
                        {resellerPackages.filter((p) => p.capacity.trim()).length}
                      </span>
                    )}
                  </button>
                </div>

                {/* TAB 1: WHOLESALER */}
                {activeCategoryTab === "wholesaler" && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 flex items-center justify-between text-xs text-emerald-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>
                          Wholesaler Packages: Wholesalers always buy with packaging. Enter the total cost &amp; selling price for the whole package (WITH PACKAGING).
                        </span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-200 text-emerald-900 font-semibold shrink-0">
                        With Packaging (WP)
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-neutral-800">
                        Wholesale Package Offerings
                      </h3>
                      <button
                        type="button"
                        onClick={addWholesalerRow}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-700 text-white text-xs font-normal hover:bg-emerald-800 transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ Add Wholesaler Package</span>
                      </button>
                    </div>

                    {wholesalerPackages.length === 0 ? (
                      <div className="p-6 rounded-2xl border border-dashed border-emerald-200 text-center text-xs text-neutral-500 bg-emerald-50/20">
                        No wholesaler packages added. Click &quot;+ Add Wholesaler Package&quot; to define package sizes sold to wholesalers (e.g. 1L, 2L, 5L Can).
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {wholesalerPackages.map((pkg, idx) => (
                          <div
                            key={pkg.id || idx}
                            className="p-4 rounded-2xl bg-white/85 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                          >
                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Packet Capacity / Size *
                              </label>
                              <input
                                type="text"
                                required
                                value={pkg.capacity}
                                onChange={(e) =>
                                  updateWholesalerRow(idx, { capacity: e.target.value })
                                }
                                placeholder="e.g. 5 Liters Can"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>

                            <div className="sm:col-span-2 min-w-0">
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-normal text-neutral-700">
                                  Variant SKU
                                </label>
                                <span className="text-[10px] text-neutral-400 font-light">Auto</span>
                              </div>
                              <input
                                type="text"
                                value={pkg.sku}
                                onChange={(e) =>
                                  updateWholesalerRow(idx, {
                                    sku: e.target.value.toUpperCase(),
                                    skuManual: true,
                                  })
                                }
                                placeholder="e.g. TQR-LL-WS-5LCAN"
                                className="w-full h-10 px-3 text-xs font-mono bg-white rounded-xl border border-black/10 text-neutral-800"
                              />
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Cost (WP) ₹ *`
                                  : "Total Pack Cost (WP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.cost_price}
                                onChange={(e) =>
                                  updateWholesalerRow(idx, {
                                    cost_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total cost for ${pkg.capacity.trim()}`
                                    : "e.g. 240.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                              />
                              <p className="text-[10px] text-neutral-500 font-light mt-0.5">
                                Whole package cost (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Selling (WP) ₹ *`
                                  : "Total Pack Selling (WP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.selling_price}
                                onChange={(e) =>
                                  updateWholesalerRow(idx, {
                                    selling_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total selling for ${pkg.capacity.trim()}`
                                    : "e.g. 275.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-emerald-300 text-emerald-950 font-bold"
                              />
                              <p className="text-[10px] text-emerald-800 font-light mt-0.5">
                                Whole package price (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-1 flex items-center justify-end pb-1">
                              <button
                                type="button"
                                onClick={() => removeWholesalerRow(idx)}
                                className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                title="Remove package"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: RETAILER */}
                {activeCategoryTab === "retailer" && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/70 flex items-center justify-between text-xs text-amber-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Store className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>
                          Retailer Packages: Retailers buy without packaging (loose refills / own containers). Enter the total cost &amp; selling price for the whole package (WITHOUT PACKAGING).
                        </span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-900 font-semibold shrink-0">
                        Without Packaging (WOP)
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-neutral-800">
                        Retailer Package Offerings
                      </h3>
                      <button
                        type="button"
                        onClick={addRetailerRow}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-amber-700 text-white text-xs font-normal hover:bg-amber-800 transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ Add Retailer Package</span>
                      </button>
                    </div>

                    {retailerPackages.length === 0 ? (
                      <div className="p-6 rounded-2xl border border-dashed border-amber-200 text-center text-xs text-neutral-500 bg-amber-50/20">
                        No retailer packages added. Click &quot;+ Add Retailer Package&quot; to define package sizes sold to retailers (e.g. 1L, 2L, 5L, 10L, 25L, 50L).
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {retailerPackages.map((pkg, idx) => (
                          <div
                            key={pkg.id || idx}
                            className="p-4 rounded-2xl bg-white/85 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                          >
                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Packet Capacity / Size *
                              </label>
                              <input
                                type="text"
                                required
                                value={pkg.capacity}
                                onChange={(e) =>
                                  updateRetailerRow(idx, { capacity: e.target.value })
                                }
                                placeholder="e.g. 5 Liters"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>

                            <div className="sm:col-span-2 min-w-0">
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-normal text-neutral-700">
                                  Variant SKU
                                </label>
                                <span className="text-[10px] text-neutral-400 font-light">Auto</span>
                              </div>
                              <input
                                type="text"
                                value={pkg.sku}
                                onChange={(e) =>
                                  updateRetailerRow(idx, {
                                    sku: e.target.value.toUpperCase(),
                                    skuManual: true,
                                  })
                                }
                                placeholder="e.g. TQR-LL-RET-5L"
                                className="w-full h-10 px-3 text-xs font-mono bg-white rounded-xl border border-black/10 text-neutral-800"
                              />
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Cost (WOP) ₹ *`
                                  : "Total Pack Cost (WOP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.cost_price}
                                onChange={(e) =>
                                  updateRetailerRow(idx, {
                                    cost_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total cost for ${pkg.capacity.trim()}`
                                    : "e.g. 234.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-medium"
                              />
                              <p className="text-[10px] text-neutral-500 font-light mt-0.5">
                                Whole package cost (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Selling (WOP) ₹ *`
                                  : "Total Pack Selling (WOP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.selling_price}
                                onChange={(e) =>
                                  updateRetailerRow(idx, {
                                    selling_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total selling for ${pkg.capacity.trim()}`
                                    : "e.g. 310.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-amber-300 text-amber-950 font-bold"
                              />
                              <p className="text-[10px] text-amber-800 font-light mt-0.5">
                                Whole package price (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-1 flex items-center justify-end pb-1">
                              <button
                                type="button"
                                onClick={() => removeRetailerRow(idx)}
                                className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                title="Remove package"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: RESELLER */}
                {activeCategoryTab === "reseller" && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/70 flex items-center justify-between text-xs text-indigo-950 font-medium">
                      <div className="flex items-center gap-2">
                        <Handshake className="w-4 h-4 text-indigo-700 shrink-0" />
                        <span>
                          Reseller Packages: Resellers buy products without packaging. Enter the total cost &amp; selling price for the whole package (WITHOUT PACKAGING).
                        </span>
                      </div>
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-200 text-indigo-900 font-semibold shrink-0">
                        Without Packaging (WOP)
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-neutral-800">
                        Reseller Package Offerings
                      </h3>
                      <button
                        type="button"
                        onClick={addResellerRow}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-indigo-700 text-white text-xs font-normal hover:bg-indigo-800 transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ Add Reseller Package</span>
                      </button>
                    </div>

                    {resellerPackages.length === 0 ? (
                      <div className="p-6 rounded-2xl border border-dashed border-indigo-200 text-center text-xs text-neutral-500 bg-indigo-50/20">
                        No reseller packages added. Click &quot;+ Add Reseller Package&quot; to define package sizes sold to resellers (e.g. 1L, 2L, 5L without packaging).
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {resellerPackages.map((pkg, idx) => (
                          <div
                            key={pkg.id || idx}
                            className="p-4 rounded-2xl bg-white/85 border border-black/10 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                          >
                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Packet Capacity / Size *
                              </label>
                              <input
                                type="text"
                                required
                                value={pkg.capacity}
                                onChange={(e) =>
                                  updateResellerRow(idx, { capacity: e.target.value })
                                }
                                placeholder="e.g. 5 Liters"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-semibold"
                              />
                            </div>

                            <div className="sm:col-span-2 min-w-0">
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-normal text-neutral-700">
                                  Variant SKU
                                </label>
                                <span className="text-[10px] text-neutral-400 font-light">Auto</span>
                              </div>
                              <input
                                type="text"
                                value={pkg.sku}
                                onChange={(e) =>
                                  updateResellerRow(idx, {
                                    sku: e.target.value.toUpperCase(),
                                    skuManual: true,
                                  })
                                }
                                placeholder="e.g. TQR-LL-RSL-5L"
                                className="w-full h-10 px-3 text-xs font-mono bg-white rounded-xl border border-black/10 text-neutral-800"
                              />
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Cost (WOP) ₹ *`
                                  : "Total Pack Cost (WOP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.cost_price}
                                onChange={(e) =>
                                  updateResellerRow(idx, {
                                    cost_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total cost for ${pkg.capacity.trim()}`
                                    : "e.g. 234.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-medium"
                              />
                              <p className="text-[10px] text-neutral-500 font-light mt-0.5">
                                Whole package cost (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-3 min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1 truncate">
                                {pkg.capacity.trim()
                                  ? `Total ${pkg.capacity.trim()} Selling (WOP) ₹ *`
                                  : "Total Pack Selling (WOP) ₹ *"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={pkg.selling_price}
                                onChange={(e) =>
                                  updateResellerRow(idx, {
                                    selling_price:
                                      e.target.value === "" ? "" : Number(e.target.value),
                                  })
                                }
                                placeholder={
                                  pkg.capacity.trim()
                                    ? `Total selling for ${pkg.capacity.trim()}`
                                    : "e.g. 280.00 (full 5L)"
                                }
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-indigo-300 text-indigo-950 font-bold"
                              />
                              <p className="text-[10px] text-indigo-800 font-light mt-0.5">
                                Whole package price (not per L/kg)
                              </p>
                            </div>

                            <div className="sm:col-span-1 flex items-center justify-end pb-1">
                              <button
                                type="button"
                                onClick={() => removeResellerRow(idx)}
                                className="p-2 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                                title="Remove package"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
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
