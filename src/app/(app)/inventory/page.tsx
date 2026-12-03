"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Boxes,
  Package,
  Plus,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
  Search,
  Filter,
  Calendar,
  Layers,
  ShieldAlert,
  Droplets,
  Pencil,
  FlaskConical,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { formatINR } from "@/lib/formatting/currency";
import {
  extractBatchPrefix,
  formatBatchNumber,
  formatYearMonthCode,
} from "@/lib/identifiers/codes";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { parseTierPricing, type PrePackedPackagingType } from "@/lib/products/tier-pricing";
import { resolveVariantPackagingType } from "@/lib/products/variant-category";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

interface BatchItem {
  id: string;
  product_id: string;
  product_variant_id: string;
  batch_number: string;
  product_name: string;
  variant_name: string;
  sku: string;
  packaging_type?: PrePackedPackagingType | null;
  mfg_date: string;
  expiry_date: string;
  qty_received: number;
  qty_remaining: number;
  cost_per_unit: number;
  is_near_expiry?: boolean;
}

interface StockMovement {
  id: string;
  date: string;
  product: string;
  type: 'purchase_in' | 'sale_out' | 'sales_return_in' | 'damage_out' | 'expiry_out' | 'adjustment_in' | 'adjustment_out' | 'opening_stock';
  quantity: number;
  batch_number: string;
  reason: string;
  ref_doc: string;
}

function BatchPackBadge({ batch }: { batch: BatchItem }) {
  const vn = batch.variant_name?.toLowerCase() || "";
  const sku = batch.sku?.toLowerCase() || "";
  if (vn.includes("loose") || sku.includes("loose") || vn.includes("bulk")) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-100 text-sky-800 border border-sky-200 whitespace-nowrap shrink-0">
        <Droplets className="w-3 h-3 shrink-0" />
        <span>Loose Refill</span>
      </span>
    );
  }
  if (batch.packaging_type === "pouch" || vn.includes("pouch") || sku.includes("pch")) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-100 text-emerald-800 border border-emerald-200 whitespace-nowrap shrink-0">
        <Package className="w-3 h-3 shrink-0" />
        <span>Pouch Pack</span>
      </span>
    );
  }
  if (batch.packaging_type === "bottle" || vn.includes("bottle") || sku.includes("btl")) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-100 text-sky-800 border border-sky-200 whitespace-nowrap shrink-0">
        <FlaskConical className="w-3 h-3 shrink-0" />
        <span>Bottle Pack</span>
      </span>
    );
  }
  if (vn.includes("can")) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-100 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
        <Boxes className="w-3 h-3 shrink-0" />
        <span>Can Pack</span>
      </span>
    );
  }
  return null;
}

export default function InventoryPage() {
  const [activeTab, setActiveTab] = useState<"batches" | "movements">("batches");
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [variantsList, setVariantsList] = useState<{ id: string; name: string; packSize: string; prodName: string; cost: number; sku: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [receiveStockOpen, setReceiveStockOpen] = useState(false);
  const [adjustStockOpen, setAdjustStockOpen] = useState(false);
  const [autoBatchMode, setAutoBatchMode] = useState(true);
  const [submittingReceive, setSubmittingReceive] = useState(false);

  // New stock receipt form
  const [receiveForm, setReceiveForm] = useState({
    variant_id: "",
    batch_number: "",
    mfg_date: new Date().toISOString().split("T")[0],
    expiry_date: new Date(Date.now() + 730 * 86400000).toISOString().split("T")[0],
    quantity: 50,
    cost_per_unit: 0,
    supplier: "",
  });

  // Adjust stock form
  const [adjustForm, setAdjustForm] = useState({
    batch_id: "",
    type: "damage_out",
    quantity: 1,
    reason: "",
  });

  // Pack from bulk form
  const [packFromBulkOpen, setPackFromBulkOpen] = useState(false);
  const [submittingPack, setSubmittingPack] = useState(false);
  const [packForm, setPackForm] = useState({
    source_variant_id: "",
    source_batch_id: "",
    target_variant_id: "",
    quantity_to_pack: 10,
    units_consumed_per_pack: 1,
    packaging_cost_per_unit: 3,
    notes: "",
  });

  const loadData = async () => {
    try {
      setLoading(true);
      const supabase = createClient();

      const [{ data: bData, error: bErr }, { data: stockBalData }] = await Promise.all([
        supabase
          .from("batches")
          .select("id, batch_number, manufacturing_date, expiry_date, quantity_received, cost_per_unit, product_variant_id, product_variants(product_id, name, pack_size, sku, cost_price, products(id, name, image_url))")
          .eq("business_id", BUSINESS_ID)
          .order("expiry_date", { ascending: true }),
        supabase
          .from("v_stock_on_hand")
          .select("batch_id, quantity_on_hand")
          .eq("business_id", BUSINESS_ID),
      ]);

      const onHandMap = new Map<string, number>();
      for (const row of stockBalData || []) {
        if (row.batch_id) onHandMap.set(row.batch_id, Number(row.quantity_on_hand) || 0);
      }

      if (!bErr && bData) {
        const mapped: BatchItem[] = bData.map((b: any) => {
          const pv = b.product_variants;
          const prod = pv?.products?.name || "Product";
          const varN = pv?.name || "Standard";
          const remaining = onHandMap.has(b.id) ? onHandMap.get(b.id)! : 0;
          const tierMeta = parseTierPricing(pv?.products?.image_url);
          const packagingType = pv
            ? resolveVariantPackagingType(pv, tierMeta?.pre_packed_meta)
            : null;
          return {
            id: b.id,
            product_id: pv?.product_id || pv?.products?.id || "",
            product_variant_id: b.product_variant_id,
            batch_number: b.batch_number,
            product_name: prod,
            variant_name: varN,
            sku: pv?.sku || "—",
            packaging_type: packagingType,
            mfg_date: b.manufacturing_date || "—",
            expiry_date: b.expiry_date || "—",
            qty_received: Number(b.quantity_received) || 0,
            qty_remaining: remaining,
            cost_per_unit: Number(b.cost_per_unit) || Number(pv?.cost_price) || 0,
          };
        });
        setBatches(mapped);
        if (mapped.length > 0) {
          setAdjustForm((prev) => ({ ...prev, batch_id: prev.batch_id || mapped[0].id }));
        }
      }

      // 2. Fetch live stock movements
      const { data: mData, error: mErr } = await supabase
        .from("stock_movements")
        .select("id, created_at, movement_type, quantity, reason, notes, product_variants(name, sku, products(name)), batches(batch_number)")
        .eq("business_id", BUSINESS_ID)
        .order("created_at", { ascending: false });

      if (!mErr && mData) {
        const mappedMovs: StockMovement[] = mData.map((m: any) => {
          const b = m.batches;
          const pv = m.product_variants;
          const prodDesc = pv?.products?.name ? `${pv.products.name} (${pv.name})` : "Product";
          return {
            id: m.id,
            date: m.created_at ? new Date(m.created_at).toISOString().replace("T", " ").substring(0, 16) : "Recent",
            product: prodDesc,
            type: m.movement_type || "purchase_in",
            quantity: Number(m.quantity) || 0,
            batch_number: b?.batch_number || "—",
            reason: m.reason || m.notes || "Recorded movement",
            ref_doc: b?.batch_number ? `Batch ${b.batch_number}` : "GRN",
          };
        });
        setMovements(mappedMovs);
      }

      // 3. Fetch active variants for stock receipt selection
      const { data: vData } = await supabase
        .from("product_variants")
        .select("id, name, pack_size, sku, cost_price, products!inner(name, status)")
        .eq("business_id", BUSINESS_ID)
        .neq("products.status", "archived");

      if (vData) {
        const vList = vData.map((v: any) => ({
          id: v.id,
          name: v.name,
          packSize: v.pack_size || v.name || "Standard",
          prodName: v.products?.name || "Product",
          cost: Number(v.cost_price) || 0,
          sku: v.sku || "",
        }));
        setVariantsList(vList);
        if (vList[0]) {
          setReceiveForm((prev) => ({
            ...prev,
            variant_id: prev.variant_id || vList[0].id,
            cost_per_unit: prev.variant_id ? prev.cost_per_unit : vList[0].cost,
          }));
          setPackForm((prev) => ({
            ...prev,
            source_variant_id: prev.source_variant_id || vList[0].id,
            target_variant_id: prev.target_variant_id || (vList[1]?.id || vList[0].id),
          }));
        }
      }
    } catch (err) {
      console.warn("Failed to load inventory from Supabase:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Auto-preview monthly sequential batch number (`STK-[PROD]-[SIZE]-[YYMM]-[XX]`)
  useEffect(() => {
    if (!receiveStockOpen || !autoBatchMode || !receiveForm.variant_id) return;
    let cancelled = false;

    const selectedVariant = variantsList.find((v) => v.id === receiveForm.variant_id);
    if (selectedVariant) {
      const localPreview = formatBatchNumber({
        prefix: extractBatchPrefix({
          variantSku: selectedVariant.sku,
          productName: selectedVariant.prodName,
          packSize: selectedVariant.packSize,
        }),
        yearMonth: formatYearMonthCode(receiveForm.mfg_date),
        sequence: 1,
      });
      setReceiveForm((prev) => ({ ...prev, batch_number: localPreview }));
    }

    (async () => {
      try {
        const params = new URLSearchParams({
          variant_id: receiveForm.variant_id,
          mfg_date: receiveForm.mfg_date || "",
        });
        const res = await fetch(`/api/inventory/batches?${params.toString()}`);
        const payload = await res.json().catch(() => null);
        if (!cancelled && res.ok && payload?.success && payload.batchNumber) {
          setReceiveForm((prev) => ({ ...prev, batch_number: payload.batchNumber }));
        }
      } catch {
        // Keep optimistic preview if offline
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [receiveStockOpen, autoBatchMode, receiveForm.variant_id, receiveForm.mfg_date, variantsList]);

  const totalStockUnits = batches.reduce((acc, b) => acc + b.qty_remaining, 0);
  const totalStockValuation = batches.reduce((acc, b) => acc + (b.qty_remaining * b.cost_per_unit), 0);

  const handleReceiveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    const variantId = receiveForm.variant_id || (variantsList[0]?.id ?? null);
    if (!variantId) {
      toast.error("Please select a product variant");
      return;
    }
    if (!autoBatchMode && !receiveForm.batch_number.trim()) {
      toast.error("Please enter batch number");
      return;
    }

    setSubmittingReceive(true);
    try {
      const res = await fetch("/api/inventory/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          variant_id: variantId,
          batch_number: receiveForm.batch_number.trim(),
          auto_generate: autoBatchMode,
          manufacturing_date: receiveForm.mfg_date,
          expiry_date: receiveForm.expiry_date,
          quantity: Number(receiveForm.quantity),
          cost_per_unit: Number(receiveForm.cost_per_unit),
          supplier: receiveForm.supplier,
        }),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        toast.error(payload?.error || "Failed to save batch");
        return;
      }

      const assignedBatchNumber = payload.batchNumber || receiveForm.batch_number;
      await loadData();
      setReceiveStockOpen(false);
      setAutoBatchMode(true);
      toast.success(`Received ${receiveForm.quantity} units for Batch ${assignedBatchNumber}`);
    } catch (err: any) {
      toast.error("Error receiving stock: " + err.message);
    } finally {
      setSubmittingReceive(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(adjustForm.quantity);
    if (qty <= 0) {
      toast.error("Quantity must be greater than zero");
      return;
    }

    const targetBatch = batches.find((b) => b.id === adjustForm.batch_id);
    if (!targetBatch) return;

    if (adjustForm.type !== "adjustment_in" && targetBatch.qty_remaining < qty) {
      toast.error(`Cannot reduce stock below zero! Available: ${targetBatch.qty_remaining}`);
      return;
    }

    try {
      const supabase = createClient();
      const { error: adjErr } = await supabase.rpc("adjust_stock", {
        p_business_id: BUSINESS_ID,
        p_product_variant_id: targetBatch.product_variant_id,
        p_batch_id: targetBatch.id,
        p_movement_type: adjustForm.type,
        p_quantity: qty,
        p_reason: adjustForm.reason || "Manual Stock Adjustment",
        p_actor_id: null,
      });
      if (adjErr) throw adjErr;

      await loadData();
      setAdjustStockOpen(false);
      toast.success("Stock adjustment logged in database");
    } catch (err: any) {
      toast.error("Error saving adjustment: " + err.message);
    }
  };

  const handleTargetVariantChange = (targetId: string) => {
    const target = variantsList.find((v) => v.id === targetId);
    let multiplier = 1;
    let pkgCost = 3;

    if (target) {
      const sizeStr = target.packSize.toLowerCase();
      if (
        sizeStr.includes("10l") ||
        sizeStr.includes("10 l") ||
        sizeStr.includes("10can") ||
        sizeStr.includes("10 can")
      ) {
        multiplier = 10;
        pkgCost = 7;
      } else if (sizeStr.includes("5l") || sizeStr.includes("5 l")) {
        multiplier = 5;
        pkgCost = 3;
      } else if (sizeStr.includes("2l") || sizeStr.includes("2 l")) {
        multiplier = 2;
        pkgCost = 3;
      } else if (
        sizeStr.includes("1l") ||
        sizeStr.includes("1 l") ||
        sizeStr.includes("1 kg") ||
        sizeStr.includes("1kg")
      ) {
        multiplier = 1;
        pkgCost = 3;
      } else if (sizeStr.includes("500") || sizeStr.includes("0.5")) {
        multiplier = 0.5;
        pkgCost = 2.5;
      } else if (sizeStr.includes("250") || sizeStr.includes("0.25")) {
        multiplier = 0.25;
        pkgCost = 2;
      }
    }

    setPackForm((prev) => ({
      ...prev,
      target_variant_id: targetId,
      units_consumed_per_pack: multiplier,
      packaging_cost_per_unit: pkgCost,
    }));
  };

  const handlePackStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!packForm.source_variant_id) {
      toast.error("Please select a source bulk variant.");
      return;
    }
    if (!packForm.target_variant_id) {
      toast.error("Please select a target packaged variant.");
      return;
    }
    if (packForm.quantity_to_pack <= 0) {
      toast.error("Quantity to pack must be at least 1.");
      return;
    }

    setSubmittingPack(true);
    try {
      const res = await fetch("/api/inventory/pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(packForm),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        toast.error(payload?.error || "Failed to pack stock.");
        return;
      }

      toast.success(payload.message || "Stock packaged successfully!");
      await loadData();
      setPackFromBulkOpen(false);
    } catch (err: any) {
      toast.error("Error packaging stock: " + err.message);
    } finally {
      setSubmittingPack(false);
    }
  };

  return (
    <div className="min-h-screen pb-12">
      <TopHeader title="Inventory & Batches" />

      <div className="space-y-6 pt-2">
        {/* Valuation & Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none">
            <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
              Total stock valuation (at cost)
            </span>
            <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
              {formatINR(totalStockValuation)}
            </div>
            <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">Calculated from batch costs</p>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none">
            <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
              Total units on hand
            </span>
            <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
              {totalStockUnits} Units
            </div>
            <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">Across active FEFO batches</p>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex items-center justify-between">
            <div>
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                FEFO policy
              </span>
              <p className="text-sm text-neutral-900 font-normal mt-0.5">First-Expiry-First-Out</p>
              <p className="text-[10px] sm:text-[11px] text-emerald-800 font-light truncate">Automatic allocation on billing</p>
            </div>
            <div className="w-10 h-10 rounded-full bg-[#E0FE52] text-black flex items-center justify-center font-normal shadow-sm shrink-0">
              <Check className="w-4 h-4 stroke-[2.5]" />
            </div>
          </div>
        </div>

        {/* Action Controls & Navigation Tabs */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="flex items-center gap-1.5 p-1 bg-white/55 backdrop-blur-md rounded-full border border-white/70 shadow-sm w-full sm:w-fit">
            <button
              onClick={() => setActiveTab("batches")}
              className={`flex-1 sm:flex-initial px-3.5 sm:px-4 min-h-[40px] flex items-center justify-center text-[11px] sm:text-xs font-light rounded-full transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "batches"
                  ? "bg-black text-white font-normal shadow-sm"
                  : "text-neutral-700 hover:text-black"
              }`}
            >
              Batches on Hand
            </button>
            <button
              onClick={() => setActiveTab("movements")}
              className={`flex-1 sm:flex-initial px-3.5 sm:px-4 min-h-[40px] flex items-center justify-center text-[11px] sm:text-xs font-light rounded-full transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "movements"
                  ? "bg-black text-white font-normal shadow-sm"
                  : "text-neutral-700 hover:text-black"
              }`}
            >
              Stock Movements Ledger
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <Link
              href="/products/new"
              className="flex items-center justify-center gap-1.5 px-3 sm:px-4 h-10 rounded-full bg-white/70 text-neutral-800 border border-white/80 text-xs font-light shadow-sm hover:bg-black hover:text-white transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#E0FE52] shrink-0" />
              <span>Add New Product</span>
            </Link>

            <button
              type="button"
              onClick={() => setPackFromBulkOpen(true)}
              className="flex items-center justify-center gap-1.5 px-3 sm:px-4 h-10 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-xs font-normal shadow-sm transition-all cursor-pointer whitespace-nowrap"
            >
              <Droplets className="w-3.5 h-3.5 text-[#E0FE52] shrink-0" />
              <span>Pack from Bulk</span>
            </button>

            <button
              type="button"
              onClick={() => setAdjustStockOpen(true)}
              className="flex items-center justify-center gap-1.5 px-3 sm:px-4 h-10 rounded-full bg-white/70 text-neutral-800 border border-white/80 text-xs font-light shadow-sm hover:bg-white transition-all whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Adjust Stock</span>
            </button>

            <button
              type="button"
              onClick={() => setReceiveStockOpen(true)}
              className="flex items-center justify-center gap-1.5 px-3 sm:px-5 h-10 rounded-full bg-black text-white text-xs font-normal shadow-md hover:scale-105 active:scale-95 transition-all whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#E0FE52] shrink-0" />
              <span>Receive Stock</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Batch-wise Stock Table */}
        {activeTab === "batches" && (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-sm">
            <div className="p-5 border-b border-white/60 flex items-center justify-between">
              <h3 className="text-sm font-normal text-neutral-900">
                Active Batches (FEFO Sorted)
              </h3>
              <span className="text-xs text-neutral-500 font-light">
                Earliest expiry issued first
              </span>
            </div>

            {/* Mobile Batches List */}
            <div className="md:hidden p-3 space-y-2.5">
              {batches.map((b) => (
                <div
                  key={`m-${b.id}`}
                  className="rounded-2xl bg-white/70 border border-white/90 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-medium text-neutral-800 bg-white px-2 py-0.5 rounded-lg border border-black/10">
                          {b.batch_number}
                        </span>
                        <BatchPackBadge batch={b} />
                      </div>
                      <p className="text-sm font-medium text-neutral-900 leading-snug">
                        {b.product_name}
                      </p>
                      <p className="text-[11px] text-neutral-500 font-light">
                        {b.variant_name} • <span className="font-mono">{b.sku}</span>
                      </p>
                    </div>
                    <span className="font-semibold text-xs text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 whitespace-nowrap shrink-0">
                      {b.qty_remaining} On Hand
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="bg-white/70 rounded-xl px-2.5 py-1.5">
                      <span className="text-[10px] text-neutral-500 block">Cost / Total Value</span>
                      <span className="font-medium text-neutral-900">
                        {formatINR(b.cost_per_unit)} • {formatINR(b.qty_remaining * b.cost_per_unit)}
                      </span>
                    </div>
                    <div className="bg-white/70 rounded-xl px-2.5 py-1.5">
                      <span className="text-[10px] text-neutral-500 block">Received / Expiry</span>
                      <span className="font-medium text-neutral-800">
                        {b.qty_received} • <span className="text-emerald-700">{b.expiry_date}</span>
                      </span>
                    </div>
                  </div>

                  {b.product_id && (
                    <div className="flex justify-end pt-1 border-t border-black/5">
                      <Link
                        href={`/products/${b.product_id}/edit`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white hover:bg-black text-neutral-800 hover:text-white border border-black/10 text-[11px] font-medium transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit Product</span>
                      </Link>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="hidden md:block table-wrapper">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                  <tr>
                    <th className="py-4 px-6 font-normal">Batch #</th>
                    <th className="py-4 px-4 font-normal">Product Variant</th>
                    <th className="py-4 px-4 font-normal">Mfg Date</th>
                    <th className="py-4 px-4 font-normal">Expiry Date</th>
                    <th className="py-4 px-4 text-right font-normal">Received</th>
                    <th className="py-4 px-4 text-right font-normal">On Hand</th>
                    <th className="py-4 px-4 text-right font-normal">Cost / Unit</th>
                    <th className="py-4 px-4 text-right font-normal">Total Value</th>
                    <th className="py-4 px-6 text-right font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/50">
                  {batches.map((b) => (
                    <tr key={b.id} className="hover:bg-white/40 transition-colors">
                      <td className="py-4 px-6">
                        <span className="font-mono font-normal text-neutral-800 bg-white/70 px-2.5 py-1 rounded-lg border border-white/80 whitespace-nowrap">
                          {b.batch_number}
                        </span>
                      </td>
                      <td className="py-4 px-4">
                        <div className="font-normal text-neutral-900 flex items-center gap-1.5">
                          <span>{b.product_name}</span>
                          <BatchPackBadge batch={b} />
                        </div>
                        <div className="text-[11px] text-neutral-500 font-light">{b.variant_name} ({b.sku})</div>
                      </td>
                      <td className="py-4 px-4 text-neutral-600 font-light">{b.mfg_date}</td>
                      <td className="py-4 px-4 font-medium text-emerald-700">{b.expiry_date}</td>
                      <td className="py-4 px-4 text-right text-neutral-500 font-light">{b.qty_received}</td>
                      <td className="py-4 px-4 text-right">
                        <span className="font-medium text-sm text-neutral-900 bg-emerald-50/80 text-emerald-800 px-2 py-0.5 rounded-lg border border-emerald-100">
                          {b.qty_remaining}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-right font-light text-neutral-700">{formatINR(b.cost_per_unit)}</td>
                      <td className="py-4 px-4 text-right font-medium text-neutral-900">{formatINR(b.qty_remaining * b.cost_per_unit)}</td>
                      <td className="py-4 px-6 text-right">
                        {b.product_id ? (
                          <Link
                            href={`/products/${b.product_id}/edit`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/80 hover:bg-black text-neutral-800 hover:text-white border border-white/90 text-[11px] font-medium transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit Product</span>
                          </Link>
                        ) : (
                          <span className="text-neutral-300">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 2: Stock Movements Ledger */}
        {activeTab === "movements" && (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none">
            <div className="p-5 border-b border-white/50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-normal text-neutral-900">Immutable Stock Ledger</h3>
                <p className="text-xs text-neutral-500 font-light mt-0.5">Every quantity change is recorded as an audited ledger entry</p>
              </div>
            </div>

            {/* Mobile Movements List */}
            <div className="md:hidden p-3 space-y-2.5">
              {movements.map((m) => (
                <div
                  key={`mm-${m.id}`}
                  className="rounded-2xl bg-white/70 border border-white/90 p-3.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-neutral-900 min-w-0">{m.product}</p>
                    <span
                      className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                        m.type.includes("in") ? "text-emerald-700" : "text-rose-600"
                      }`}
                    >
                      {m.type.includes("in") ? `+${m.quantity}` : `-${m.quantity}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize ${
                        m.type.includes("in")
                          ? "bg-emerald-50 text-emerald-800 border-emerald-100"
                          : "bg-rose-50 text-rose-800 border-rose-100"
                      }`}
                    >
                      {m.type}
                    </span>
                    <span className="font-mono text-neutral-500">{m.batch_number}</span>
                    <span className="font-mono text-[10px] text-neutral-400">{m.date}</span>
                  </div>
                  <p className="text-[11px] text-neutral-600 font-light">{m.reason}</p>
                </div>
              ))}
            </div>

            <div className="hidden md:block table-wrapper">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                  <tr>
                    <th className="py-4 px-6">Timestamp</th>
                    <th className="py-4 px-4">Product</th>
                    <th className="py-4 px-4">Movement Type</th>
                    <th className="py-4 px-4">Batch Ref</th>
                    <th className="py-4 px-4 text-right">Qty</th>
                    <th className="py-4 px-4">Source / Ref</th>
                    <th className="py-4 px-6">Reason / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/50">
                  {movements.map((m) => (
                    <tr key={m.id} className="hover:bg-white/40 transition-colors">
                      <td className="py-4 px-6 font-mono text-neutral-500">{m.date}</td>
                      <td className="py-4 px-4 font-normal text-neutral-900">{m.product}</td>
                      <td className="py-4 px-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-light border capitalize ${
                            m.type.includes('in')
                              ? "bg-emerald-50 text-emerald-800 border-emerald-100"
                              : "bg-rose-50 text-rose-800 border-rose-100"
                          }`}
                        >
                          {m.type}
                        </span>
                      </td>
                      <td className="py-4 px-4 font-mono text-neutral-600">{m.batch_number}</td>
                      <td className="py-4 px-4 text-right font-medium text-sm text-neutral-900">
                        {m.type.includes('in') ? `+${m.quantity}` : `-${m.quantity}`}
                      </td>
                      <td className="py-4 px-4 font-mono text-xs text-neutral-600">{m.ref_doc}</td>
                      <td className="py-4 px-6 text-neutral-600 font-light">{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Receive Stock Modal */}
      <Dialog open={receiveStockOpen} onOpenChange={setReceiveStockOpen}>
        <DialogContent className="sm:max-w-lg p-6 rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/80 shadow-2xl">
          <DialogHeader className="pb-3 pr-8 border-b border-neutral-100 text-left">
            <DialogTitle className="text-base font-normal text-neutral-900">
              Receive Stock from Supplier / Factory
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleReceiveStock} className="space-y-4 mt-3">
            <div>
              <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                Product Variant
              </label>
              <StyledSelect
                aria-label="Product Variant"
                value={receiveForm.variant_id}
                onChange={(e) => {
                  const sel = variantsList.find((v) => v.id === e.target.value);
                  setReceiveForm({
                    ...receiveForm,
                    variant_id: e.target.value,
                    cost_per_unit: sel ? sel.cost : receiveForm.cost_per_unit,
                  });
                }}
                className="w-full h-11 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
              >
                {variantsList.length === 0 ? (
                  <option value="">No product variants found</option>
                ) : (
                  variantsList.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.prodName} - {v.name} ({v.sku})
                    </option>
                  ))
                )}
              </StyledSelect>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-normal text-neutral-700">
                    Batch Number *
                  </label>
                  <button
                    type="button"
                    onClick={() => setAutoBatchMode((prev) => !prev)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition-colors ${
                      autoBatchMode
                        ? "bg-black text-[#D4F732]"
                        : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                    }`}
                  >
                    {autoBatchMode ? "Auto Monthly" : "Custom"}
                  </button>
                </div>
                <input
                  type="text"
                  value={receiveForm.batch_number}
                  readOnly={autoBatchMode}
                  onChange={(e) => {
                    if (autoBatchMode) return;
                    setReceiveForm({ ...receiveForm, batch_number: e.target.value.toUpperCase() });
                  }}
                  placeholder="e.g. STK-DW-250ML-RET-BTL-2612-01"
                  required
                  className={`w-full h-11 px-4 text-xs font-mono rounded-full border border-neutral-200/80 focus:outline-none focus:ring-2 focus:ring-[#D4F732] ${
                    autoBatchMode
                      ? "bg-neutral-100/90 text-neutral-700 cursor-default"
                      : "bg-white/60 backdrop-blur-md text-neutral-900"
                  }`}
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Quantity (Units) *
                </label>
                <input
                  type="number"
                  value={receiveForm.quantity}
                  onChange={(e) => setReceiveForm({ ...receiveForm, quantity: Number(e.target.value) })}
                  required
                  min="1"
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Manufacturing Date
                </label>
                <input
                  type="date"
                  value={receiveForm.mfg_date}
                  onChange={(e) => setReceiveForm({ ...receiveForm, mfg_date: e.target.value })}
                  className="w-full min-w-0 h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Expiry Date
                </label>
                <input
                  type="date"
                  value={receiveForm.expiry_date}
                  onChange={(e) => setReceiveForm({ ...receiveForm, expiry_date: e.target.value })}
                  className="w-full min-w-0 h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Cost Per Unit (₹)
                </label>
                <input
                  type="number"
                  value={receiveForm.cost_per_unit}
                  onChange={(e) => setReceiveForm({ ...receiveForm, cost_per_unit: Number(e.target.value) })}
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>

              <div>
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Supplier / Source
                </label>
                <input
                  type="text"
                  value={receiveForm.supplier}
                  onChange={(e) => setReceiveForm({ ...receiveForm, supplier: e.target.value })}
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>

            <div className="pt-3 text-right">
              <button
                type="submit"
                disabled={submittingReceive}
                className="px-6 h-11 rounded-full bg-black text-white text-xs font-normal shadow-sm hover:scale-105 active:scale-95 transition-all disabled:opacity-50"
              >
                {submittingReceive ? "Posting..." : "Post Stock Receipt to Ledger"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Adjust Stock Modal */}
      <Dialog open={adjustStockOpen} onOpenChange={setAdjustStockOpen}>
        <DialogContent className="sm:max-w-md p-6 rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/80 shadow-2xl">
          <DialogHeader className="pb-3 pr-8 border-b border-neutral-100 text-left">
            <DialogTitle className="text-base font-normal text-neutral-900">
              Record Stock Adjustment
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleAdjustStock} className="space-y-4 mt-3">
            <div>
              <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                Select Batch
              </label>
              <StyledSelect
                aria-label="Select Batch"
                value={adjustForm.batch_id}
                onChange={(e) => setAdjustForm({ ...adjustForm, batch_id: e.target.value })}
                className="w-full h-11 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
              >
                {batches.length === 0 ? (
                  <option value="">No batches available</option>
                ) : (
                  batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batch_number} ({b.product_name} - {b.qty_remaining} on hand)
                    </option>
                  ))
                )}
              </StyledSelect>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Adjustment Type
                </label>
                <StyledSelect
                  aria-label="Adjustment Type"
                  value={adjustForm.type}
                  onChange={(e) => setAdjustForm({ ...adjustForm, type: e.target.value })}
                  className="w-full h-11 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                >
                  <option value="damage_out">Damaged / Leaked (-)</option>
                  <option value="expiry_out">Expired (-)</option>
                  <option value="adjustment_out">Missing / Shrinkage (-)</option>
                  <option value="adjustment_in">Audit Surplus (+)</option>
                </StyledSelect>
              </div>

              <div>
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Quantity
                </label>
                <input
                  type="number"
                  value={adjustForm.quantity}
                  onChange={(e) => setAdjustForm({ ...adjustForm, quantity: Number(e.target.value) })}
                  min="1"
                  required
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                Reason / Investigation Note
              </label>
              <textarea
                value={adjustForm.reason}
                onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                rows={2}
                placeholder="e.g. Broken seal during van transit"
                className="w-full p-3.5 text-xs bg-white/60 backdrop-blur-md rounded-2xl border border-neutral-200/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D4F732]"
              />
            </div>

            <div className="pt-2 text-right">
              <button
                type="submit"
                className="px-6 h-11 rounded-full bg-black text-white text-xs font-normal shadow-sm hover:scale-105 active:scale-95 transition-all"
              >
                Record Adjustment
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pack from Bulk Liquid Modal */}
      <Dialog open={packFromBulkOpen} onOpenChange={setPackFromBulkOpen}>
        <DialogContent className="sm:max-w-lg p-6 rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/80 shadow-2xl">
          <DialogHeader className="pb-3 pr-8 border-b border-neutral-100 text-left">
            <DialogTitle className="text-base font-normal text-neutral-900 flex items-center gap-2">
              <Droplets className="w-5 h-5 text-sky-600" />
              <span>Pack / Bottle from Bulk Liquid</span>
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handlePackStock} className="space-y-4 mt-3">
            {/* Source Bulk Variant */}
            <div>
              <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                Source Bulk Chemical / Liquid *
              </label>
              <StyledSelect
                aria-label="Select Source Bulk Variant"
                value={packForm.source_variant_id}
                onChange={(e) => {
                  const sId = e.target.value;
                  setPackForm((prev) => ({
                    ...prev,
                    source_variant_id: sId,
                  }));
                }}
                className="w-full h-11 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900"
              >
                <option value="">Select Bulk Liquid Variant</option>
                {variantsList.map((v) => {
                  const bStock = batches
                    .filter((b) => b.product_variant_id === v.id)
                    .reduce((sum, b) => sum + b.qty_remaining, 0);
                  return (
                    <option key={v.id} value={v.id}>
                      {v.prodName} — {v.packSize} ({bStock} available on hand)
                    </option>
                  );
                })}
              </StyledSelect>
            </div>

            {/* Target Packaged Variant */}
            <div>
              <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                Target Packaged Size / Format *
              </label>
              <StyledSelect
                aria-label="Select Target Pack Variant"
                value={packForm.target_variant_id}
                onChange={(e) => handleTargetVariantChange(e.target.value)}
                className="w-full h-11 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900"
              >
                <option value="">Select Target Package (e.g. 1L Pouch Pack)</option>
                {variantsList
                  .filter((v) => v.id !== packForm.source_variant_id)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.prodName} — {v.name || v.packSize} ({v.sku})
                    </option>
                  ))}
              </StyledSelect>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Packs to Make (Units) *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={packForm.quantity_to_pack}
                  onChange={(e) =>
                    setPackForm({
                      ...packForm,
                      quantity_to_pack: Math.max(1, parseInt(e.target.value, 10) || 1),
                    })
                  }
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900 font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Liquid per Pack (Liters)
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={packForm.units_consumed_per_pack}
                  onChange={(e) =>
                    setPackForm({
                      ...packForm,
                      units_consumed_per_pack: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Packaging Cost / Unit (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={packForm.packaging_cost_per_unit}
                  onChange={(e) =>
                    setPackForm({
                      ...packForm,
                      packaging_cost_per_unit: Number(e.target.value) || 0,
                    })
                  }
                  placeholder="e.g. 3.00 for pouch"
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900"
                />
              </div>

              <div>
                <label className="block text-xs font-normal text-neutral-700 mb-1.5">
                  Packaging Note
                </label>
                <input
                  type="text"
                  value={packForm.notes}
                  onChange={(e) => setPackForm({ ...packForm, notes: e.target.value })}
                  placeholder="e.g. Batch run for upcoming orders"
                  className="w-full h-11 px-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-neutral-200/80 text-neutral-900"
                />
              </div>
            </div>

            {/* Live Calculation Preview Banner */}
            {(() => {
              const totalBulkUsed = (packForm.quantity_to_pack || 0) * (packForm.units_consumed_per_pack || 1);
              const sourceVar = variantsList.find((v) => v.id === packForm.source_variant_id);
              const sourceUnitCost = sourceVar?.cost || 0;
              const unitTotalCost =
                sourceUnitCost * (packForm.units_consumed_per_pack || 1) +
                (packForm.packaging_cost_per_unit || 0);

              return (
                <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 text-xs space-y-2">
                  <div className="flex items-center justify-between text-sky-950 font-medium">
                    <span>Summary of Stock Transformation:</span>
                    <span className="font-semibold text-emerald-800">
                      Est. Unit Cost: ₹{unitTotalCost.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-sky-900">
                    <div className="p-2 bg-white/70 rounded-xl">
                      <span className="block text-neutral-500 font-light">Bulk Liquid Deducted:</span>
                      <span className="font-semibold text-rose-700">-{totalBulkUsed} KG / Liters</span>
                    </div>
                    <div className="p-2 bg-white/70 rounded-xl">
                      <span className="block text-neutral-500 font-light">Packaged Stock Added:</span>
                      <span className="font-semibold text-emerald-700">
                        +{packForm.quantity_to_pack} Finished Units
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="pt-2 text-right">
              <button
                type="submit"
                disabled={submittingPack}
                className="px-6 h-11 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-xs font-normal shadow-sm transition-all disabled:opacity-50 cursor-pointer"
              >
                {submittingPack ? "Packaging..." : "Confirm & Pack Stock"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

