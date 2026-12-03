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
  Lock,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { formatINR } from "@/lib/formatting/currency";
import { toIstYMD } from "@/lib/formatting/dates";
import { getCustomers, Customer, CustomerCategory } from "@/lib/services/customers";
import { getProducts } from "@/lib/services/products";
import { createClient } from "@/lib/supabase/client";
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
} from "@/lib/products/variant-category";
import {
  deriveBaseUnitPriceFromOverride,
  type LinePackagingMode,
  parseOrderDocumentMetadata,
  recalculateLinePriceForPackaging,
  resolveLineStockSource,
  resolveLoadedLinePackaging,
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
  base_unit_price: number;
  unit_price: number;
  cost_price: number;
  stock_available: number;
  stock_source: StockDeductionSource;
  packaging_mode: LinePackagingMode;
  line_packaging_total: number | "";
}

const EDIT_STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "confirmed", label: "Confirmed" },
  { value: "processing", label: "Processing" },
  { value: "dispatched", label: "Out for delivery" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

function getCustomerOptionLabel(c: Customer): string {
  const firm = (c.raw_shop_name || "").trim();
  if (firm && firm.toLowerCase() !== c.name.trim().toLowerCase()) {
    return `${firm} (${c.name})`;
  }
  return c.name;
}

export function OrderForm({ orderId }: { orderId?: string }) {
  const isEditMode = Boolean(orderId);
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [customerList, setCustomerList] = useState<Customer[]>([]);
  const [allVariants, setAllVariants] = useState<VariantOption[]>([]);

  const [orderNumber, setOrderNumber] = useState<string>("");
  const [customer, setCustomer] = useState("");
  const [orderDate, setOrderDate] = useState<string>(() => toIstYMD());
  const [orderStatus, setOrderStatus] = useState<string>("confirmed");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [legacyPackagingCharge, setLegacyPackagingCharge] = useState<number>(0);
  const [finalizedInvoiceNumber, setFinalizedInvoiceNumber] = useState<string | null>(null);

  const selectedCustomerObj = useMemo(
    () => customerList.find((c) => c.id === customer) || null,
    [customerList, customer]
  );

  const activeCategory: CustomerCategory = selectedCustomerObj?.type || "retailer";
  const categoryMeta = CUSTOMER_CATEGORY_META[activeCategory];

  const eligibleVariants = useMemo(() => {
    const eligible = filterVariantsForCustomerCategory(allVariants, activeCategory);
    if (!isEditMode) return eligible;
    // Preserve any existing order variants in dropdown even if catalog pricing changed
    const seen = new Set(eligible.map((v) => v.variant_id));
    const extras = allVariants.filter(
      (v) => !seen.has(v.variant_id) && lines.some((l) => l.variant_id === v.variant_id)
    );
    return [...eligible, ...extras];
  }, [allVariants, activeCategory, isEditMode, lines]);

  useEffect(() => {
    let active = true;

    async function loadData() {
      setLoading(true);
      setLoadError(null);
      try {
        const preselectedCustId =
          !orderId && typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("customerId")
            : null;

        const [custs, prods] = await Promise.all([getCustomers(), getProducts()]);
        if (!active) return;
        setCustomerList(custs);

        const flattened: VariantOption[] = [];
        for (const p of prods) {
          if (p.status !== "active" && !orderId) continue;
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

        if (!orderId) {
          setAllVariants(flattened);
          const initialCust =
            (preselectedCustId && custs.find((c) => c.id === preselectedCustId)) ||
            custs[0] ||
            null;
          if (initialCust) {
            setCustomer(initialCust.id);
          }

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
            const basePrice = getCategoryVariantSellingPrice(first, initialCategory);
            setLines([
              {
                variant_id: first.variant_id,
                product_name: first.prod_name,
                pack_size: first.pack,
                quantity: 1,
                base_unit_price: basePrice,
                unit_price: basePrice,
                cost_price: stockInfo.costPrice,
                stock_available: stockInfo.availableUnits,
                stock_source: defaultSrc,
                packaging_mode: "loose",
                line_packaging_total: "",
              },
            ]);
          }
          return;
        }

        // ── Edit Mode: fetch existing order, linked invoices, and recoverable delivery stock ─
        const supabase = createClient();
        const [{ data: ordRow, error: ordErr }, { data: invRows }, { data: orderMovements }] =
          await Promise.all([
            supabase
              .from("orders")
              .select(
                "*, order_items(*, product_variants(id, product_id, name, pack_size, sku, cost_price, selling_price, products(id, name, image_url)))"
              )
              .eq("id", orderId)
              .maybeSingle(),
            supabase
              .from("invoices")
              .select("id, invoice_number, status")
              .eq("order_id", orderId)
              .neq("status", "cancelled"),
            supabase
              .from("stock_movements")
              .select("product_variant_id, quantity, reference_type")
              .eq("reference_id", orderId)
              .like("reference_type", "order_delivery%"),
          ]);

        if (!active) return;
        if (ordErr || !ordRow) {
          setLoadError(ordErr?.message || "Order not found.");
          return;
        }

        const finalizedInv = ((invRows || []) as Array<{
          status?: string | null;
          invoice_number?: string | null;
        }>).find((inv) => inv.status === "finalized");
        setFinalizedInvoiceNumber(
          finalizedInv ? finalizedInv.invoice_number || "Finalized Bill" : null
        );

        // Add back stock held by this order's own delivery movements for accurate edit stock checks
        const recoverableQtyByVariant = new Map<string, number>();
        if (ordRow.delivery_stock_deducted) {
          for (const mv of (orderMovements || []) as Array<{
            product_variant_id?: string | null;
            quantity?: number | string | null;
          }>) {
            if (!mv?.product_variant_id) continue;
            recoverableQtyByVariant.set(
              mv.product_variant_id,
              (recoverableQtyByVariant.get(mv.product_variant_id) || 0) +
                (Number(mv.quantity) || 0)
            );
          }
        }

        const adjustedVariants = flattened.map((v) => {
          const extra = recoverableQtyByVariant.get(v.variant_id) || 0;
          return extra > 0 ? { ...v, current_stock: v.current_stock + extra } : v;
        });

        interface LoadedOrderItemRow {
          id: string;
          product_variant_id: string | null;
          quantity: number | string | null;
          unit_price: number | string | null;
          product_variants?: {
            product_id?: string | null;
            name?: string | null;
            pack_size?: string | null;
            sku?: string | null;
            cost_price?: number | string | null;
            selling_price?: number | string | null;
            products?: { id?: string | null; name?: string | null; image_url?: string | null } | null;
          } | null;
        }

        const rawOrdItems = (ordRow.order_items || []) as LoadedOrderItemRow[];

        // Ensure every ordered variant exists cleanly in adjustedVariants even if inactive/legacy
        for (const it of rawOrdItems) {
          if (!it?.product_variant_id) continue;
          if (!adjustedVariants.some((v) => v.variant_id === it.product_variant_id)) {
            const pv = it.product_variants;
            const packLabel = pv?.pack_size || pv?.name || "Pack";
            adjustedVariants.push({
              id: it.product_variant_id,
              variant_id: it.product_variant_id,
              product_id: pv?.product_id || pv?.products?.id || it.product_variant_id,
              prod_name: pv?.products?.name || "Product",
              name: packLabel,
              pack: packLabel,
              pack_size: packLabel,
              sku: pv?.sku || "",
              cost_price: Number(pv?.cost_price) || 0,
              selling_price: Number(pv?.selling_price) || Number(it.unit_price) || 0,
              current_stock: recoverableQtyByVariant.get(it.product_variant_id) || 0,
              is_combo: false,
              packaging_type: null,
            });
          }
        }

        setAllVariants(adjustedVariants);
        setOrderNumber(ordRow.order_number || "ORD");
        setCustomer(ordRow.customer_id);
        setOrderDate(toIstYMD(ordRow.created_at || new Date()));
        setOrderStatus(ordRow.status || "confirmed");

        const { packagingCharge, stockSources, linePackagingTotals, cleanNotes } =
          parseOrderDocumentMetadata(ordRow.notes);
        setNotes(cleanNotes || "");
        setLegacyPackagingCharge(packagingCharge > 0 ? packagingCharge : 0);

        const ordCust = custs.find((c) => c.id === ordRow.customer_id);
        const ordCategory: CustomerCategory = ordCust?.type || "retailer";

        const loadedLines: OrderLine[] = rawOrdItems
          .filter((it): it is LoadedOrderItemRow & { product_variant_id: string } =>
            Boolean(it?.product_variant_id)
          )
          .map((it, idx) => {
            const matched = adjustedVariants.find(
              (v) => v.variant_id === it.product_variant_id
            )!;
            const explicitSrc = resolveLineStockSource(
              stockSources,
              it.id,
              idx,
              it.product_variant_id
            );
            const resolvedSrc =
              explicitSrc !== "auto"
                ? explicitSrc
                : resolveDefaultLineStockSource({
                    variant: matched,
                    allCatalogVariants: adjustedVariants,
                    customerCategory: ordCategory,
                  });
            const stockInfo = getLineStockAndCostForSource({
              variant: matched,
              allCatalogVariants: adjustedVariants,
              customerCategory: ordCategory,
              stockSource: resolvedSrc,
            });
            const canUseBulk =
              !matched.is_combo &&
              stockInfo.avail.packLiters !== null &&
              stockInfo.avail.packLiters > 0 &&
              (stockInfo.avail.hasBulkTank || stockInfo.avail.isPouchVariant);
            const qty = Number(it.quantity) || 1;
            const rawSavedPrice =
              it.unit_price !== null && it.unit_price !== undefined
                ? Number(it.unit_price)
                : NaN;
            const savedPrice = Number.isFinite(rawSavedPrice)
              ? rawSavedPrice
              : getCategoryVariantSellingPrice(matched, ordCategory);
            const loadedPkg = resolveLoadedLinePackaging({
              linePackagingTotals,
              itemId: it.id,
              index: idx,
              variantId: it.product_variant_id,
              resolvedStockSource: resolvedSrc,
              savedUnitPrice: savedPrice,
              quantity: qty,
              customerCategory: ordCategory,
              canUseBulk,
            });

            return {
              variant_id: matched.variant_id,
              product_name: matched.prod_name,
              pack_size: matched.pack,
              quantity: qty,
              base_unit_price: loadedPkg.baseUnitPrice,
              unit_price: loadedPkg.unitPrice,
              cost_price: stockInfo.costPrice,
              stock_available: stockInfo.availableUnits,
              stock_source: resolvedSrc,
              packaging_mode: loadedPkg.packagingMode,
              line_packaging_total: loadedPkg.linePackagingTotal,
            };
          });

        setLines(loadedLines);
      } catch (e) {
        console.warn("Could not load data for order form", e);
        if (orderId) {
          setLoadError("Could not load order details.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadData();
    return () => {
      active = false;
    };
  }, [orderId]);

  const itemsLocked = Boolean(finalizedInvoiceNumber);

  const handleCustomerChange = (newCustId: string) => {
    if (itemsLocked) return;
    setCustomer(newCustId);
    const nextCust = customerList.find((c) => c.id === newCustId);
    const nextCategory: CustomerCategory = nextCust?.type || "retailer";
    const nextEligible = filterVariantsForCustomerCategory(allVariants, nextCategory);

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
        const basePrice = getCategoryVariantSellingPrice(first, nextCategory);
        return [
          {
            variant_id: first.variant_id,
            product_name: first.prod_name,
            pack_size: first.pack,
            quantity: 1,
            base_unit_price: basePrice,
            unit_price: basePrice,
            cost_price: stockInfo.costPrice,
            stock_available: stockInfo.availableUnits,
            stock_source: defaultSrc,
            packaging_mode: "loose",
            line_packaging_total: "",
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
        const basePrice = getCategoryVariantSellingPrice(matched, nextCategory);
        return {
          ...line,
          variant_id: matched.variant_id,
          product_name: matched.prod_name,
          pack_size: matched.pack,
          base_unit_price: basePrice,
          unit_price: basePrice,
          cost_price: stockInfo.costPrice,
          stock_available: stockInfo.availableUnits,
          stock_source: defaultSrc,
          packaging_mode: "loose",
          line_packaging_total: "",
        };
      });
    });
  };

  const addLine = () => {
    if (itemsLocked) return;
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
    const basePrice = getCategoryVariantSellingPrice(picked, activeCategory);
    setLines([
      ...lines,
      {
        variant_id: picked.variant_id,
        product_name: picked.prod_name,
        pack_size: picked.pack,
        quantity: 1,
        base_unit_price: basePrice,
        unit_price: basePrice,
        cost_price: stockInfo.costPrice,
        stock_available: stockInfo.availableUnits,
        stock_source: defaultSrc,
        packaging_mode: "loose",
        line_packaging_total: "",
      },
    ]);
  };

  const handleProductChange = (idx: number, variantId: string) => {
    if (itemsLocked) return;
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
    const basePrice = getCategoryVariantSellingPrice(match, activeCategory);
    const copy = [...lines];
    copy[idx] = {
      ...copy[idx],
      variant_id: match.variant_id,
      product_name: match.prod_name,
      pack_size: match.pack,
      base_unit_price: basePrice,
      unit_price: basePrice,
      cost_price: stockInfo.costPrice,
      stock_available: stockInfo.availableUnits,
      stock_source: defaultSrc,
      packaging_mode: "loose",
      line_packaging_total: "",
    };
    setLines(copy);
  };

  const handleLineStockSourceChange = (idx: number, nextSource: StockDeductionSource) => {
    if (itemsLocked) return;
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

  const handleLinePackagingModeChange = (idx: number, nextMode: LinePackagingMode) => {
    if (itemsLocked) return;
    const copy = [...lines];
    const line = copy[idx];
    const match = allVariants.find((v) => v.variant_id === line.variant_id);
    if (!match) return;
    const nextSource: StockDeductionSource =
      nextMode === "ready_made" ? "ready_made" : "bulk";
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: allVariants,
      customerCategory: activeCategory,
      stockSource: nextSource,
    });
    const nextPkgInput = nextMode === "loose" ? "" : line.line_packaging_total;
    const { unitPrice } = recalculateLinePriceForPackaging({
      baseUnitPrice: line.base_unit_price,
      quantity: line.quantity,
      packagingMode: nextMode,
      linePackagingTotal: nextPkgInput,
      customerCategory: activeCategory,
    });
    copy[idx] = {
      ...line,
      packaging_mode: nextMode,
      line_packaging_total: nextPkgInput,
      stock_source: nextSource,
      cost_price: stockInfo.costPrice,
      stock_available: stockInfo.availableUnits,
      unit_price: unitPrice,
    };
    setLines(copy);
  };

  const handleLinePackagingTotalChange = (idx: number, nextTotal: number | "") => {
    if (itemsLocked) return;
    const copy = [...lines];
    const line = copy[idx];
    const { unitPrice } = recalculateLinePriceForPackaging({
      baseUnitPrice: line.base_unit_price,
      quantity: line.quantity,
      packagingMode: line.packaging_mode,
      linePackagingTotal: nextTotal,
      customerCategory: activeCategory,
    });
    copy[idx] = {
      ...line,
      line_packaging_total: nextTotal,
      unit_price: unitPrice,
    };
    setLines(copy);
  };

  const handleLineQtyChange = (idx: number, nextQty: number) => {
    if (itemsLocked) return;
    const copy = [...lines];
    const line = copy[idx];
    const { unitPrice } = recalculateLinePriceForPackaging({
      baseUnitPrice: line.base_unit_price,
      quantity: nextQty,
      packagingMode: line.packaging_mode,
      linePackagingTotal: line.line_packaging_total,
      customerCategory: activeCategory,
    });
    copy[idx] = {
      ...line,
      quantity: nextQty,
      unit_price: unitPrice,
    };
    setLines(copy);
  };

  const handleLineUnitPriceChange = (idx: number, nextUnitPrice: number) => {
    if (itemsLocked) return;
    const copy = [...lines];
    const line = copy[idx];
    const nextBase = deriveBaseUnitPriceFromOverride({
      enteredUnitPrice: nextUnitPrice,
      quantity: line.quantity,
      packagingMode: line.packaging_mode,
      linePackagingTotal: line.line_packaging_total,
      customerCategory: activeCategory,
    });
    copy[idx] = {
      ...line,
      base_unit_price: nextBase,
      unit_price: nextUnitPrice,
    };
    setLines(copy);
  };

  const removeLine = (idx: number) => {
    if (itemsLocked) return;
    if (lines.length <= 1) {
      toast.error("Order must contain at least one item");
      return;
    }
    setLines(lines.filter((_, i) => i !== idx));
  };

  const orderSubtotal = lines.reduce(
    (acc, l) => acc + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0),
    0
  );

  const handleSave = async (targetStatus: string) => {
    if (!customer) {
      toast.error("Please select a customer");
      return;
    }
    if (!orderDate || !/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) {
      toast.error("Please pick a valid order date");
      return;
    }
    if (lines.length === 0 || lines.some((l) => !l.variant_id || l.quantity <= 0)) {
      toast.error("Please add at least one valid product line with quantity > 0");
      return;
    }

    setSubmitting(true);
    try {
      const payloadBody = {
        customer_id: customer,
        order_date: orderDate,
        status: targetStatus,
        notes: notes || null,
        packaging_charge: 0,
        items: lines.map((l) => ({
          product_variant_id: l.variant_id,
          quantity: l.quantity,
          unit_price: Number(l.unit_price) || 0,
          stock_source: l.stock_source,
          line_packaging_total: recalculateLinePriceForPackaging({
            baseUnitPrice: l.base_unit_price,
            quantity: l.quantity,
            packagingMode: l.packaging_mode,
            linePackagingTotal: l.line_packaging_total,
            customerCategory: activeCategory,
          }).activePackagingTotal,
        })),
      };

      const res = await fetch(isEditMode ? `/api/orders/${orderId}` : "/api/orders", {
        method: isEditMode ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBody),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        throw new Error(
          payload?.error ||
            `Failed to ${isEditMode ? "update" : "create"} order (${res.status})`
        );
      }

      if (isEditMode) {
        toast.success(`Order ${orderNumber || ""} updated successfully.`);
        router.push(`/orders/${orderId}`);
      } else {
        const generatedOrderNumber = payload.order?.order_number;
        toast.success(
          targetStatus === "draft"
            ? `Order ${generatedOrderNumber} saved as draft.`
            : `Order ${generatedOrderNumber} confirmed and saved!`
        );
        router.push("/orders");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save order");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen pb-12">
      <TopHeader
        title={isEditMode ? `Edit Order ${orderNumber}` : "Create Customer Order"}
        subtitle={
          isEditMode
            ? "Update order date, customer, status, items, prices, and packaging"
            : "Select customer to auto-apply category pricing and calculate the bill"
        }
      />

      <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto">
        <div>
          <Link
            href={isEditMode ? `/orders/${orderId}` : "/orders"}
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isEditMode ? `Back to Order ${orderNumber}` : "Cancel and back to orders"}</span>
          </Link>
        </div>

        {loading ? (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-10 text-center border border-white/65 text-xs text-neutral-500">
            {isEditMode ? "Loading order details..." : "Loading customers and catalog..."}
          </div>
        ) : loadError ? (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-10 text-center border border-white/65 space-y-3">
            <p className="text-sm text-rose-700 font-medium">{loadError}</p>
            <Link
              href="/orders"
              className="inline-flex items-center px-4 py-2 rounded-full bg-black text-white text-xs"
            >
              Back to Orders
            </Link>
          </div>
        ) : (
          <form
            aria-label={isEditMode ? "Edit Customer Order Form" : "Create Customer Order Form"}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSave(isEditMode ? orderStatus : "confirmed");
            }}
            className="space-y-6"
          >
            {finalizedInvoiceNumber && (
              <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="font-medium">
                    Linked invoice {finalizedInvoiceNumber} is finalized.
                  </p>
                  <p className="font-light text-amber-800 mt-0.5">
                    Updating Order Date or Delivery Instructions automatically syncs the linked bill, Dashboard, and Reports. Customer, line items, and fulfillment status are locked to protect posted ledger entries and batch stock.
                  </p>
                </div>
              </div>
            )}

            {isEditMode && legacyPackagingCharge > 0 && (
              <div className="p-4 rounded-2xl bg-white/75 border border-black/10 text-xs text-neutral-700 flex items-start gap-2.5">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-neutral-600" aria-hidden="true" />
                <p>
                  Legacy whole-order packaging of{" "}
                  <strong>{formatINR(legacyPackagingCharge)}</strong> was attached earlier. Assign packaging per product row below before saving.
                </p>
              </div>
            )}

            {/* Customer & Order Metadata */}
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 pb-3">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">
                    Customer &amp; Order Details
                  </h2>
                  <p className="text-xs font-light text-neutral-500">
                    Customer category pricing is automatically applied from their profile
                  </p>
                </div>
                <Link
                  href="/customers/new"
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-full bg-white/80 border border-black/10 text-xs font-medium text-neutral-800 hover:bg-black hover:text-white transition-all"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Customer</span>
                </Link>
              </div>

              {customerList.length === 0 ? (
                <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                  <span>No active customers found. Add a customer before saving an order.</span>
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
                    <label
                      htmlFor="order-customer-select"
                      className="block text-xs font-light text-neutral-600 mb-1.5"
                    >
                      Select Customer <span aria-hidden="true">*</span>
                    </label>
                    <StyledSelect
                      id="order-customer-select"
                      name="customer_id"
                      required
                      disabled={itemsLocked}
                      value={customer}
                      onChange={(e) => handleCustomerChange(e.target.value)}
                      className="h-10 py-0 text-xs bg-white/80 border-white/80 disabled:opacity-60"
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
                    <label
                      htmlFor="order-date-input"
                      className="block text-xs font-light text-neutral-600 mb-1.5"
                    >
                      Order Date <span aria-hidden="true">*</span>
                    </label>
                    <input
                      id="order-date-input"
                      name="order_date"
                      type="date"
                      required
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                      className="w-full h-10 px-4 text-xs bg-white/80 backdrop-blur-md rounded-full border border-white/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                    />
                  </div>

                  {isEditMode && (
                    <div className="min-w-0">
                      <label
                        htmlFor="order-status-select"
                        className="block text-xs font-light text-neutral-600 mb-1.5"
                      >
                        Fulfillment Status
                      </label>
                      <StyledSelect
                        id="order-status-select"
                        name="status"
                        disabled={itemsLocked}
                        value={orderStatus}
                        onChange={(e) => setOrderStatus(e.target.value)}
                        className="h-10 py-0 text-xs bg-white/80 border-white/80 disabled:opacity-60"
                      >
                        {EDIT_STATUS_OPTIONS.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </StyledSelect>
                    </div>
                  )}

                  <div className={isEditMode ? "min-w-0" : "sm:col-span-2 min-w-0"}>
                    <label
                      htmlFor="order-notes-input"
                      className="block text-xs font-light text-neutral-600 mb-1.5"
                    >
                      Order Delivery Instructions
                    </label>
                    <input
                      id="order-notes-input"
                      name="notes"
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
                {!itemsLocked && (
                  <button
                    type="button"
                    onClick={addLine}
                    disabled={eligibleVariants.length === 0}
                    className="flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full bg-white/75 text-neutral-800 text-xs font-medium border border-white/80 hover:bg-black hover:text-white transition-all cursor-pointer disabled:opacity-40 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Product</span>
                  </button>
                )}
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
                          <label
                            htmlFor={`order-variant-${idx}`}
                            className="block text-[11px] font-light text-neutral-600 mb-1"
                          >
                            Select Product &amp; Package <span aria-hidden="true">*</span>
                          </label>
                          <StyledSelect
                            id={`order-variant-${idx}`}
                            aria-label="Select Product & Package"
                            disabled={itemsLocked}
                            value={line.variant_id}
                            onChange={(e) => handleProductChange(idx, e.target.value)}
                            className="h-10 py-0 text-xs bg-white/90 border-black/10 disabled:opacity-60"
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
                          <label
                            htmlFor={`order-qty-${idx}`}
                            className="block text-[11px] font-light text-neutral-600 mb-1"
                          >
                            Qty (Packs)
                          </label>
                          <input
                            id={`order-qty-${idx}`}
                            type="number"
                            min="1"
                            step="any"
                            disabled={itemsLocked}
                            value={line.quantity}
                            onChange={(e) =>
                              handleLineQtyChange(idx, Number(e.target.value))
                            }
                            className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900 text-center font-normal disabled:opacity-60"
                          />
                        </div>

                        <div className="sm:col-span-2 min-w-0">
                          <label
                            htmlFor={`order-price-${idx}`}
                            className="block text-[11px] font-light text-neutral-600 mb-1"
                          >
                            Price / Pack (₹)
                          </label>
                          <input
                            id={`order-price-${idx}`}
                            type="number"
                            min="0"
                            step="any"
                            disabled={itemsLocked}
                            value={line.unit_price}
                            onChange={(e) =>
                              handleLineUnitPriceChange(idx, Number(e.target.value))
                            }
                            className="w-full h-10 px-3 text-xs bg-white/90 rounded-full border border-black/10 text-neutral-900 text-right font-normal disabled:opacity-60"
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
                          {!itemsLocked && (
                            <button
                              type="button"
                              onClick={() => removeLine(idx)}
                              aria-label={`Remove item line ${idx + 1}`}
                              className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-neutral-400 hover:text-rose-600 hover:bg-white/80 rounded-full transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {/* Dynamic Per-Row Packaging & Stock Source Selector */}
                        {!itemsLocked && (
                          <div className="sm:col-span-12">
                            <LineStockSourceSelector
                              lineKey={`order-line-${idx}`}
                              variant={lineVariant}
                              allVariants={allVariants}
                              customerCategory={activeCategory}
                              quantity={line.quantity}
                              stockSource={line.stock_source}
                              packagingMode={line.packaging_mode}
                              linePackagingTotal={line.line_packaging_total}
                              baseCostPrice={line.cost_price}
                              unitPrice={line.unit_price}
                              onChangeMode={(nextMode) =>
                                handleLinePackagingModeChange(idx, nextMode)
                              }
                              onChangeLinePackagingTotal={(nextTotal) =>
                                handleLinePackagingTotalChange(idx, nextTotal)
                              }
                              onChangeSource={(nextSource) =>
                                handleLineStockSourceChange(idx, nextSource)
                              }
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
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
                  {isEditMode ? (
                    <>
                      <Link
                        href={`/orders/${orderId}`}
                        className="px-5 h-11 rounded-full bg-white/80 text-neutral-800 border border-black/10 text-xs font-medium flex items-center justify-center gap-2 hover:bg-white transition-all whitespace-nowrap"
                      >
                        <span>Cancel</span>
                      </Link>
                      <button
                        type="submit"
                        disabled={submitting || customerList.length === 0 || lines.length === 0}
                        className="px-7 h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal flex items-center justify-center gap-2 hover:bg-neutral-800 active:scale-95 transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-4 h-4 text-[#D7FF00]" />
                        <span>{submitting ? "Saving Changes..." : "Save Order Changes"}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={submitting || customerList.length === 0 || lines.length === 0}
                        onClick={() => void handleSave("draft")}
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
                    </>
                  )}
                </div>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
