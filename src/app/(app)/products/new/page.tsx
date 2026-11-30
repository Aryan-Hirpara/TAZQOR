"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Boxes,
  Building2,
  Calculator,
  Check,
  Droplets,
  Handshake,
  Layers,
  Lock,
  Package,
  Plus,
  Save,
  Sparkles,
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
type CustomerTier = "retailer" | "wholesaler" | "reseller" | "general";
type PackagingType = "loose" | "pouch" | "can" | "bottle" | "custom";

interface VariantRow {
  pack_size: string;
  name: string;
  sku: string;
  skuManual?: boolean;
  cost_price: number | "";
  selling_price: number | "";
  tax_rate: number;
  opening_stock: number | "";
  tier?: CustomerTier;
  packaging_type?: PackagingType;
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

  // Bulk Chemical Liquid / Base Stock state
  const [bulkLiquidActive, setBulkLiquidActive] = useState(true);
  const [bulkLiquidUnit, setBulkLiquidUnit] = useState<"KG" | "Liter">("KG");
  const [bulkLiquidCost, setBulkLiquidCost] = useState<number | "">("");
  const [bulkLiquidSellingPrice, setBulkLiquidSellingPrice] = useState<number | "">("");
  const [bulkLiquidStock, setBulkLiquidStock] = useState<number | "">("");

  // Customer Tier Tab
  const [activeTierTab, setActiveTierTab] = useState<"retailer" | "wholesaler" | "reseller" | "all">("retailer");

  const [variants, setVariants] = useState<VariantRow[]>([
    {
      pack_size: "",
      name: "",
      sku: "",
      skuManual: false,
      cost_price: "",
      selling_price: "",
      tax_rate: 18,
      opening_stock: "",
      tier: "retailer",
      packaging_type: "loose",
    },
  ]);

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

  // Auto-generate standardized permanent Base SKU (`TQR-[PROD]`) unless manually edited
  useEffect(() => {
    if (baseSkuManual) return;
    const nextBase = form.name.trim()
      ? buildBaseProductSku(form.name, { isCombo: entryMode === "combo" })
      : "";
    setForm((prev) => (prev.sku === nextBase ? prev : { ...prev, sku: nextBase }));
  }, [form.name, entryMode, baseSkuManual]);

  // Auto-generate standardized permanent Variant SKUs (`TQR-[PROD]-[SIZE]`)
  const variantSignature = variants
    .map((v) => `${v.pack_size}::${v.name}::${Boolean(v.skuManual)}`)
    .join("|");

  useEffect(() => {
    if (entryMode !== "single") return;
    const suggested = buildVariantSkusForProduct({
      productName: form.name.trim() || "Product",
      isCombo: false,
      variants: variants.map((v) => ({
        pack_size: v.pack_size || "STD",
        name: v.name,
      })),
      existingCatalogSkus,
    });

    setVariants((prev) => {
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

  const comboMargin = useMemo(() => {
    const sell = Number(comboSellingPrice);
    if (comboSellingPrice === "" || Number.isNaN(sell) || sell <= 0) return null;
    const profit = sell - comboSummary.totalCostPrice;
    const pct = Math.round((profit / sell) * 100);
    return { profit, pct };
  }, [comboSellingPrice, comboSummary.totalCostPrice]);

  const addVariantRow = (tier?: CustomerTier, packType?: PackagingType) => {
    const defaultTier = tier || (activeTierTab === "all" ? "retailer" : activeTierTab);
    setVariants([
      ...variants,
      {
        pack_size: "",
        name: "",
        sku: "",
        skuManual: false,
        cost_price: "",
        selling_price: "",
        tax_rate: 18,
        opening_stock: "",
        tier: defaultTier,
        packaging_type: packType || (defaultTier === "wholesaler" ? "pouch" : "loose"),
      },
    ]);
  };

  const removeVariantRow = (index: number) => {
    if (variants.length <= 1) {
      toast.error("A product must have at least one pack size variant");
      return;
    }
    setVariants(variants.filter((_, i) => i !== index));
  };

  // Helper to add Preset Pack variant
  const addPresetVariant = (preset: {
    pack_size: string;
    name: string;
    skuSuffix: string;
    tier: CustomerTier;
    multiplier: number;
    packaging_cost: number;
    packaging_type: PackagingType;
    defaultSellingPrice?: number;
  }) => {
    const baseCost = typeof bulkLiquidCost === "number" ? bulkLiquidCost : 0;
    const calculatedCost =
      baseCost > 0
        ? Number((baseCost * preset.multiplier + preset.packaging_cost).toFixed(2))
        : "";

    let sellingPrice: number | "" = "";
    if (preset.defaultSellingPrice) {
      sellingPrice = preset.defaultSellingPrice;
    } else if (typeof bulkLiquidSellingPrice === "number" && bulkLiquidSellingPrice > 0) {
      sellingPrice = Number(
        (bulkLiquidSellingPrice * preset.multiplier + preset.packaging_cost).toFixed(2)
      );
    }

    const baseSku = form.sku.trim() || "TQR-PROD";
    const newSku = `${baseSku}-${preset.skuSuffix}`;

    const exists = variants.some(
      (v) => v.pack_size.trim().toLowerCase() === preset.pack_size.trim().toLowerCase()
    );
    if (exists) {
      toast.info(`Pack size "${preset.pack_size}" is already added.`);
      return;
    }

    // If first row is completely blank, replace it
    if (
      variants.length === 1 &&
      !variants[0].pack_size &&
      variants[0].cost_price === "" &&
      variants[0].selling_price === ""
    ) {
      setVariants([
        {
          pack_size: preset.pack_size,
          name: preset.name,
          sku: newSku,
          skuManual: true,
          cost_price: calculatedCost,
          selling_price: sellingPrice,
          tax_rate: 18,
          opening_stock: "",
          tier: preset.tier,
          packaging_type: preset.packaging_type,
        },
      ]);
    } else {
      setVariants((prev) => [
        ...prev,
        {
          pack_size: preset.pack_size,
          name: preset.name,
          sku: newSku,
          skuManual: true,
          cost_price: calculatedCost,
          selling_price: sellingPrice,
          tax_rate: 18,
          opening_stock: "",
          tier: preset.tier,
          packaging_type: preset.packaging_type,
        },
      ]);
    }
    toast.success(`Added ${preset.pack_size} (${preset.tier.toUpperCase()})`);
  };

  // Add bulk liquid as a variant row
  const handleAddBulkLiquidVariant = () => {
    const unit = bulkLiquidUnit || "KG";
    const packLabel = `Loose Refill (${unit})`;
    const nameLabel = `Loose Refill (${unit} Bulk Chemical)`;
    const baseSku = form.sku.trim() || "TQR-PROD";
    const bulkSku = `${baseSku}-LOOSE-BULK`;

    const exists = variants.some(
      (v) => v.pack_size.toLowerCase().includes("loose") && v.pack_size.toLowerCase().includes(unit.toLowerCase())
    );
    if (exists) {
      toast.info(`Bulk liquid variant is already in your pack sizes.`);
      return;
    }

    const newRow: VariantRow = {
      pack_size: packLabel,
      name: nameLabel,
      sku: bulkSku,
      skuManual: true,
      cost_price: bulkLiquidCost !== "" ? Number(bulkLiquidCost) : "",
      selling_price: bulkLiquidSellingPrice !== "" ? Number(bulkLiquidSellingPrice) : "",
      tax_rate: 18,
      opening_stock: bulkLiquidStock !== "" ? Number(bulkLiquidStock) : "",
      tier: "retailer",
      packaging_type: "loose",
    };

    if (
      variants.length === 1 &&
      !variants[0].pack_size &&
      variants[0].cost_price === "" &&
      variants[0].selling_price === ""
    ) {
      setVariants([newRow]);
    } else {
      setVariants((prev) => [newRow, ...prev]);
    }
    toast.success(`Added ${packLabel} with ${bulkLiquidStock || 0} ${unit} opening stock!`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.sku.trim()) {
      toast.error(
        entryMode === "combo"
          ? "Please fill in combo pack name and base SKU"
          : "Please fill in product name and base SKU"
      );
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

      const comboSku = form.sku.trim();

      setSubmitting(true);
      try {
        await createProduct({
          name: form.name.trim(),
          sku: comboSku,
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
              sku: comboSku,
              cost_price: comboSummary.totalCostPrice,
              selling_price: Number(comboSellingPrice) || 0,
              tax_rate: Number(comboTaxRate) || 0,
            },
          ],
        });
        toast.success(`Combo pack "${form.name.trim()}" created!`);
        router.push("/products");
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof (err as { message?: unknown })?.message === "string"
            ? String((err as { message: string }).message)
            : "Failed to create combo pack";
        toast.error(msg);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Filter out completely blank variant rows if there are multiple
    const activeVariants = variants.filter(
      (v) => v.pack_size.trim() || v.selling_price !== "" || v.opening_stock !== ""
    );

    if (activeVariants.length === 0) {
      toast.error("Please add at least one pack size variant.");
      return;
    }

    if (
      activeVariants.some(
        (v) =>
          !v.pack_size.trim() ||
          v.selling_price === "" ||
          Number(v.selling_price) < 0
      )
    ) {
      toast.error("Each pack size requires a label and a valid selling price");
      return;
    }

    setSubmitting(true);
    try {
      await createProduct({
        name: form.name.trim(),
        sku: form.sku.trim(),
        hsn: form.hsn.trim() || undefined,
        description: form.description.trim() || undefined,
        category_id: form.category_id || undefined,
        variants: activeVariants.map((v) => ({
          pack_size: v.pack_size.trim(),
          name: (v.name || v.pack_size).trim(),
          sku: v.sku.trim(),
          cost_price: Number(v.cost_price) || 0,
          selling_price: Number(v.selling_price) || 0,
          tax_rate: Number(v.tax_rate) || 0,
          opening_stock: Math.max(0, Number(v.opening_stock) || 0),
        })),
      });
      toast.success(
        `Product "${form.name.trim()}" with ${activeVariants.length} pack variant(s) created!`
      );
      router.push("/products");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create product");
    } finally {
      setSubmitting(false);
    }
  };

  // Filtered variants for the active tab
  const displayedVariants = useMemo(() => {
    if (activeTierTab === "all") return variants;
    return variants.filter((v) => (v.tier || "retailer") === activeTierTab);
  }, [variants, activeTierTab]);

  return (
    <div className="min-h-screen">
      <TopHeader
        title={entryMode === "combo" ? "Add Combo Pack" : "Add New Product"}
        subtitle={
          entryMode === "combo"
            ? "Bundle existing products with auto-calculated pack size and cost price"
            : "Define product specifications, bulk chemical stock, and customer-tier packages"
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
                <p className="text-xs font-semibold leading-tight">Single Product / Chemical</p>
                <p
                  className={`text-[11px] leading-tight mt-0.5 ${
                    entryMode === "single" ? "text-neutral-300" : "text-neutral-500"
                  }`}
                >
                  Individual product with bulk chemical and tiered pack sizes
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
                  Bundle catalog products (auto size & cost)
                </p>
              </div>
            </label>
          </div>
        </fieldset>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* General Information */}
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-white/40">
              {entryMode === "combo" ? (
                <Boxes className="w-5 h-5 text-neutral-700" />
              ) : (
                <Layers className="w-5 h-5 text-neutral-700" />
              )}
              <h2 className="text-base font-normal text-neutral-900">
                {entryMode === "combo" ? "Combo Pack Details" : "Product Line Details"}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="min-w-0">
                <label
                  htmlFor={`${baseId}-name`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  {entryMode === "combo" ? "Combo Pack Name *" : "Product Name *"}
                </label>
                <input
                  id={`${baseId}-name`}
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={
                    entryMode === "combo"
                      ? "e.g. Complete Home Care Combo"
                      : "e.g. Laundry Liquid"
                  }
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

                {entryMode === "combo" ? (
                  <div className="w-full h-11 px-4 bg-white/85 rounded-full border border-black/10 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-neutral-900 truncate">
                      {comboCategory?.name || COMBO_PACK_CATEGORY_NAME}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black text-white text-[10px] font-medium shrink-0">
                      <Lock className="w-2.5 h-2.5 text-[#D4F732]" /> Permanent
                    </span>
                  </div>
                ) : (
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
                )}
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
                  placeholder={entryMode === "combo" ? "e.g. TQR-CMB" : "e.g. TQR-LL"}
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
                  placeholder="Optional HSN / SAC (e.g. 3402)"
                  className="w-full h-11 px-4 text-base sm:text-xs font-mono bg-white/85 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div className="sm:col-span-2 min-w-0">
                <label
                  htmlFor={`${baseId}-desc`}
                  className="block text-xs font-normal text-neutral-700 mb-1.5"
                >
                  {entryMode === "combo" ? "Combo Notes (Optional)" : "Product Description"}
                </label>
                <textarea
                  id={`${baseId}-desc`}
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  rows={2}
                  placeholder={
                    entryMode === "combo"
                      ? "Included product list is automatically saved; add extra offer or packaging notes here..."
                      : "e.g. Heavy-duty laundry detergent for washing machines and bucket wash..."
                  }
                  className="w-full p-3.5 text-base sm:text-xs bg-white/85 rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>
          </div>

          {entryMode === "combo" ? (
            <>
              {/* Combo Product Picker */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="min-w-0">
                    <h2 className="text-base font-normal text-neutral-900">
                      Products Included in Combo
                    </h2>
                    <p className="text-xs text-neutral-500 font-light">
                      Choose how many items are in this combo, then pick them from your catalog
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {QUICK_COMBO_COUNTS.map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => handleComboCountChange(count)}
                        aria-pressed={comboCount === count}
                        className={`min-w-[36px] h-9 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                          comboCount === count
                            ? "bg-black text-white"
                            : "bg-white/85 text-neutral-800 border border-black/10 hover:bg-white"
                        }`}
                      >
                        {count}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  {comboSlots.map((slot, idx) => {
                    const selected = slot.variantId ? variantLookup.get(slot.variantId) : null;
                    return (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl bg-white/75 border border-black/10 space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                          <div className="sm:col-span-8 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Item #{idx + 1} from Catalog *
                            </label>
                            <StyledSelect
                              aria-label={`Select Combo Item #${idx + 1}`}
                              value={slot.variantId}
                              onChange={(e) => updateComboSlot(idx, { variantId: e.target.value })}
                              className="h-10 py-0 text-base sm:text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                            >
                              <option value="">Select a catalog product</option>
                              {catalogVariants.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.productName} — {item.packSize} (₹{item.costPrice.toFixed(2)} cost)
                                </option>
                              ))}
                            </StyledSelect>
                          </div>

                          <div className="sm:col-span-4 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Quantity in Pack
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={slot.quantity}
                              onChange={(e) =>
                                updateComboSlot(idx, {
                                  quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                                })
                              }
                              className="w-full h-10 px-3 text-base sm:text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                            />
                          </div>
                        </div>

                        {selected && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-neutral-600">
                            <span className="px-2 py-0.5 rounded-full bg-black/[0.05] text-neutral-800 font-medium">
                              Pack: {selected.packSize}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-black/[0.05] text-neutral-800 font-medium">
                              Line Cost: ₹{(selected.costPrice * slot.quantity).toFixed(2)}
                            </span>
                            <span>Available Stock: {selected.currentStock} units</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Combo Calculations */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex items-center gap-2 pb-3 border-b border-white/40">
                  <Calculator className="w-5 h-5 text-neutral-700" />
                  <div className="min-w-0">
                    <h2 className="text-base font-normal text-neutral-900">
                      Auto-Calculated Pack Size & Pricing
                    </h2>
                    <p className="text-xs text-neutral-500 font-light">
                      Pack size and cost price are calculated automatically; enter only your selling price
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 rounded-2xl bg-white/80 border border-black/10 min-w-0">
                    <p className="text-[11px] font-medium text-neutral-600 mb-1">
                      Calculated Pack Size (Auto)
                    </p>
                    <p className="text-base font-semibold text-neutral-900">
                      {comboSummary.packSizeLabel || "Select products above"}
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-white/80 border border-black/10 min-w-0">
                    <p className="text-[11px] font-medium text-neutral-600 mb-1">
                      Calculated Cost Price (Auto)
                    </p>
                    <p className="text-base font-semibold text-neutral-900 tabular-nums">
                      ₹{comboSummary.totalCostPrice.toFixed(2)}
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-white/80 border border-black/10 min-w-0">
                    <p className="text-[11px] font-medium text-neutral-600 mb-1">
                      Possible Combo Packs (Auto)
                    </p>
                    <p className="text-base font-semibold text-neutral-900 tabular-nums">
                      {comboSummary.maxBuildableCombos !== null
                        ? `${comboSummary.maxBuildableCombos} units`
                        : "Select products above"}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                  <div className="min-w-0">
                    <label
                      htmlFor={`${baseId}-combo-selling`}
                      className="block text-xs font-normal text-neutral-700 mb-1.5"
                    >
                      Combo Selling Price (₹) *
                    </label>
                    <input
                      id={`${baseId}-combo-selling`}
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={comboSellingPrice}
                      onChange={(e) =>
                        setComboSellingPrice(
                          e.target.value === "" ? "" : Number(e.target.value)
                        )
                      }
                      placeholder="Enter selling price"
                      className="w-full h-11 px-4 text-base sm:text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                    />
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor={`${baseId}-combo-tax`}
                      className="block text-xs font-normal text-neutral-700 mb-1.5"
                    >
                      GST Tax Rate
                    </label>
                    <StyledSelect
                      id={`${baseId}-combo-tax`}
                      aria-label="Combo Tax Rate"
                      value={String(comboTaxRate)}
                      onChange={(e) => setComboTaxRate(Number(e.target.value))}
                      className="w-full h-11 pl-4 text-base sm:text-xs bg-white/85 rounded-full border border-black/10 text-neutral-900"
                    >
                      <option value="0">0% GST</option>
                      <option value="5">5% GST</option>
                      <option value="12">12% GST</option>
                      <option value="18">18% GST</option>
                      <option value="28">28% GST</option>
                    </StyledSelect>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* SECTION 1: Bulk Chemical Liquid Foundation */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-4">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div className="flex items-center gap-2">
                    <Droplets className="w-5 h-5 text-sky-600" />
                    <div>
                      <h2 className="text-base font-normal text-neutral-900">
                        Bulk Chemical Liquid / Base Stock
                      </h2>
                      <p className="text-xs text-neutral-500 font-light">
                        Track raw chemical inventory (e.g. 90 KG) and calculate loose refill costs
                      </p>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={bulkLiquidActive}
                      onChange={(e) => setBulkLiquidActive(e.target.checked)}
                      className="rounded accent-black w-4 h-4 cursor-pointer"
                    />
                    <span className="text-xs font-medium text-neutral-700">Enable Bulk Liquid</span>
                  </label>
                </div>

                {bulkLiquidActive && (
                  <div className="space-y-4 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Unit of Measure
                        </label>
                        <StyledSelect
                          value={bulkLiquidUnit}
                          onChange={(e) => setBulkLiquidUnit(e.target.value as "KG" | "Liter")}
                          className="h-10 py-0 text-xs bg-white/90 border-black/10"
                        >
                          <option value="KG">Kilograms (KG)</option>
                          <option value="Liter">Liters (L)</option>
                        </StyledSelect>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Liquid Cost / {bulkLiquidUnit} (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={bulkLiquidCost}
                          onChange={(e) =>
                            setBulkLiquidCost(
                              e.target.value === "" ? "" : Number(e.target.value)
                            )
                          }
                          placeholder="e.g. 46.80"
                          className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Loose Selling / {bulkLiquidUnit} (₹)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={bulkLiquidSellingPrice}
                          onChange={(e) =>
                            setBulkLiquidSellingPrice(
                              e.target.value === "" ? "" : Number(e.target.value)
                            )
                          }
                          placeholder="e.g. 62.00"
                          className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                          Opening Bulk Stock ({bulkLiquidUnit})
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={bulkLiquidStock}
                          onChange={(e) =>
                            setBulkLiquidStock(
                              e.target.value === "" ? "" : Number(e.target.value)
                            )
                          }
                          placeholder="e.g. 90"
                          className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900 font-semibold"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-sky-50/70 border border-sky-200/60 rounded-2xl">
                      <div className="text-xs text-sky-900 flex items-center gap-1.5">
                        <Droplets className="w-4 h-4 text-sky-600 shrink-0" />
                        <span>
                          {bulkLiquidStock !== "" && Number(bulkLiquidStock) > 0
                            ? `Will record ${bulkLiquidStock} ${bulkLiquidUnit} raw liquid stock at ₹${bulkLiquidCost || 0}/${bulkLiquidUnit}`
                            : "Enter your initial liquid quantity (e.g. 90 KG) to track bulk chemical on hand."}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleAddBulkLiquidVariant}
                        className="px-3.5 py-1.5 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium transition-colors cursor-pointer shrink-0"
                      >
                        + Add Bulk Liquid as a Variant
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* SECTION 2: Customer-Tier Packages & Pricing */}
              <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 shadow-none space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/40">
                  <div>
                    <h2 className="text-base font-normal text-neutral-900">
                      Customer Packages &amp; Pack Sizes
                    </h2>
                    <p className="text-xs text-neutral-500 font-light">
                      Add packages classified for Retailers, Wholesalers, or Resellers
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => addVariantRow(activeTierTab === "all" ? "retailer" : activeTierTab)}
                    className="flex items-center gap-1.5 px-4 h-10 rounded-full bg-black text-white text-xs font-normal hover:bg-neutral-800 transition-all cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Custom Pack Size</span>
                  </button>
                </div>

                {/* Tier Switcher Pills */}
                <div className="flex flex-wrap items-center gap-2 p-1.5 bg-black/[0.04] rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setActiveTierTab("retailer")}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeTierTab === "retailer"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>Retailer Packages ({variants.filter((v) => (v.tier || "retailer") === "retailer").length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTierTab("wholesaler")}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeTierTab === "wholesaler"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Wholesaler Packages ({variants.filter((v) => v.tier === "wholesaler").length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTierTab("reseller")}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeTierTab === "reseller"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    <span>Reseller Packages ({variants.filter((v) => v.tier === "reseller").length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTierTab("all")}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                      activeTierTab === "all"
                        ? "bg-black text-white shadow-sm"
                        : "text-neutral-700 hover:text-black hover:bg-white/60"
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>All ({variants.length})</span>
                  </button>
                </div>

                {/* Contextual Tier Guidelines & Quick Presets */}
                {activeTierTab === "retailer" && (
                  <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-900">
                        <Store className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Retailer Packages — Cost is Without Packaging by default (liquid refills)</span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-semibold">
                        Without Packaging
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-amber-800 font-light mr-1">Quick Add Presets:</span>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "1L (Loose Refill)",
                            name: "1L (Retailer Loose Refill)",
                            skuSuffix: "1L-LOOSE",
                            tier: "retailer",
                            multiplier: 1,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 62,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 1L Loose (₹62)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "2L (Loose Refill)",
                            name: "2L (Retailer Loose Refill)",
                            skuSuffix: "2L-LOOSE",
                            tier: "retailer",
                            multiplier: 2,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 112,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 2L Loose (₹112)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "5L (Loose Refill)",
                            name: "5L (Retailer Loose Refill)",
                            skuSuffix: "5L-LOOSE",
                            tier: "retailer",
                            multiplier: 5,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 287,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 5L Loose (₹287)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "10L (Loose Refill)",
                            name: "10L (Retailer Loose Refill)",
                            skuSuffix: "10L-LOOSE",
                            tier: "retailer",
                            multiplier: 10,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 538,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 10L Loose (₹538)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "25L (Loose Bulk)",
                            name: "25L (Retailer Loose Bulk)",
                            skuSuffix: "25L-LOOSE",
                            tier: "retailer",
                            multiplier: 25,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 1300,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 25L Drum (₹1,300)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "50L (Bulk Drum)",
                            name: "50L (Retailer Bulk Drum)",
                            skuSuffix: "50L-LOOSE",
                            tier: "retailer",
                            multiplier: 50,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 2500,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + 50L Drum (₹2,500)
                      </button>
                    </div>
                  </div>
                )}

                {activeTierTab === "wholesaler" && (
                  <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-emerald-950">
                        <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>Wholesaler Packages — Wholesalers always buy With Packaging included</span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-950 font-semibold">
                        ✓ With Packaging Included
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-emerald-800 font-light mr-1">Quick Add Presets:</span>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "1L (Pouch Pack)",
                            name: "1L (Wholesale Pouch Pack)",
                            skuSuffix: "1L-PCH",
                            tier: "wholesaler",
                            multiplier: 1,
                            packaging_cost: 3,
                            packaging_type: "pouch",
                            defaultSellingPrice: 58,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-emerald-300 text-emerald-950 hover:bg-emerald-100 cursor-pointer"
                      >
                        + 1L Pouch Pack (₹58)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "2L (Pouch Pack)",
                            name: "2L (Wholesale Pouch Pack)",
                            skuSuffix: "2L-PCH",
                            tier: "wholesaler",
                            multiplier: 2,
                            packaging_cost: 3,
                            packaging_type: "pouch",
                            defaultSellingPrice: 106,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-emerald-300 text-emerald-950 hover:bg-emerald-100 cursor-pointer"
                      >
                        + 2L Pouch Pack (₹106)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "5L (Pouch Pack)",
                            name: "5L (Wholesale Pouch Pack)",
                            skuSuffix: "5L-PCH",
                            tier: "wholesaler",
                            multiplier: 5,
                            packaging_cost: 3,
                            packaging_type: "pouch",
                            defaultSellingPrice: 285,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-emerald-300 text-emerald-950 hover:bg-emerald-100 cursor-pointer"
                      >
                        + 5L Pouch Pack (₹285)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "10L (Can Pack)",
                            name: "10L (Wholesale Can Pack)",
                            skuSuffix: "10L-CAN",
                            tier: "wholesaler",
                            multiplier: 10,
                            packaging_cost: 7,
                            packaging_type: "can",
                            defaultSellingPrice: 545,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-emerald-300 text-emerald-950 hover:bg-emerald-100 cursor-pointer"
                      >
                        + 10L Can Pack (₹545)
                      </button>
                    </div>
                  </div>
                )}

                {activeTierTab === "reseller" && (
                  <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-indigo-950">
                        <Handshake className="w-4 h-4 text-indigo-700 shrink-0" />
                        <span>Reseller Packages — Distributor margins and refill pricing</span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-200 text-indigo-950 font-semibold">
                        Reseller Tier
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-indigo-800 font-light mr-1">Quick Add Presets:</span>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "1L (Reseller Refill)",
                            name: "1L (Reseller Refill)",
                            skuSuffix: "1L-RSL-LOOSE",
                            tier: "reseller",
                            multiplier: 1,
                            packaging_cost: 0,
                            packaging_type: "loose",
                            defaultSellingPrice: 60,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-indigo-300 text-indigo-950 hover:bg-indigo-100 cursor-pointer"
                      >
                        + 1L Reseller Refill
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addPresetVariant({
                            pack_size: "1L (Reseller Pouch)",
                            name: "1L (Reseller Pouch)",
                            skuSuffix: "1L-RSL-PCH",
                            tier: "reseller",
                            multiplier: 1,
                            packaging_cost: 3,
                            packaging_type: "pouch",
                            defaultSellingPrice: 63,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] rounded-full bg-white border border-indigo-300 text-indigo-950 hover:bg-indigo-100 cursor-pointer"
                      >
                        + 1L Reseller Pouch
                      </button>
                    </div>
                  </div>
                )}

                {/* Variants List Table */}
                <div className="space-y-3">
                  {displayedVariants.length === 0 ? (
                    <div className="p-8 text-center bg-white/40 border border-black/5 rounded-2xl space-y-2">
                      <p className="text-xs text-neutral-600">
                        No packages configured under this tab yet.
                      </p>
                      <p className="text-[11px] text-neutral-400">
                        Click one of the quick presets above or click &ldquo;Add Custom Pack Size&rdquo;
                      </p>
                    </div>
                  ) : (
                    variants.map((v, idx) => {
                      // Only render if matches active tab or all
                      if (activeTierTab !== "all" && (v.tier || "retailer") !== activeTierTab) {
                        return null;
                      }

                      const isWholesale = v.tier === "wholesaler";
                      const isRetail = (v.tier || "retailer") === "retailer";
                      const isReseller = v.tier === "reseller";

                      return (
                        <div
                          key={idx}
                          className="p-4 rounded-2xl bg-white/80 border border-black/10 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                                  isWholesale
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                    : isReseller
                                    ? "bg-indigo-100 text-indigo-800 border border-indigo-300"
                                    : "bg-amber-100 text-amber-800 border border-amber-300"
                                }`}
                              >
                                {v.tier || "Retailer"}
                              </span>

                              <span className="text-[11px] text-neutral-500">
                                {isWholesale
                                  ? "📦 With Packaging Included"
                                  : v.packaging_type === "pouch"
                                  ? "📦 Pouch Packaging"
                                  : "💧 Without Packaging (Refill)"}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => removeVariantRow(idx)}
                              className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="Remove pack size"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Pack Size *
                              </label>
                              <input
                                type="text"
                                required
                                value={v.pack_size}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  const prevPack = copy[idx].pack_size;
                                  const nextPack = e.target.value;
                                  copy[idx].pack_size = nextPack;
                                  if (!copy[idx].name || copy[idx].name === prevPack) {
                                    copy[idx].name = nextPack;
                                  }
                                  setVariants(copy);
                                }}
                                placeholder="e.g. 1L (Pouch Pack)"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Variant SKU
                              </label>
                              <input
                                type="text"
                                value={v.sku}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  const val = e.target.value.toUpperCase();
                                  copy[idx].skuManual = val.trim().length > 0;
                                  copy[idx].sku = val;
                                  setVariants(copy);
                                }}
                                placeholder="e.g. TQR-LL-1L-PCH"
                                className="w-full h-10 px-3 text-xs font-mono bg-white rounded-xl border border-black/10 text-neutral-900"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Cost (₹) {isWholesale ? "(WP)" : "(WOP)"}
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={v.cost_price}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  copy[idx].cost_price =
                                    e.target.value === "" ? "" : Number(e.target.value);
                                  setVariants(copy);
                                }}
                                placeholder="0.00"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Selling (₹) *
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                required
                                value={v.selling_price}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  copy[idx].selling_price =
                                    e.target.value === "" ? "" : Number(e.target.value);
                                  setVariants(copy);
                                }}
                                placeholder="0.00"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900 font-medium"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Opening Stock
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={v.opening_stock}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  copy[idx].opening_stock =
                                    e.target.value === "" ? "" : Number(e.target.value);
                                  setVariants(copy);
                                }}
                                placeholder="0"
                                className="w-full h-10 px-3 text-xs bg-white rounded-xl border border-black/10 text-neutral-900"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                                Customer Tier
                              </label>
                              <StyledSelect
                                value={v.tier || "retailer"}
                                onChange={(e) => {
                                  const copy = [...variants];
                                  copy[idx].tier = e.target.value as CustomerTier;
                                  setVariants(copy);
                                }}
                                className="h-10 py-0 text-xs bg-white rounded-xl border border-black/10"
                              >
                                <option value="retailer">Retailer</option>
                                <option value="wholesaler">Wholesaler</option>
                                <option value="reseller">Reseller</option>
                              </StyledSelect>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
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
                  : entryMode === "combo"
                  ? "Save Combo Pack"
                  : "Save Product & Variants"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
