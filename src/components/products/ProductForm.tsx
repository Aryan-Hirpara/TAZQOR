"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Boxes,
  Building2,
  Droplets,
  FlaskConical,
  Handshake,
  Layers,
  Loader2,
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
import {
  buildStandardProductPayload,
  type CategoryPackageRow,
  cleanCapacitySlug,
  type ComboSlotSelection,
  type EntryMode,
  generatePhysicalVariantSku,
  hydrateProductFormState,
  isCapacityMatch,
  type PrePackedStockRow,
} from "@/lib/products/product-editor";
import type { PrePackedPackagingType } from "@/lib/products/tier-pricing";
import {
  formatVariantPackDisplay,
  isInternalStockVariant,
} from "@/lib/products/variant-category";
import {
  createProduct,
  getProductForEdit,
  getProducts,
  updateFullProduct,
} from "@/lib/services/products";
import { createClient } from "@/lib/supabase/client";
import { buildBaseProductSku } from "@/lib/identifiers/codes";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";
const MIN_COMBO_ITEMS = 2;
const MAX_COMBO_ITEMS = 10;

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
  packagingType?: PrePackedPackagingType | null;
  costPrice: number;
  sellingPrice: number;
  taxRate: number;
  currentStock: number;
}

type TierKey = "wholesaler" | "retailer" | "reseller";

const TIER_UI_CONFIG: Record<
  TierKey,
  {
    code: "WS" | "RET" | "RSL";
    label: string;
    badge: string;
    pouchEmptyText: string;
    bottleEmptyText: string;
    reminder: string;
    capacityPlaceholder: string;
    pouchSkuPlaceholder: string;
    bottleSkuPlaceholder: string;
    costPlaceholder: string;
    sellPlaceholder: string;
    Icon: typeof Building2;
  }
> = {
  wholesaler: {
    code: "WS",
    label: "Wholesaler",
    badge: "With Pkg",
    pouchEmptyText: 'No pouch packages priced for Wholesaler yet.',
    bottleEmptyText: 'No bottle packages priced for Wholesaler yet.',
    reminder: "Wholesaler prices (With Packaging). Shares physical stock & SKU TQR-[PROD]-[SIZE]-[PCH|BTL].",
    capacityPlaceholder: "e.g. 1L or 5L",
    pouchSkuPlaceholder: "e.g. TQR-LL-1L-PCH",
    bottleSkuPlaceholder: "e.g. TQR-DW-250ML-BTL",
    costPlaceholder: "50.30",
    sellPlaceholder: "58.00",
    Icon: Building2,
  },
  retailer: {
    code: "RET",
    label: "Retailer",
    badge: "No Pkg",
    pouchEmptyText: 'No non-packaging items priced for Retailer yet.',
    bottleEmptyText: 'No bottle packages priced for Retailer yet.',
    reminder: "Retailer prices (Without Packaging). Shares physical stock & SKU TQR-[PROD]-[SIZE]-[PCH|BTL].",
    capacityPlaceholder: "e.g. 1L or 250ml",
    pouchSkuPlaceholder: "e.g. TQR-LL-1L-PCH",
    bottleSkuPlaceholder: "e.g. TQR-WP-1L-BTL",
    costPlaceholder: "46.80",
    sellPlaceholder: "62.00",
    Icon: Store,
  },
  reseller: {
    code: "RSL",
    label: "Reseller",
    badge: "No Pkg",
    pouchEmptyText: 'No non-packaging items priced for Reseller yet.',
    bottleEmptyText: 'No bottle packages priced for Reseller yet.',
    reminder: "Reseller prices (Without Packaging). Shares physical stock & SKU TQR-[PROD]-[SIZE]-[PCH|BTL].",
    capacityPlaceholder: "e.g. 5L or 25L",
    pouchSkuPlaceholder: "e.g. TQR-LL-5L-PCH",
    bottleSkuPlaceholder: "e.g. TQR-DW-1L-BTL",
    costPlaceholder: "234.00",
    sellPlaceholder: "287.00",
    Icon: Handshake,
  },
};

const PRE_PACKED_UI_CONFIG: Record<
  PrePackedPackagingType,
  {
    label: string;
    subtitle: string;
    addLabel: string;
    emptyText: string;
    capacityPlaceholder: string;
    costPlaceholder: string;
    qtyPlaceholder: string;
    pillClass: string;
    badgeLabel: string;
  }
> = {
  pouch: {
    label: "Pouch Packaging",
    subtitle: "Sealed stand-up / spout pouches already ready on hand",
    addLabel: "Add Pouch",
    emptyText: "No pre-packed pouches added yet.",
    capacityPlaceholder: "e.g. 1L or 500ml",
    costPlaceholder: "50.30",
    qtyPlaceholder: "10",
    pillClass: "bg-emerald-100/90 text-emerald-800 border-emerald-200",
    badgeLabel: "Pouch",
  },
  bottle: {
    label: "Bottle Packaging",
    subtitle: "Filled & sealed bottles already ready on hand",
    addLabel: "Add Bottle",
    emptyText: "No pre-packed bottles added yet.",
    capacityPlaceholder: "e.g. 250ml or 1L",
    costPlaceholder: "26.78",
    qtyPlaceholder: "10",
    pillClass: "bg-sky-100/90 text-sky-800 border-sky-200",
    badgeLabel: "Bottle",
  },
};

const SECTION2_PKG_UI_CONFIG: Record<
  PrePackedPackagingType,
  {
    label: string;
    addLabel: string;
    pillClass: string;
    badgeLabel: string;
  }
> = {
  pouch: {
    label: "Non-Packaging",
    addLabel: "Add Non-Packaging",
    pillClass: "bg-emerald-100/90 text-emerald-800 border-emerald-200",
    badgeLabel: "Non-Packaging",
  },
  bottle: {
    label: "Bottle Packaging",
    addLabel: "Add Bottle",
    pillClass: "bg-sky-100/90 text-sky-800 border-sky-200",
    badgeLabel: "Bottle",
  },
};

export function ProductForm({ productId }: { productId?: string }) {
  const isEditMode = Boolean(productId);
  const router = useRouter();
  const baseId = useId();
  const [entryMode, setEntryMode] = useState<EntryMode>("single");
  const [submitting, setSubmitting] = useState(false);
  const [notFound, setNotFound] = useState(false);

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
  const [bulkLiquidVariantId, setBulkLiquidVariantId] = useState<string | undefined>(undefined);
  const [bulkLiquidLiters, setBulkLiquidLiters] = useState<number | "">("");
  const [bulkLiquidCostPerLiter, setBulkLiquidCostPerLiter] = useState<number | "">("");

  // SECTION 1B: Pre-Packed Ready-Made Packages on Hand (Only already sealed)
  const [prePackedPackages, setPrePackedPackages] = useState<PrePackedStockRow[]>([]);

  // SECTION 2: Customer Categories Packaging & Offerings
  const [activeCategoryTab, setActiveCategoryTab] = useState<TierKey>("wholesaler");

  const [wholesalerPackages, setWholesalerPackages] = useState<CategoryPackageRow[]>([]);
  const [retailerPackages, setRetailerPackages] = useState<CategoryPackageRow[]>([]);
  const [resellerPackages, setResellerPackages] = useState<CategoryPackageRow[]>([]);

  // Combo mode state
  const [comboVariantId, setComboVariantId] = useState<string | undefined>(undefined);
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
      setNotFound(false);
      try {
        const supabase = createClient();
        const [{ data: catData, error: catError }, products, editProduct] = await Promise.all([
          supabase
            .from("categories")
            .select("id, name, sort_order")
            .eq("business_id", BUSINESS_ID)
            .order("sort_order", { ascending: true })
            .order("name", { ascending: true }),
          getProducts().catch(() => []),
          productId ? getProductForEdit(productId).catch(() => null) : Promise.resolve(null),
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

        const flattened: CatalogVariantOption[] = [];
        for (const product of products) {
          if (isComboPackCategoryName(product.category_name)) continue;
          if (productId && product.id === productId) continue;
          for (const variant of product.variants || []) {
            if (isInternalStockVariant(variant)) continue;
            flattened.push({
              id: variant.id,
              productId: product.id,
              productName: product.name,
              categoryName: product.category_name || "Uncategorised",
              packSize: variant.pack_size || variant.name || variant.sku,
              sku: variant.sku,
              packagingType: variant.packaging_type ?? null,
              costPrice: Number(variant.cost_price) || 0,
              sellingPrice: Number(variant.selling_price) || 0,
              taxRate: Number(variant.tax_rate) || 0,
              currentStock: Number(variant.current_stock) || 0,
            });
          }
        }
        setCatalogVariants(flattened);

        if (productId) {
          if (!editProduct) {
            setNotFound(true);
            return;
          }
          const hydrated = hydrateProductFormState(editProduct);
          setEntryMode(hydrated.entryMode);
          setForm({
            name: hydrated.name,
            category_id: hydrated.category_id,
            sku: hydrated.sku,
            hsn: hydrated.hsn,
            description: hydrated.description,
          });
          setBaseSkuManual(hydrated.baseSkuManual);
          setHasBulkLiquid(hydrated.hasBulkLiquid);
          setBulkLiquidVariantId(hydrated.bulkLiquidVariantId);
          setBulkLiquidLiters(hydrated.bulkLiquidLiters);
          setBulkLiquidCostPerLiter(hydrated.bulkLiquidCostPerLiter);
          setPrePackedPackages(hydrated.prePackedPackages);
          setWholesalerPackages(hydrated.wholesalerPackages);
          setRetailerPackages(hydrated.retailerPackages);
          setResellerPackages(hydrated.resellerPackages);
          setComboVariantId(hydrated.comboVariantId);
          setComboCount(hydrated.comboCount);
          setComboSlots(hydrated.comboSlots);
          setComboSellingPrice(hydrated.comboSellingPrice);
          setComboTaxRate(hydrated.comboTaxRate);

          // Focus the first non-empty category tab when editing so packages are immediately visible
          if (hydrated.wholesalerPackages.length > 0) {
            setActiveCategoryTab("wholesaler");
          } else if (hydrated.retailerPackages.length > 0) {
            setActiveCategoryTab("retailer");
          } else if (hydrated.resellerPackages.length > 0) {
            setActiveCategoryTab("reseller");
          }
        } else {
          const defaultSingleCat =
            catList.find((c) => !isComboPackCategoryName(c.name)) || catList[0];
          if (defaultSingleCat) {
            setForm((prev) => ({
              ...prev,
              category_id: prev.category_id || defaultSingleCat.id,
            }));
          }
        }
      } catch (err) {
        console.warn("Could not load product form metadata", err);
      } finally {
        setLoadingInitial(false);
      }
    }

    loadInitialData();
  }, [productId]);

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

  // Auto-generate standardized Base SKU (`TQR-[PROD]`) when creating or cleared
  useEffect(() => {
    if (baseSkuManual) return;
    const nextBase = form.name.trim()
      ? buildBaseProductSku(form.name, { isCombo: entryMode === "combo" })
      : "";
    setForm((prev) => (prev.sku === nextBase ? prev : { ...prev, sku: nextBase }));
  }, [form.name, entryMode, baseSkuManual]);

  // Update auto-generated shared physical SKUs across categories when Base SKU changes
  useEffect(() => {
    if (entryMode !== "single" || !form.sku.trim()) return;
    const baseSku = form.sku.trim();

    const syncTierSkus = (prev: CategoryPackageRow[]) =>
      prev.map((item) =>
        !item.skuManual && !item.variantId && item.capacity.trim()
          ? {
              ...item,
              sku: generatePhysicalVariantSku(baseSku, item.capacity, item.packagingType),
            }
          : item
      );

    setWholesalerPackages((prev) => syncTierSkus(prev));
    setRetailerPackages((prev) => syncTierSkus(prev));
    setResellerPackages((prev) => syncTierSkus(prev));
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
  const addPrePackedRow = (packagingType: PrePackedPackagingType) => {
    setPrePackedPackages((prev) => [
      ...prev,
      {
        id: `pp-${packagingType}-${Date.now()}-${prev.length}`,
        packagingType,
        capacity: "",
        quantity: "",
        cost_price: "",
      },
    ]);
  };

  const removePrePackedRow = (idx: number) => {
    setPrePackedPackages((prev) => prev.filter((_, i) => i !== idx));
  };

  const tierStateMap: Record<
    TierKey,
    [CategoryPackageRow[], React.Dispatch<React.SetStateAction<CategoryPackageRow[]>>]
  > = {
    wholesaler: [wholesalerPackages, setWholesalerPackages],
    retailer: [retailerPackages, setRetailerPackages],
    reseller: [resellerPackages, setResellerPackages],
  };

  const addTierRow = (tier: TierKey, packagingType: PrePackedPackagingType) => {
    const [, setter] = tierStateMap[tier];
    const code = TIER_UI_CONFIG[tier].code.toLowerCase();
    setter((prev) => [
      ...prev,
      {
        id: `${code}-${packagingType}-${Date.now()}-${prev.length}`,
        packagingType,
        capacity: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        selling_price: "",
      },
    ]);
  };

  const removeTierRow = (tier: TierKey, idx: number) => {
    const [, setter] = tierStateMap[tier];
    setter((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateTierRow = (tier: TierKey, idx: number, patch: Partial<CategoryPackageRow>) => {
    const [, setter] = tierStateMap[tier];
    setter((prev) => {
      const copy = [...prev];
      const item = { ...copy[idx], ...patch };
      if (
        (patch.capacity !== undefined || patch.packagingType !== undefined) &&
        !item.skuManual &&
        !item.variantId
      ) {
        item.sku = item.capacity.trim()
          ? generatePhysicalVariantSku(form.sku, item.capacity, item.packagingType)
          : "";
      }
      copy[idx] = item;
      return copy;
    });
  };

  const addSuggestedTierRow = (
    tier: TierKey,
    packagingType: PrePackedPackagingType,
    suggestion: {
      capacity: string;
      sku: string;
      variantId?: string;
      cost_price: number | "";
    }
  ) => {
    const [, setter] = tierStateMap[tier];
    const code = TIER_UI_CONFIG[tier].code.toLowerCase();
    setter((prev) => [
      ...prev,
      {
        id: `${code}-${packagingType}-${Date.now()}-${prev.length}`,
        variantId: suggestion.variantId,
        packagingType,
        capacity: suggestion.capacity,
        sku:
          suggestion.sku ||
          generatePhysicalVariantSku(form.sku, suggestion.capacity, packagingType),
        skuManual: Boolean(suggestion.variantId),
        cost_price: suggestion.cost_price,
        selling_price: "",
      },
    ]);
  };

  const getSuggestedPacksForTier = (
    tier: TierKey,
    packagingType: PrePackedPackagingType
  ) => {
    const [currentRows] = tierStateMap[tier];
    const seen = new Map<
      string,
      { key: string; capacity: string; sku: string; variantId?: string; cost_price: number | "" }
    >();

    for (const pp of prePackedPackages) {
      if (pp.packagingType !== packagingType || !pp.capacity.trim()) continue;
      const slug = cleanCapacitySlug(pp.capacity);
      if (!slug || seen.has(slug)) continue;
      seen.set(slug, {
        key: slug,
        capacity: pp.capacity.trim(),
        sku:
          pp.sku?.trim() ||
          generatePhysicalVariantSku(form.sku, pp.capacity, packagingType),
        variantId: pp.variantId && !pp.sku?.includes("-STK-") ? pp.variantId : undefined,
        cost_price: pp.cost_price,
      });
    }

    for (const otherTier of ["wholesaler", "retailer", "reseller"] as const) {
      if (otherTier === tier) continue;
      const [otherRows] = tierStateMap[otherTier];
      for (const row of otherRows) {
        if (row.packagingType !== packagingType || !row.capacity.trim()) continue;
        const slug = cleanCapacitySlug(row.capacity);
        if (!slug) continue;
        const existing = seen.get(slug);
        if (!existing) {
          seen.set(slug, {
            key: slug,
            capacity: row.capacity.trim(),
            sku:
              row.sku?.trim() ||
              generatePhysicalVariantSku(form.sku, row.capacity, packagingType),
            variantId: row.variantId,
            cost_price: row.cost_price,
          });
        } else {
          seen.set(slug, {
            ...existing,
            variantId: existing.variantId || row.variantId,
            sku: row.variantId && row.sku ? row.sku : existing.sku,
            cost_price: existing.cost_price !== "" ? existing.cost_price : row.cost_price,
          });
        }
      }
    }

    return Array.from(seen.values()).filter(
      (s) =>
        !currentRows.some(
          (r) =>
            r.packagingType === packagingType &&
            isCapacityMatch(r.capacity, s.capacity)
        )
    );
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

      const comboVariants = [
        {
          ...(comboVariantId ? { id: comboVariantId } : {}),
          pack_size: comboSummary.packSizeLabel,
          name: comboSummary.packSizeLabel,
          sku: form.sku.trim().toUpperCase(),
          cost_price: comboSummary.totalCostPrice,
          selling_price: Number(comboSellingPrice) || 0,
          tax_rate: Number(comboTaxRate) || 18,
          opening_stock: 0,
        },
      ];

      setSubmitting(true);
      try {
        if (isEditMode && productId) {
          await updateFullProduct(productId, {
            name: form.name.trim(),
            sku: form.sku.trim(),
            hsn: form.hsn.trim() || undefined,
            description: descriptionLines.join("\n"),
            category_id: comboCategory?.id || form.category_id || undefined,
            combo_items: resolvedComboInputs.map((item) => ({
              variant_id: item.variantId,
              quantity: item.quantity,
            })),
            variants: comboVariants,
          });
          toast.success(`Combo pack "${form.name.trim()}" updated!`);
        } else {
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
            variants: comboVariants,
          });
          toast.success(`Combo pack "${form.name.trim()}" created!`);
        }
        router.push("/products");
        router.refresh();
      } catch (err: unknown) {
        toast.error(
          err instanceof Error
            ? err.message
            : isEditMode
            ? "Failed to update combo pack"
            : "Failed to create combo pack"
        );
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
      (!hasBulkLiquid || (bulkLiquidLiters === "" && bulkLiquidCostPerLiter === "")) &&
      activePrePacked.length === 0
    ) {
      toast.error(
        "Please enter bulk liquid quantity or add package offerings under Wholesaler, Retailer, or Reseller."
      );
      return;
    }

    const { variants: finalVariants, tier_pricing: encodedTiers } = buildStandardProductPayload({
      baseSku: form.sku.trim(),
      hasBulkLiquid,
      bulkLiquidVariantId,
      bulkLiquidLiters,
      bulkLiquidCostPerLiter,
      prePackedPackages,
      wholesalerPackages,
      retailerPackages,
      resellerPackages,
    });

    if (finalVariants.length === 0) {
      toast.error("Please add at least one valid package size or enter bulk liquid quantity.");
      return;
    }

    setSubmitting(true);
    try {
      if (isEditMode && productId) {
        await updateFullProduct(productId, {
          name: form.name.trim(),
          sku: form.sku.trim(),
          hsn: form.hsn.trim() || undefined,
          description: form.description.trim() || undefined,
          category_id: form.category_id || undefined,
          tier_pricing: encodedTiers,
          variants: finalVariants,
        });
        toast.success(
          `Product "${form.name.trim()}" updated across ${finalVariants.length} variant(s)!`
        );
      } else {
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
      }

      router.push("/products");
      router.refresh();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : isEditMode
          ? "Failed to update product"
          : "Failed to create product"
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (isEditMode && loadingInitial) {
    return (
      <div className="min-h-screen p-12 flex flex-col items-center justify-center gap-3 text-xs text-neutral-500">
        <Loader2 className="w-6 h-6 animate-spin text-black" />
        <span>Loading product inventory &amp; pricing form...</span>
      </div>
    );
  }

  if (isEditMode && notFound) {
    return (
      <div className="min-h-screen p-12 text-center space-y-4">
        <AlertCircle className="w-10 h-10 mx-auto text-neutral-400" />
        <p className="text-sm font-medium text-neutral-800">Product not found</p>
        <Link
          href="/products"
          className="inline-flex items-center px-5 py-2.5 rounded-full bg-black text-white text-xs"
        >
          Back to Products
        </Link>
      </div>
    );
  }

  const activeTierCfg = TIER_UI_CONFIG[activeCategoryTab];
  const [activeTierRows] = tierStateMap[activeCategoryTab];

  return (
    <div className="min-h-screen pb-16">
      <TopHeader
        title={
          isEditMode
            ? entryMode === "combo"
              ? "Edit Combo Pack"
              : "Edit Product & Inventory"
            : entryMode === "combo"
            ? "Add Combo Pack"
            : "Add New Product"
        }
        subtitle={
          entryMode === "combo"
            ? "Bundle existing products with auto-calculated pack size and cost price"
            : isEditMode
            ? "Edit physical chemical stock, ready-made packs, and Wholesaler, Retailer & Reseller pricing"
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
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  rows={2}
                  placeholder="Formulation details, packaging specifications, application areas..."
                  className="w-full p-3.5 text-base sm:text-xs bg-white/85 rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>
          </div>

          {entryMode === "combo" ? (
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/40">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">Combo Items Selection</h2>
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
                        aria-label={`Combo item ${idx + 1}`}
                        value={slot.variantId}
                        onChange={(e) => updateComboSlot(idx, { variantId: e.target.value })}
                        className="h-10 py-0 text-xs bg-white rounded-xl border border-black/10"
                      >
                        <option value="">Select Catalog Product</option>
                        {catalogVariants.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.productName} — {formatVariantPackDisplay({
                              pack_size: item.packSize,
                              sku: item.sku,
                              packaging_type: item.packagingType,
                            })}
                          </option>
                        ))}
                      </StyledSelect>
                    </div>
                    <div className="sm:col-span-4 min-w-0">
                      <input
                        type="number"
                        min="1"
                        aria-label={`Combo item ${idx + 1} quantity`}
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
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-semibold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-base font-normal text-neutral-900">
                        Section 1: Physical Inventory on Hand
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Raw chemical liquid in your storage tank and any ready-made packages already packed
                      </p>
                    </div>
                  </div>
                </div>

                {/* Part A: Bulk Chemical Liquid (Storage Tank) */}
                <div className="p-5 rounded-[22px] bg-white/70 border border-black/5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-neutral-900">
                      <Droplets className="w-4 h-4 text-sky-600 shrink-0" />
                      <span>Bulk Chemical Liquid (Storage Tank / Drum)</span>
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hasBulkLiquid}
                        onChange={(e) => setHasBulkLiquid(e.target.checked)}
                        className="rounded accent-black w-3.5 h-3.5 cursor-pointer"
                      />
                      <span className="text-xs font-medium text-neutral-700">I have bulk liquid</span>
                    </label>
                  </div>

                  {hasBulkLiquid && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                      <div className="min-w-0">
                        <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                          Bulk Liquid Quantity (Liters) *
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            aria-label="Bulk Liquid Quantity (Liters)"
                            value={bulkLiquidLiters}
                            onChange={(e) =>
                              setBulkLiquidLiters(
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            placeholder="e.g. 90"
                            className="w-full h-11 pl-4 pr-16 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                          />
                          <span className="absolute right-4 top-3 text-xs text-neutral-500 font-medium">
                            Liters
                          </span>
                        </div>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                          Liquid Cost / Liter (₹)
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-3 text-xs text-neutral-400 select-none">
                            ₹
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label="Liquid Cost per Liter"
                            value={bulkLiquidCostPerLiter}
                            onChange={(e) =>
                              setBulkLiquidCostPerLiter(
                                e.target.value === "" ? "" : Number(e.target.value)
                              )
                            }
                            placeholder="46.80"
                            className="w-full h-11 pl-8 pr-4 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Part B: Pre-Packed Ready-Made Packages on Hand (Pouch vs Bottle) */}
                <div className="space-y-4">
                  <div>
                    <h3 className="text-xs font-semibold text-neutral-900">
                      Pre-Packed Ready Stock on Hand (Already Sealed)
                    </h3>
                    <p className="text-[11px] text-neutral-500 font-light">
                      Shared ready stock in Pouch or Bottle packaging — sold across all customer categories. Leave a category empty if none are packed.
                    </p>
                  </div>

                  <div className="space-y-4">
                    {(["pouch", "bottle"] as const).map((pkgType) => {
                      const cfg = PRE_PACKED_UI_CONFIG[pkgType];
                      const indexedRows = prePackedPackages
                        .map((pkg, idx) => ({ pkg, idx }))
                        .filter(({ pkg }) => pkg.packagingType === pkgType);
                      const totalUnits = indexedRows.reduce(
                        (sum, { pkg }) => sum + (Number(pkg.quantity) || 0),
                        0
                      );

                      return (
                        <div
                          key={pkgType}
                          className="p-4 sm:p-5 rounded-[22px] bg-white/60 border border-black/5 space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 ${cfg.pillClass}`}
                                >
                                  {pkgType === "bottle" ? (
                                    <FlaskConical className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <Package className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>{cfg.label}</span>
                                </span>
                                {indexedRows.length > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-black/[0.06] text-neutral-700 text-[10px] font-medium whitespace-nowrap shrink-0">
                                    {indexedRows.length} {indexedRows.length === 1 ? "pack" : "packs"} • {totalUnits} units
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-neutral-500 font-light">
                                {cfg.subtitle}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => addPrePackedRow(pkgType)}
                              className="self-start sm:self-auto flex items-center gap-1.5 px-3.5 h-8 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow-sm"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>{cfg.addLabel}</span>
                            </button>
                          </div>

                          {indexedRows.length === 0 ? (
                            <div className="p-4 rounded-[18px] border border-dashed border-black/10 text-center text-xs text-neutral-400 bg-white/40">
                              {cfg.emptyText}
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {indexedRows.map(({ pkg, idx }) => (
                                <div
                                  key={pkg.id || idx}
                                  className="p-3.5 rounded-[18px] bg-white/80 border border-black/5 hover:border-black/10 transition-all grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                                >
                                  <div className="sm:col-span-5 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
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
                                      placeholder={cfg.capacityPlaceholder}
                                      className="w-full h-11 px-4 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 font-medium focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                    />
                                  </div>

                                  <div className="sm:col-span-3 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                                      Cost Price / {cfg.badgeLabel} (₹) *
                                    </label>
                                    <div className="relative">
                                      <span className="absolute left-4 top-3 text-xs text-neutral-400 select-none">
                                        ₹
                                      </span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        value={pkg.cost_price}
                                        onChange={(e) => {
                                          const nextCost: number | "" =
                                            e.target.value === "" ? "" : Number(e.target.value);
                                          const copy = [...prePackedPackages];
                                          copy[idx].cost_price = nextCost;
                                          setPrePackedPackages(copy);
                                          if (pkg.variantId) {
                                            const syncTierCost = (rows: CategoryPackageRow[]) =>
                                              rows.map((r) =>
                                                r.variantId === pkg.variantId ? { ...r, cost_price: nextCost } : r
                                              );
                                            setWholesalerPackages(syncTierCost);
                                            setRetailerPackages(syncTierCost);
                                            setResellerPackages(syncTierCost);
                                          }
                                        }}
                                        placeholder={cfg.costPlaceholder}
                                        className="w-full h-11 pl-8 pr-4 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                      />
                                    </div>
                                  </div>

                                  <div className="sm:col-span-3 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                                      Quantity on Hand *
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      aria-label={`Pre-packed ${pkgType} quantity ${idx + 1}`}
                                      value={pkg.quantity}
                                      onChange={(e) => {
                                        const copy = [...prePackedPackages];
                                        copy[idx].quantity =
                                          e.target.value === "" ? "" : Number(e.target.value);
                                        setPrePackedPackages(copy);
                                      }}
                                      placeholder={cfg.qtyPlaceholder}
                                      className="w-full h-11 px-4 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                    />
                                  </div>

                                  <div className="sm:col-span-1 flex items-center justify-end sm:pt-6">
                                    <button
                                      type="button"
                                      onClick={() => removePrePackedRow(idx)}
                                      aria-label={`Remove ${pkgType} stock row`}
                                      className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-400 hover:text-rose-600 hover:bg-rose-50/80 transition-colors cursor-pointer"
                                      title={`Remove ${cfg.badgeLabel.toLowerCase()} stock`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* SECTION 2: Customer Categories Packaging & Pricing Offerings */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-semibold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-base font-normal text-neutral-900">
                        Section 2: Customer Categories Packaging &amp; Offerings
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Set Wholesaler, Retailer, and Reseller prices for each physical package (shares the same stock &amp; SKU)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Category Switcher Tabs */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap sm:inline-flex items-center gap-1.5 p-1.5 bg-black/[0.04] rounded-[22px] sm:rounded-full w-full sm:w-fit">
                    {(["wholesaler", "retailer", "reseller"] as const).map((tierKey) => {
                      const cfg = TIER_UI_CONFIG[tierKey];
                      const Icon = cfg.Icon;
                      const isActive = activeCategoryTab === tierKey;
                      const [tierList] = tierStateMap[tierKey];
                      return (
                        <button
                          key={tierKey}
                          type="button"
                          onClick={() => setActiveCategoryTab(tierKey)}
                          className={`flex-1 sm:flex-initial justify-center whitespace-nowrap flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-xs font-medium transition-all cursor-pointer ${
                            isActive
                              ? "bg-black text-white shadow-sm"
                              : "text-neutral-600 hover:text-black hover:bg-white/60"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{cfg.label}</span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold whitespace-nowrap shrink-0 ${
                              isActive ? "bg-white/20 text-white" : "bg-black/10 text-neutral-700"
                            }`}
                          >
                            {cfg.badge}
                            {tierList.length > 0 ? ` • ${tierList.length}` : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Sub-label reminder */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4 text-[11px] text-neutral-500 font-light px-1">
                  <span>{activeTierCfg.reminder}</span>
                  <span className="font-normal text-neutral-600 shrink-0">
                    * Full package price, not per L
                  </span>
                </div>

                {/* Active Tier Packages Categorized by Pouch (Wholesaler) / Non-Packaging (Retailer & Reseller) & Bottle */}
                <div className="space-y-4">
                  {(["pouch", "bottle"] as const).map((pkgType) => {
                    const pkgUi =
                      activeCategoryTab === "wholesaler" && pkgType === "pouch"
                        ? PRE_PACKED_UI_CONFIG.pouch
                        : SECTION2_PKG_UI_CONFIG[pkgType];
                    const indexedRows = activeTierRows
                      .map((pkg, idx) => ({ pkg, idx }))
                      .filter(({ pkg }) => pkg.packagingType === pkgType);
                    const emptyMsg =
                      pkgType === "pouch"
                        ? activeTierCfg.pouchEmptyText
                        : activeTierCfg.bottleEmptyText;
                    const skuPlaceholder =
                      pkgType === "pouch"
                        ? activeTierCfg.pouchSkuPlaceholder
                        : activeTierCfg.bottleSkuPlaceholder;
                    const quickSuggestions = getSuggestedPacksForTier(
                      activeCategoryTab,
                      pkgType
                    );

                    return (
                      <div
                        key={pkgType}
                        className="p-4 sm:p-5 rounded-[22px] bg-white/60 border border-black/5 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 ${pkgUi.pillClass}`}
                              >
                                {pkgType === "bottle" ? (
                                  <FlaskConical className="w-3 h-3 shrink-0" />
                                ) : (
                                  <Package className="w-3 h-3 shrink-0" />
                                )}
                                <span>{pkgUi.label}</span>
                              </span>
                              {indexedRows.length > 0 && (
                                <span className="px-2 py-0.5 rounded-full bg-black/[0.06] text-neutral-700 text-[10px] font-medium whitespace-nowrap shrink-0">
                                  {indexedRows.length} {indexedRows.length === 1 ? "pack" : "packs"}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-neutral-500 font-light">
                              {pkgUi.badgeLabel} offerings for {activeTierCfg.label} customers
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => addTierRow(activeCategoryTab, pkgType)}
                            aria-label={`Add ${activeTierCfg.label} ${pkgUi.badgeLabel} Package`}
                            className="self-start sm:self-auto flex items-center gap-1.5 px-3.5 h-8 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow-sm"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{pkgUi.addLabel}</span>
                          </button>
                        </div>

                        {quickSuggestions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[10px] text-neutral-500">
                              Quick-price existing {pkgUi.badgeLabel.toLowerCase()}:
                            </span>
                            {quickSuggestions.map((s) => (
                              <button
                                key={s.key}
                                type="button"
                                onClick={() =>
                                  addSuggestedTierRow(activeCategoryTab, pkgType, s)
                                }
                                className="px-2.5 py-1 rounded-full text-[10px] font-medium bg-black/[0.05] hover:bg-black hover:text-white text-neutral-700 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                + {s.capacity}
                              </button>
                            ))}
                          </div>
                        )}

                        {indexedRows.length === 0 ? (
                          <div className="p-4 rounded-[18px] border border-dashed border-black/10 text-center text-xs text-neutral-400 bg-white/40">
                            {emptyMsg}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {indexedRows.map(({ pkg, idx }) => {
                              const rowHasAnyData =
                                pkg.capacity.trim().length > 0 ||
                                pkg.cost_price !== "" ||
                                pkg.selling_price !== "";
                              return (
                                <div
                                  key={pkg.id || idx}
                                  className="p-4 rounded-[20px] bg-white/80 border border-black/5 hover:border-black/10 transition-all grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                                >
                                  <div className="sm:col-span-3 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                                      Package Capacity / Size *
                                    </label>
                                    <input
                                      type="text"
                                      required={rowHasAnyData}
                                      value={pkg.capacity}
                                      onChange={(e) =>
                                        updateTierRow(activeCategoryTab, idx, {
                                          capacity: e.target.value,
                                        })
                                      }
                                      placeholder={activeTierCfg.capacityPlaceholder}
                                      className="w-full h-11 px-3.5 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                    />
                                  </div>

                                  <div className="sm:col-span-4 min-w-0">
                                    <div className="flex items-center justify-between mb-1.5 gap-1">
                                      <label className="text-xs font-normal text-neutral-700">
                                        Variant SKU
                                      </label>
                                      <span className="text-[10px] text-neutral-400 whitespace-nowrap">
                                        {pkg.variantId
                                          ? pkg.preserveUniversal
                                            ? "Universal • Locked"
                                            : "Shared • Locked"
                                          : "Shared • Auto"}
                                      </span>
                                    </div>
                                    <input
                                      type="text"
                                      readOnly={Boolean(pkg.variantId)}
                                      title={
                                        pkg.variantId
                                          ? "Existing variant SKUs are permanent after creation"
                                          : undefined
                                      }
                                      value={pkg.sku}
                                      onChange={(e) => {
                                        if (pkg.variantId) return;
                                        updateTierRow(activeCategoryTab, idx, {
                                          sku: e.target.value.toUpperCase(),
                                          skuManual: true,
                                        });
                                      }}
                                      placeholder={skuPlaceholder}
                                      className={`w-full h-11 px-3.5 text-[11px] font-mono rounded-full border border-black/10 focus:outline-none focus:ring-2 focus:ring-[#D4F732] ${
                                        pkg.variantId
                                          ? "bg-neutral-100/80 text-neutral-500 cursor-not-allowed"
                                          : "bg-white/85 text-neutral-800"
                                      }`}
                                    />
                                  </div>

                                  <div className="sm:col-span-2 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                                      Cost Price (₹) *
                                    </label>
                                    <div className="relative">
                                      <span className="absolute left-3.5 top-3 text-xs text-neutral-400 select-none">
                                        ₹
                                      </span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        required={rowHasAnyData}
                                        value={pkg.cost_price}
                                        onChange={(e) =>
                                          updateTierRow(activeCategoryTab, idx, {
                                            cost_price:
                                              e.target.value === "" ? "" : Number(e.target.value),
                                          })
                                        }
                                        placeholder={activeTierCfg.costPlaceholder}
                                        className="w-full h-11 pl-7 pr-3 text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                      />
                                    </div>
                                  </div>

                                  <div className="sm:col-span-2 min-w-0">
                                    <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                                      Selling Price (₹) *
                                    </label>
                                    <div className="relative">
                                      <span className="absolute left-3.5 top-3 text-xs text-neutral-400 select-none">
                                        ₹
                                      </span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        required={rowHasAnyData}
                                        value={pkg.selling_price}
                                        onChange={(e) =>
                                          updateTierRow(activeCategoryTab, idx, {
                                            selling_price:
                                              e.target.value === "" ? "" : Number(e.target.value),
                                          })
                                        }
                                        placeholder={activeTierCfg.sellPlaceholder}
                                        className="w-full h-11 pl-7 pr-3 text-xs font-semibold bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                                      />
                                    </div>
                                  </div>

                                  <div className="sm:col-span-1 flex items-center justify-end sm:pt-6">
                                    <button
                                      type="button"
                                      onClick={() => removeTierRow(activeCategoryTab, idx)}
                                      aria-label={`Remove ${activeTierCfg.label} ${pkgUi.badgeLabel.toLowerCase()} package row`}
                                      className="w-10 h-10 rounded-full flex items-center justify-center text-neutral-400 hover:text-rose-600 hover:bg-rose-50/80 transition-colors cursor-pointer"
                                      title={`Remove ${pkgUi.badgeLabel.toLowerCase()} package`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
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
                  : isEditMode
                  ? entryMode === "combo"
                    ? "Save Combo Changes"
                    : "Save Changes & Update Inventory"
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
