"use client";

import { useState, useMemo, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Plus,
  Trash2,
  FileText,
  CheckCircle2,
  ShieldAlert,
  Save,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { calculateInvoice, LineItemCalculationInput } from "@/lib/calculations/money";
import { formatINR } from "@/lib/formatting/currency";
import { toIstYMD } from "@/lib/formatting/dates";
import { getCustomers, Customer, CustomerCategory } from "@/lib/services/customers";
import { getProducts } from "@/lib/services/products";
import { createClient } from "@/lib/supabase/client";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  PAYMENT_METHOD_OPTIONS,
  PaymentMethod,
} from "@/lib/invoices/payment-settlement";
import {
  isValidPaymentCollector,
  PAYMENT_COLLECTORS,
} from "@/lib/payments/payment-collector";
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
  formatDocumentNotes,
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
  hsn: string;
  unit_price: number;
  tax_rate: number;
  stock_on_hand: number;
}

interface BillLineItem extends VariantOption {
  quantity: number;
  base_unit_price: number;
  discount_percent: number;
  stock_source: StockDeductionSource;
  packaging_mode: LinePackagingMode;
  line_packaging_total: number | "";
}

function getDefaultDates(baseYmd?: string) {
  const todayYmd = baseYmd && /^\d{4}-\d{2}-\d{2}$/.test(baseYmd) ? baseYmd : toIstYMD();
  const [y, m, d] = todayYmd.split("-").map(Number);
  const due = new Date(Date.UTC(y, m - 1, d) + 15 * 86400000);
  return {
    today: todayYmd,
    due: due.toISOString().split("T")[0],
  };
}

function NewInvoiceForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialOrderId = searchParams.get("order_id");
  const initialCustomerId = searchParams.get("customerId");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [customerList, setCustomerList] = useState<Customer[]>([]);
  const [variants, setVariants] = useState<VariantOption[]>([]);
  const [pendingOrders, setPendingOrders] = useState<any[]>([]);
  const [sourceOrderId, setSourceOrderId] = useState<string | null>(initialOrderId);

  const [gstEligible, setGstEligible] = useState(false);
  const [businessState, setBusinessState] = useState("Gujarat");
  const [mode, setMode] = useState<"gst" | "non_gst">("non_gst");
  const [customer, setCustomer] = useState("");

  const activeCategory: CustomerCategory = useMemo(() => {
    const sel = customerList.find((c) => c.id === customer);
    return sel?.type || "retailer";
  }, [customerList, customer]);

  const eligibleVariants = useMemo(
    () => filterVariantsForCustomerCategory(variants, activeCategory),
    [variants, activeCategory]
  );

  const defaults = useMemo(() => getDefaultDates(), []);
  const [invoiceDate, setInvoiceDate] = useState(defaults.today);
  const [dueDate, setDueDate] = useState(defaults.due);
  const [isInterState, setIsInterState] = useState(false);
  const [roundOffEnabled, setRoundOffEnabled] = useState(true);
  const [notes, setNotes] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<"unpaid" | "paid">("unpaid");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [paymentCollectedBy, setPaymentCollectedBy] = useState<string>("");
  const [paymentAmountOverride, setPaymentAmountOverride] = useState<string | null>(null);
  const [paymentReference, setPaymentReference] = useState("");
  const [lines, setLines] = useState<BillLineItem[]>([]);

  useEffect(() => {
    async function loadInitialData() {
      setLoading(true);
      try {
        const supabase = createClient();
        const [custs, prods, { data: settings }] = await Promise.all([
          getCustomers(),
          getProducts(),
          supabase
            .from("business_settings")
            .select("gst_enabled, gst_confirmed, gstin, state, round_off_enabled")
            .eq("business_id", "00000000-0000-0000-0000-000000000001")
            .maybeSingle(),
        ]);

        setCustomerList(custs);

        const flatVariants: VariantOption[] = [];
        for (const p of prods) {
          if (p.status !== "active") continue;
          for (const v of p.variants) {
            flatVariants.push({
              id: v.id,
              variant_id: v.id,
              product_id: v.product_id,
              prod_name: p.name,
              name: v.name || v.pack_size || "Standard",
              pack: v.pack_size || v.name || "Standard",
              pack_size: v.pack_size || v.name || "Standard",
              sku: v.sku || p.sku || "",
              hsn: p.hsn || "",
              cost_price: Number(v.cost_price) || 0,
              selling_price: Number(v.selling_price) || 0,
              unit_price: Number(v.selling_price) || 0,
              wholesale_price: v.wholesale_price,
              wholesale_cost: v.wholesale_cost,
              retail_price: v.retail_price,
              retail_cost: v.retail_cost,
              reseller_price: v.reseller_price,
              reseller_cost: v.reseller_cost,
              tax_rate: Number(v.tax_rate) || 18,
              current_stock: Number(v.current_stock) || 0,
              stock_on_hand: Number(v.current_stock) || 0,
              is_combo: Boolean(v.is_combo),
              packaging_type: v.packaging_type ?? null,
              is_pre_packed: v.is_pre_packed,
              has_batches: v.has_batches,
              bulk_liquid_liters: p.bulk_liquid_liters,
              bulk_liquid_cost: p.bulk_liquid_cost,
            });
          }
        }
        const resolvedVariants = flatVariants.map((fv) => {
          const stockInfo = getLineStockAndCostForSource({
            variant: fv,
            allCatalogVariants: flatVariants,
            customerCategory: "retailer",
            stockSource: "auto",
          });
          return { ...fv, stock_on_hand: stockInfo.availableUnits };
        });
        setVariants(resolvedVariants);

        const isGstReady = Boolean(
          settings?.gst_enabled &&
          settings?.gst_confirmed &&
          settings?.gstin &&
          settings.gstin.trim().length === 15
        );
        setGstEligible(isGstReady);
        setMode(isGstReady ? "gst" : "non_gst");
        if (settings?.state) setBusinessState(settings.state);
        if (typeof settings?.round_off_enabled === "boolean") {
          setRoundOffEnabled(settings.round_off_enabled);
        }

        // If ?order_id=... is provided, prefill customer & order items directly
        if (initialOrderId) {
          const { data: ord } = await supabase
            .from("orders")
            .select("id, order_number, customer_id, notes, created_at, order_items(*)")
            .eq("id", initialOrderId)
            .maybeSingle();

          if (ord) {
            setCustomer(ord.customer_id);
            setSourceOrderId(ord.id);
            if (ord.created_at) {
              const ordDates = getDefaultDates(toIstYMD(ord.created_at));
              setInvoiceDate(ordDates.today);
              setDueDate(ordDates.due);
            }
            const ordCustCat: CustomerCategory =
              custs.find((c) => c.id === ord.customer_id)?.type || "retailer";
            const { linePackagingTotals, stockSources } = parseOrderDocumentMetadata(ord.notes);

            const loadedLines: BillLineItem[] = (ord.order_items || [])
              .map((it: any, idx: number) => {
                const matched = resolvedVariants.find((v) => v.variant_id === it.product_variant_id);
                if (!matched) return null;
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
                        allCatalogVariants: resolvedVariants,
                        customerCategory: ordCustCat,
                      });
                const stockInfo = getLineStockAndCostForSource({
                  variant: matched,
                  allCatalogVariants: resolvedVariants,
                  customerCategory: ordCustCat,
                  stockSource: resolvedSrc,
                });
                const canUseBulk =
                  !matched.is_combo &&
                  stockInfo.avail.packLiters !== null &&
                  stockInfo.avail.packLiters > 0 &&
                  (stockInfo.avail.hasBulkTank || stockInfo.avail.isPouchVariant);
                const loadedQty = Number(it.quantity) || 1;
                const loadedPkgState = resolveLoadedLinePackaging({
                  linePackagingTotals,
                  itemId: it.id,
                  index: idx,
                  variantId: it.product_variant_id,
                  resolvedStockSource: resolvedSrc,
                  savedUnitPrice:
                    Number(it.unit_price) || getCategoryVariantSellingPrice(matched, ordCustCat),
                  quantity: loadedQty,
                  customerCategory: ordCustCat,
                  canUseBulk,
                });
                return {
                  ...matched,
                  quantity: loadedQty,
                  base_unit_price: loadedPkgState.baseUnitPrice,
                  unit_price: loadedPkgState.unitPrice,
                  cost_price: stockInfo.costPrice,
                  stock_on_hand: stockInfo.availableUnits,
                  discount_percent: 0,
                  stock_source: resolvedSrc,
                  packaging_mode: loadedPkgState.packagingMode,
                  line_packaging_total: loadedPkgState.linePackagingTotal,
                };
              })
              .filter(Boolean) as BillLineItem[];
            if (loadedLines.length > 0) {
              setLines(loadedLines);
              setLoading(false);
              return;
            }
          }
        }

        const initialCust =
          (initialCustomerId && custs.find((c) => c.id === initialCustomerId)) ||
          custs[0] ||
          null;
        if (initialCust) {
          setCustomer(initialCust.id);
        }
        const initialCat: CustomerCategory = initialCust?.type || "retailer";
        const initialEligible = filterVariantsForCustomerCategory(resolvedVariants, initialCat);
        if (initialEligible.length > 0) {
          const first = initialEligible[0];
          const defaultSrc = resolveDefaultLineStockSource({
            variant: first,
            allCatalogVariants: resolvedVariants,
            customerCategory: initialCat,
          });
          const stockInfo = getLineStockAndCostForSource({
            variant: first,
            allCatalogVariants: resolvedVariants,
            customerCategory: initialCat,
            stockSource: defaultSrc,
          });
          const basePrice = getCategoryVariantSellingPrice(first, initialCat);
          setLines([
            {
              ...first,
              cost_price: stockInfo.costPrice,
              stock_on_hand: stockInfo.availableUnits,
              base_unit_price: basePrice,
              unit_price: basePrice,
              quantity: 1,
              discount_percent: 0,
              stock_source: defaultSrc,
              packaging_mode: "loose",
              line_packaging_total: "",
            },
          ]);
        }
      } catch (e) {
        console.warn("Could not load invoice form data:", e);
      } finally {
        setLoading(false);
      }
    }
    loadInitialData();
  }, [initialOrderId, initialCustomerId]);

  useEffect(() => {
    async function fetchOrdersForCustomer() {
      if (!customer) {
        setPendingOrders([]);
        return;
      }
      try {
        const supabase = createClient();
        const { data: ords } = await supabase
          .from("orders")
          .select("id, order_number, notes, created_at, status, order_items(id, quantity, unit_price, product_variant_id)")
          .eq("customer_id", customer)
          .neq("status", "cancelled")
          .order("created_at", { ascending: false })
          .limit(3);

        setPendingOrders(ords || []);
      } catch (e) {
        console.warn("Could not load orders for customer", e);
      }
    }
    fetchOrdersForCustomer();
  }, [customer]);

  const handleLoadOrder = (ord: any) => {
    const items = ord.order_items || [];
    if (items.length === 0) {
      toast.error("This order has no line items.");
      return;
    }
    const { linePackagingTotals, stockSources } = parseOrderDocumentMetadata(ord.notes);
    const newLines: BillLineItem[] = items
      .map((it: any, idx: number) => {
        const matched = variants.find((v) => v.variant_id === it.product_variant_id);
        if (!matched) return null;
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
                allCatalogVariants: variants,
                customerCategory: activeCategory,
              });
        const stockInfo = getLineStockAndCostForSource({
          variant: matched,
          allCatalogVariants: variants,
          customerCategory: activeCategory,
          stockSource: resolvedSrc,
        });
        const canUseBulk =
          !matched.is_combo &&
          stockInfo.avail.packLiters !== null &&
          stockInfo.avail.packLiters > 0 &&
          (stockInfo.avail.hasBulkTank || stockInfo.avail.isPouchVariant);
        const loadedQty = Number(it.quantity) || 1;
        const loadedPkgState = resolveLoadedLinePackaging({
          linePackagingTotals,
          itemId: it.id,
          index: idx,
          variantId: it.product_variant_id,
          resolvedStockSource: resolvedSrc,
          savedUnitPrice:
            Number(it.unit_price) || getCategoryVariantSellingPrice(matched, activeCategory),
          quantity: loadedQty,
          customerCategory: activeCategory,
          canUseBulk,
        });
        return {
          ...matched,
          quantity: loadedQty,
          base_unit_price: loadedPkgState.baseUnitPrice,
          unit_price: loadedPkgState.unitPrice,
          cost_price: stockInfo.costPrice,
          stock_on_hand: stockInfo.availableUnits,
          discount_percent: 0,
          stock_source: resolvedSrc,
          packaging_mode: loadedPkgState.packagingMode,
          line_packaging_total: loadedPkgState.linePackagingTotal,
        };
      })
      .filter(Boolean) as BillLineItem[];

    if (newLines.length === 0) {
      toast.error("Products from this order are no longer active in catalog.");
      return;
    }
    if (ord.created_at) {
      const ordDates = getDefaultDates(toIstYMD(ord.created_at));
      setInvoiceDate(ordDates.today);
      setDueDate(ordDates.due);
    }
    setSourceOrderId(ord.id);
    setLines(newLines);
    toast.success(`Loaded ${newLines.length} item(s) from Order ${ord.order_number}`);
  };

  const handleCustomerChange = (newCustId: string) => {
    setCustomer(newCustId);
    const nextCust = customerList.find((c) => c.id === newCustId);
    const nextCat: CustomerCategory = nextCust?.type || "retailer";
    const nextEligible = filterVariantsForCustomerCategory(variants, nextCat);
    if (nextEligible.length === 0) {
      setLines([]);
      return;
    }
    setLines((prev) =>
      prev.map((line) => {
        const currentVar = variants.find((v) => v.variant_id === line.variant_id);
        const matched =
          findMatchingVariantForCategory(currentVar, variants, nextCat) || nextEligible[0];
        const defaultSrc = resolveDefaultLineStockSource({
          variant: matched,
          allCatalogVariants: variants,
          customerCategory: nextCat,
        });
        const stockInfo = getLineStockAndCostForSource({
          variant: matched,
          allCatalogVariants: variants,
          customerCategory: nextCat,
          stockSource: defaultSrc,
        });
        const basePrice = getCategoryVariantSellingPrice(matched, nextCat);
        return {
          ...line,
          ...matched,
          cost_price: stockInfo.costPrice,
          stock_on_hand: stockInfo.availableUnits,
          base_unit_price: basePrice,
          unit_price: basePrice,
          stock_source: defaultSrc,
          packaging_mode: "loose",
          line_packaging_total: "",
        };
      })
    );
  };

  const handleProductChange = (idx: number, variantId: string) => {
    const match = variants.find((v) => v.variant_id === variantId);
    if (!match) return;
    const defaultSrc = resolveDefaultLineStockSource({
      variant: match,
      allCatalogVariants: variants,
      customerCategory: activeCategory,
    });
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: variants,
      customerCategory: activeCategory,
      stockSource: defaultSrc,
    });
    const basePrice = getCategoryVariantSellingPrice(match, activeCategory);
    const copy = [...lines];
    copy[idx] = {
      ...copy[idx],
      ...match,
      cost_price: stockInfo.costPrice,
      stock_on_hand: stockInfo.availableUnits,
      base_unit_price: basePrice,
      unit_price: basePrice,
      stock_source: defaultSrc,
      packaging_mode: "loose",
      line_packaging_total: "",
    };
    setLines(copy);
  };

  const handleLineStockSourceChange = (idx: number, nextSource: StockDeductionSource) => {
    const copy = [...lines];
    const line = copy[idx];
    const match = variants.find((v) => v.variant_id === line.variant_id);
    if (!match) return;
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: variants,
      customerCategory: activeCategory,
      stockSource: nextSource,
    });
    copy[idx] = {
      ...line,
      stock_source: nextSource,
      cost_price: stockInfo.costPrice,
      stock_on_hand: stockInfo.availableUnits,
    };
    setLines(copy);
  };

  const handleLinePackagingModeChange = (idx: number, nextMode: LinePackagingMode) => {
    const copy = [...lines];
    const line = copy[idx];
    const match = variants.find((v) => v.variant_id === line.variant_id);
    if (!match) return;
    const nextSource: StockDeductionSource =
      nextMode === "ready_made" ? "ready_made" : "bulk";
    const stockInfo = getLineStockAndCostForSource({
      variant: match,
      allCatalogVariants: variants,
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
      stock_on_hand: stockInfo.availableUnits,
      unit_price: unitPrice,
    };
    setLines(copy);
  };

  const handleLinePackagingTotalChange = (idx: number, nextTotal: number | "") => {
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

  const calculationInputs: LineItemCalculationInput[] = useMemo(() => {
    return lines.map((l) => ({
      quantity: l.quantity,
      unitPrice: Number(l.unit_price) || 0,
      discountPercent: l.discount_percent,
      taxRatePercent: mode === "gst" ? l.tax_rate : 0,
      isTaxInclusive: false,
      isInterState,
    }));
  }, [lines, mode, isInterState]);

  const invoiceTotals = useMemo(() => {
    return calculateInvoice(calculationInputs, roundOffEnabled);
  }, [calculationInputs, roundOffEnabled]);

  const addLine = () => {
    if (eligibleVariants.length === 0) {
      toast.error("Add a product first before adding invoice items");
      return;
    }
    const nextVariant = eligibleVariants[lines.length % eligibleVariants.length];
    const defaultSrc = resolveDefaultLineStockSource({
      variant: nextVariant,
      allCatalogVariants: variants,
      customerCategory: activeCategory,
    });
    const stockInfo = getLineStockAndCostForSource({
      variant: nextVariant,
      allCatalogVariants: variants,
      customerCategory: activeCategory,
      stockSource: defaultSrc,
    });
    const basePrice = getCategoryVariantSellingPrice(nextVariant, activeCategory);
    setLines([
      ...lines,
      {
        ...nextVariant,
        cost_price: stockInfo.costPrice,
        stock_on_hand: stockInfo.availableUnits,
        base_unit_price: basePrice,
        unit_price: basePrice,
        quantity: 1,
        discount_percent: 0,
        stock_source: defaultSrc,
        packaging_mode: "loose",
        line_packaging_total: "",
      },
    ]);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) {
      toast.error("Invoice must contain at least one line item");
      return;
    }
    setLines(lines.filter((_, i) => i !== idx));
  };

  const submitInvoice = async (action: "draft" | "finalize") => {
    if (!customer) {
      toast.error("Please select a customer");
      return;
    }
    if (lines.length === 0 || lines.some((l) => !l.variant_id || l.quantity <= 0)) {
      toast.error("Please add at least one valid product line with quantity > 0");
      return;
    }

    if (action === "finalize") {
      if (mode === "gst" && !gstEligible) {
        toast.error("Configure a 15-character GSTIN and confirm GST eligibility in Settings before finalizing a GST Tax Invoice.");
        return;
      }
      if (
        paymentStatus === "paid" &&
        invoiceTotals.grandTotal > 0 &&
        !isValidPaymentCollector(paymentCollectedBy)
      ) {
        toast.error("Please select who collected this payment (Aryan, Yug, Business Bank, or Other).");
        document.getElementById("new-bill-collected-by")?.focus();
        return;
      }
      if (!sourceOrderId) {
        for (const l of lines) {
          const matchVar = variants.find((v) => v.variant_id === l.variant_id) || l;
          const liveCheck = getLineStockAndCostForSource({
            variant: matchVar,
            allCatalogVariants: variants,
            customerCategory: activeCategory,
            stockSource: l.stock_source,
          });
          if (l.quantity > liveCheck.availableUnits) {
            const modeLabel =
              l.stock_source === "bulk"
                ? "Bulk Tank"
                : l.stock_source === "ready_made"
                ? "ready-made stock"
                : "stock";
            toast.error(
              `Insufficient ${modeLabel} for ${l.prod_name} (${l.pack_size}). Required: ${l.quantity}, Available: ${liveCheck.availableUnits}`
            );
            return;
          }
        }
      }
    }

    setSubmitting(true);
    try {
      const supabase = createClient();
      const selectedCust = customerList.find((c) => c.id === customer);
      const placeOfSupply = selectedCust?.state || businessState || null;

      const { data: inv, error: invErr } = await supabase
        .from("invoices")
        .insert({
          business_id: "00000000-0000-0000-0000-000000000001",
          customer_id: customer,
          order_id: sourceOrderId || null,
          mode,
          place_of_supply: placeOfSupply,
          invoice_date: invoiceDate || defaults.today,
          due_date: dueDate || null,
          subtotal: invoiceTotals.subtotal,
          discount_total: invoiceTotals.discountTotal,
          tax_total: invoiceTotals.taxTotal,
          round_off: invoiceTotals.roundOff,
          grand_total: invoiceTotals.grandTotal,
          status: "draft",
          notes: formatDocumentNotes({
            packagingCharge: 0,
            rawNotes: notes,
          }),
        })
        .select()
        .single();

      if (invErr || !inv) {
        throw new Error(invErr?.message || "Failed to save invoice");
      }

      const itemsToInsert = lines.map((l, idx) => {
        const calc = invoiceTotals.items[idx];
        return {
          business_id: "00000000-0000-0000-0000-000000000001",
          invoice_id: inv.id,
          product_variant_id: l.variant_id,
          description: `${l.prod_name} (${l.pack_size})`,
          sku_snapshot: l.sku || null,
          hsn_snapshot: l.hsn || null,
          quantity: l.quantity,
          unit_price: Number(l.unit_price) || 0,
          discount_percent: l.discount_percent,
          tax_rate: mode === "gst" ? l.tax_rate : 0,
          cgst_rate: calc?.cgstRate || 0,
          sgst_rate: calc?.sgstRate || 0,
          igst_rate: calc?.igstRate || 0,
          line_subtotal: calc?.lineSubtotal || 0,
          line_tax: calc?.taxAmount || 0,
          line_total: calc?.lineTotal || 0,
        };
      });

      const { data: insertedInvItems, error: itemsErr } = await supabase
        .from("invoice_items")
        .insert(itemsToInsert)
        .select("id, product_variant_id");
      if (itemsErr) {
        await supabase.from("invoices").delete().eq("id", inv.id);
        throw new Error(itemsErr.message || "Failed to insert invoice line items");
      }

      const stockSourcesMap: Record<string, StockDeductionSource> = {};
      const linePackagingMap: Record<string, number> = {};
      (insertedInvItems || []).forEach(
        (row: { id: string; product_variant_id: string }, idx: number) => {
          const line = lines[idx];
          if (!line) return;
          if (line.stock_source === "ready_made" || line.stock_source === "bulk") {
            stockSourcesMap[row.id] = line.stock_source;
            stockSourcesMap[`#${idx}:${row.product_variant_id}`] = line.stock_source;
          }
          const { activePackagingTotal } = recalculateLinePriceForPackaging({
            baseUnitPrice: line.base_unit_price,
            quantity: line.quantity,
            packagingMode: line.packaging_mode,
            linePackagingTotal: line.line_packaging_total,
            customerCategory: activeCategory,
          });
          if (activePackagingTotal > 0) {
            linePackagingMap[row.id] = activePackagingTotal;
            linePackagingMap[`#${idx}:${row.product_variant_id}`] = activePackagingTotal;
          }
        }
      );

      if (
        Object.keys(stockSourcesMap).length > 0 ||
        Object.keys(linePackagingMap).length > 0
      ) {
        await supabase
          .from("invoices")
          .update({
            notes: formatDocumentNotes({
              packagingCharge: 0,
              stockSources: stockSourcesMap,
              linePackagingTotals: linePackagingMap,
              rawNotes: notes,
            }),
          })
          .eq("id", inv.id);
      }

      if (action === "draft") {
        toast.success("Draft invoice saved!");
        router.push(`/invoices/${inv.id}`);
        return;
      }

      const idempKey =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `inv-${inv.id}-${Date.now()}`;

      let paymentPayload:
        | {
          status: "paid";
          method: PaymentMethod;
          collected_by: string;
          amount: number;
          payment_date: string;
          reference: string | null;
          idempotency_key: string;
        }
        | undefined;

      if (paymentStatus === "paid" && invoiceTotals.grandTotal > 0) {
        const parsedAmt =
          paymentAmountOverride !== null && paymentAmountOverride.trim() !== ""
            ? Number(paymentAmountOverride)
            : invoiceTotals.grandTotal;
        if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
          toast.error("Enter a valid positive payment amount or switch to Unpaid.");
          setSubmitting(false);
          return;
        }
        if (parsedAmt > invoiceTotals.grandTotal + 0.001) {
          toast.error(
            `Received amount cannot exceed Grand Total (${formatINR(invoiceTotals.grandTotal)}).`
          );
          setSubmitting(false);
          return;
        }
        paymentPayload = {
          status: "paid",
          method: paymentMethod,
          collected_by: paymentCollectedBy,
          amount: Math.round(parsedAmt * 100) / 100,
          payment_date: invoiceDate,
          reference: paymentReference.trim() || null,
          idempotency_key: `${idempKey}-pay`,
        };
      }

      const finRes = await fetch(`/api/invoices/${inv.id}/finalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotency_key: idempKey,
          ...(paymentPayload ? { payment: paymentPayload } : {}),
        }),
      });
      const rpcRes = await finRes.json().catch(() => null);

      if (!finRes.ok || !rpcRes?.success) {
        const errPrefix =
          rpcRes?.payment_recorded === false
            ? "Invoice finalized, but payment was not saved"
            : "Saved as Draft — Finalization failed";
        toast.error(`${errPrefix}: ${rpcRes?.error || `HTTP ${finRes.status}`}`);
        router.push(`/invoices/${inv.id}`);
        return;
      }

      const invNum = rpcRes?.invoice_number || "Finalized";
      if (rpcRes?.payment_recorded) {
        toast.success(
          `Invoice ${invNum} finalized (${formatINR(Number(rpcRes.paid_amount) || 0)} Paid) & stock deducted!`
        );
      } else {
        toast.success(`Invoice ${invNum} finalized and inventory deducted!`);
      }
      router.push(`/invoices/${inv.id}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to create invoice");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen pb-12">
      <TopHeader
        title={mode === "gst" ? "Generate GST Tax Invoice" : "Generate Non-GST Bill of Supply"}
        subtitle="Transactional document generator with automated FEFO batch allocation"
      />

      <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-5xl mx-auto">
        <div>
          <Link
            href="/invoices"
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Cancel and back to invoices</span>
          </Link>
        </div>

        {loading ? (
          <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-10 text-center border border-white/65 text-xs text-neutral-500">
            Loading invoice settings, customers, and inventory...
          </div>
        ) : (
          <>
            {/* GST Mode Selector & Customer Details */}
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 border border-white/65 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/40">
                <div>
                  <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                    Billing Mode
                  </span>
                  <h2 className="text-base font-normal text-neutral-900 mt-0.5">
                    Choose Document Type
                  </h2>
                </div>

                <div className="flex items-center gap-1.5 p-1 bg-white/65 backdrop-blur-md rounded-full border border-white/70">
                  <button
                    type="button"
                    onClick={() => setMode("gst")}
                    className={`px-4 py-2 text-xs rounded-full transition-all cursor-pointer ${mode === "gst"
                      ? "bg-black text-white font-normal"
                      : "text-neutral-700 hover:text-black font-light"
                      }`}
                  >
                    GST Tax Invoice
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("non_gst")}
                    className={`px-4 py-2 text-xs rounded-full transition-all cursor-pointer ${mode === "non_gst"
                      ? "bg-black text-white font-normal"
                      : "text-neutral-700 hover:text-black font-light"
                      }`}
                  >
                    Non-GST Bill / Receipt
                  </button>
                </div>
              </div>

              {mode === "gst" ? (
                gstEligible ? (
                  <div className="p-3.5 rounded-2xl bg-white/60 border border-white/80 text-xs text-neutral-800 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-medium text-neutral-900">GST Tax Invoice Mode Active:</span>{" "}
                      HSN codes, taxable values, and {isInterState ? "IGST" : "CGST + SGST"} split will be recorded.
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        GSTIN &amp; GST confirmation are not completed in Settings yet. Finalizing a GST invoice requires valid GST setup.
                      </span>
                    </div>
                    <Link
                      href="/settings"
                      className="px-3.5 py-1.5 rounded-full bg-black text-white text-[11px] font-medium shrink-0"
                    >
                      Configure in Settings
                    </Link>
                  </div>
                )
              ) : (
                <div className="p-3.5 rounded-2xl bg-white/60 border border-white/80 text-xs text-neutral-800 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-medium text-neutral-900">Non-GST Bill of Supply Mode:</span>{" "}
                    Tax claims, GSTIN, and &quot;Tax Invoice&quot; wording will not appear on this bill.
                  </div>
                </div>
              )}

              {customerList.length === 0 ? (
                <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                  <span>No active customers found. Add a customer to create an invoice.</span>
                  <Link
                    href="/customers/new"
                    className="px-4 py-2 rounded-full bg-black text-white text-xs font-medium"
                  >
                    + Add Customer
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div className="min-w-0">
                    <label className="block text-xs font-light text-neutral-600 mb-1.5">
                      Customer Account *
                    </label>
                    <StyledSelect
                      aria-label="Customer Account"
                      value={customer}
                      onChange={(e) => handleCustomerChange(e.target.value)}
                      className="h-10 py-0 text-xs bg-white/80 border-white/80"
                    >
                      {customerList.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.raw_shop_name && c.raw_shop_name !== c.name
                            ? `${c.raw_shop_name} (${c.name})`
                            : c.name}{" "}
                          {c.city ? `• ${c.city}` : ""}
                        </option>
                      ))}
                    </StyledSelect>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-black text-[#D7FF00]">
                        {CUSTOMER_CATEGORY_META[activeCategory].label}
                      </span>
                      <span className="text-[11px] font-light text-neutral-500">
                        Category rates auto-applied
                      </span>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-light text-neutral-600 mb-1.5">
                      Invoice Date *
                    </label>
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full h-10 px-4 text-xs bg-white/80 rounded-full border border-white/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                    />
                  </div>

                  <div className="min-w-0">
                    <label className="block text-xs font-light text-neutral-600 mb-1.5">
                      Payment Due Date
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full h-10 px-4 text-xs bg-white/80 rounded-full border border-white/80 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                    />
                  </div>
                </div>
              )}

              {mode === "gst" && (
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-neutral-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isInterState}
                      onChange={(e) => setIsInterState(e.target.checked)}
                      className="rounded accent-black"
                    />
                    <span>Inter-State Supply (Apply IGST instead of CGST + SGST)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={roundOffEnabled}
                      onChange={(e) => setRoundOffEnabled(e.target.checked)}
                      className="rounded accent-black"
                    />
                    <span>Auto Round-off Total</span>
                  </label>
                </div>
              )}

              {/* Single Pending Order Pre-loader Banner */}
              {pendingOrders.length > 0 && (
                <div className="p-4 rounded-2xl bg-[#D7FF00]/25 border border-[#D7FF00]/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-xs font-medium text-neutral-950 block">
                      Customer has recent Order ({pendingOrders[0].order_number}) with{" "}
                      {pendingOrders[0].order_items?.length || 0} item(s)
                    </span>
                    <span className="text-[11px] text-neutral-700 font-light">
                      Load booked order items into this bill or enter line items manually below.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLoadOrder(pendingOrders[0])}
                    className="px-4 py-2 rounded-full bg-black text-white text-xs font-normal hover:scale-105 active:scale-95 transition-all shrink-0 cursor-pointer"
                  >
                    Load Order Items
                  </button>
                </div>
              )}
            </div>

            {/* Invoice Line Items */}
            <div className="bg-white/55 backdrop-blur-xl rounded-[28px] p-6 sm:p-8 border border-white/65 space-y-4">
              <div className="flex items-center justify-between border-b border-white/40 pb-3 gap-2">
                <div>
                  <h2 className="text-base font-normal text-neutral-900">Line Items &amp; Calculations</h2>
                  <p className="text-xs font-light text-neutral-500">
                    Live batch stock check per pack size
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addLine}
                  disabled={eligibleVariants.length === 0}
                  className="flex items-center gap-1.5 px-4 h-10 rounded-full bg-white/75 text-neutral-800 text-xs font-medium border border-white/80 hover:bg-black hover:text-white transition-all cursor-pointer disabled:opacity-40 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Item</span>
                </button>
              </div>

              {eligibleVariants.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white/50 border border-white/70 text-center space-y-3">
                  <p className="text-xs text-neutral-600">
                    No active products in catalog for {CUSTOMER_CATEGORY_META[activeCategory].label} customers yet.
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
                    const res = invoiceTotals.items[idx];
                    const lineVariant = variants.find((v) => v.variant_id === line.variant_id) || line;
                    return (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl bg-white/65 border border-white/80 space-y-3"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                          <div className="sm:col-span-5 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Select Product &amp; Variant *
                            </label>
                            <StyledSelect
                              aria-label="Select Product & Variant"
                              value={line.variant_id}
                              onChange={(e) => handleProductChange(idx, e.target.value)}
                              className="h-10 py-0 text-xs bg-white/95 border-neutral-200"
                            >
                              {eligibleVariants.map((v) => {
                                const price = getCategoryVariantSellingPrice(v, activeCategory);
                                return (
                                  <option key={v.variant_id} value={v.variant_id}>
                                    {v.prod_name} — {formatVariantPackDisplay(v)} ({formatINR(price)})
                                  </option>
                                );
                              })}
                            </StyledSelect>
                          </div>

                          <div className="sm:col-span-2 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Qty (Packs)
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={line.quantity}
                              onChange={(e) =>
                                handleLineQtyChange(idx, Number(e.target.value))
                              }
                              className="w-full h-10 px-3 text-xs bg-white/95 rounded-full border border-neutral-200 text-neutral-900"
                            />
                          </div>

                          <div className="sm:col-span-2 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Price / Pack (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.unit_price}
                              onChange={(e) =>
                                handleLineUnitPriceChange(idx, Number(e.target.value))
                              }
                              className="w-full h-10 px-3 text-xs bg-white/95 rounded-full border border-neutral-200 text-neutral-900"
                            />
                          </div>

                          <div className="sm:col-span-1 min-w-0">
                            <label className="block text-[11px] font-normal text-neutral-700 mb-1">
                              Disc %
                            </label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="any"
                              value={line.discount_percent}
                              onChange={(e) => {
                                const copy = [...lines];
                                copy[idx].discount_percent = Number(e.target.value);
                                setLines(copy);
                              }}
                              className="w-full h-10 px-2 text-xs bg-white/95 rounded-full border border-neutral-200 text-neutral-900 text-center"
                            />
                          </div>

                          <div className="sm:col-span-2 flex items-center justify-end gap-2 min-w-0">
                            <div className="text-right min-w-0">
                              <span className="block text-[10px] text-neutral-600">Total</span>
                              <span className="text-xs font-semibold text-neutral-900 truncate block">
                                {formatINR(res?.lineTotal || 0)}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeLine(idx)}
                              aria-label="Remove line"
                              className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-rose-500 hover:text-rose-700 rounded-full hover:bg-rose-50 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-neutral-200/60">
                          <LineStockSourceSelector
                            lineKey={`invoice-line-${idx}`}
                            variant={lineVariant}
                            allVariants={variants}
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
                            extraMeta={
                              mode === "gst" && res ? (
                                <span className="text-[11px] text-neutral-600 font-light flex flex-wrap items-center gap-3">
                                  <span>
                                    HSN:{" "}
                                    <strong className="font-mono text-neutral-800 font-normal">
                                      {line.hsn || "—"}
                                    </strong>
                                  </span>
                                  <span>
                                    Taxable:{" "}
                                    <strong className="font-normal text-neutral-800">
                                      {formatINR(res.lineSubtotal)}
                                    </strong>
                                  </span>
                                  {!isInterState ? (
                                    <>
                                      <span>
                                        CGST ({res.cgstRate}%):{" "}
                                        <strong className="font-normal text-neutral-800">
                                          {formatINR(res.cgstAmount)}
                                        </strong>
                                      </span>
                                      <span>
                                        SGST ({res.sgstRate}%):{" "}
                                        <strong className="font-normal text-neutral-800">
                                          {formatINR(res.sgstAmount)}
                                        </strong>
                                      </span>
                                    </>
                                  ) : (
                                    <span>
                                      IGST ({res.igstRate}%):{" "}
                                      <strong className="font-normal text-neutral-800">
                                        {formatINR(res.igstAmount)}
                                      </strong>
                                    </span>
                                  )}
                                </span>
                              ) : undefined
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Totals Summary */}
              <div className="pt-6 border-t border-neutral-100 flex flex-col sm:flex-row justify-between items-start gap-6">
                <div className="w-full sm:max-w-md space-y-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-normal text-neutral-700">
                      Invoice Terms &amp; Notes
                    </label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Payment terms or delivery notes (optional)"
                      rows={2}
                      className="w-full p-3.5 text-xs bg-white/75 rounded-2xl border border-neutral-200/80 text-neutral-900"
                    />
                  </div>

                  {/* Payment Status on Finalization */}
                  <div className="rounded-2xl bg-neutral-50/90 border border-neutral-200/80 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-neutral-800">
                        Payment Status
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        Applied when finalized
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentStatus("unpaid")}
                        className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${paymentStatus === "unpaid"
                          ? "bg-[#0A0A0A] text-white border-[#0A0A0A] shadow-xs"
                          : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100"
                          }`}
                      >
                        Unpaid (On Credit)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentStatus("paid");
                          setPaymentAmountOverride(null);
                        }}
                        className={`h-9 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${paymentStatus === "paid"
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                          : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100"
                          }`}
                      >
                        Paid (Settled Now)
                      </button>
                    </div>

                    {paymentStatus === "paid" && (
                      <div className="space-y-3 pt-1">
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-medium text-neutral-600">
                            Payment Method
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {PAYMENT_METHOD_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setPaymentMethod(opt.value)}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all cursor-pointer ${paymentMethod === opt.value
                                  ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                                  : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100"
                                  }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="new-bill-collected-by"
                            className="block text-[11px] font-medium text-neutral-600"
                          >
                            Payment Collected By <span aria-hidden="true">*</span>
                          </label>
                          <StyledSelect
                            id="new-bill-collected-by"
                            value={paymentCollectedBy}
                            onChange={(e) => setPaymentCollectedBy(e.target.value)}
                            required
                            className="h-9 py-0 pl-3 text-xs bg-white rounded-xl border-neutral-200 text-neutral-900 font-medium focus:ring-[#D7FF00]"
                          >
                            <option value="" disabled>
                              Select who collected payment...
                            </option>
                            {PAYMENT_COLLECTORS.map((person) => (
                              <option key={person} value={person}>
                                {person}
                              </option>
                            ))}
                          </StyledSelect>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <label
                                htmlFor="new-bill-paid-amount"
                                className="text-[11px] font-medium text-neutral-600"
                              >
                                Amount Received (₹)
                              </label>
                              {paymentAmountOverride !== null && (
                                <button
                                  type="button"
                                  onClick={() => setPaymentAmountOverride(null)}
                                  className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Reset Full
                                </button>
                              )}
                            </div>
                            <input
                              id="new-bill-paid-amount"
                              type="number"
                              step="0.01"
                              min="0.01"
                              max={Math.max(0.01, invoiceTotals.grandTotal)}
                              value={
                                paymentAmountOverride !== null
                                  ? paymentAmountOverride
                                  : invoiceTotals.grandTotal.toFixed(2)
                              }
                              onChange={(e) => setPaymentAmountOverride(e.target.value)}
                              className="w-full h-9 px-3 text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                            />
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor="new-bill-payment-ref"
                              className="text-[11px] font-medium text-neutral-600"
                            >
                              Payment Ref (optional)
                            </label>
                            <input
                              id="new-bill-payment-ref"
                              type="text"
                              value={paymentReference}
                              onChange={(e) => setPaymentReference(e.target.value)}
                              placeholder="UPI / Cheque / Cash note"
                              className="w-full h-9 px-3 text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="w-full sm:w-72 bg-white/70 p-4 rounded-2xl border border-white/80 space-y-2.5 text-xs">
                  <div className="flex justify-between text-neutral-600">
                    <span>Taxable Subtotal:</span>
                    <span className="font-semibold text-neutral-900">
                      {formatINR(invoiceTotals.subtotal)}
                    </span>
                  </div>

                  {invoiceTotals.discountTotal > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Total Discount:</span>
                      <span className="font-semibold">
                        -{formatINR(invoiceTotals.discountTotal)}
                      </span>
                    </div>
                  )}

                  {mode === "gst" && (
                    !isInterState ? (
                      <>
                        <div className="flex justify-between text-gray-600">
                          <span>CGST:</span>
                          <span className="font-semibold text-gray-900">
                            {formatINR(invoiceTotals.cgstTotal)}
                          </span>
                        </div>
                        <div className="flex justify-between text-gray-600">
                          <span>SGST:</span>
                          <span className="font-semibold text-gray-900">
                            {formatINR(invoiceTotals.sgstTotal)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-gray-600">
                        <span>IGST:</span>
                        <span className="font-semibold text-gray-900">
                          {formatINR(invoiceTotals.igstTotal)}
                        </span>
                      </div>
                    )
                  )}

                  {roundOffEnabled && (
                    <div className="flex justify-between text-gray-500 text-[11px]">
                      <span>Round off:</span>
                      <span>
                        {invoiceTotals.roundOff >= 0
                          ? `+${invoiceTotals.roundOff.toFixed(2)}`
                          : invoiceTotals.roundOff.toFixed(2)}
                      </span>
                    </div>
                  )}

                  <div className="pt-2.5 border-t border-neutral-200/60 flex justify-between items-baseline">
                    <span className="font-normal text-xs sm:text-sm text-neutral-600">
                      Grand Total:
                    </span>
                    <span className="text-xl sm:text-2xl font-semibold text-neutral-900 tracking-tight">
                      {formatINR(invoiceTotals.grandTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-4 border-t border-neutral-100 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={submitting || !customer || lines.length === 0}
                  onClick={() => void submitInvoice("draft")}
                  className="px-6 h-11 rounded-full bg-white/80 text-neutral-800 border border-black/10 text-xs font-medium flex items-center gap-2 hover:bg-white transition-all cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save as Draft</span>
                </button>

                <button
                  type="button"
                  onClick={() => void submitInvoice("finalize")}
                  disabled={submitting || !customer || lines.length === 0}
                  className="px-8 h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal flex items-center justify-center gap-2 hover:bg-neutral-800 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-4 h-4 text-[#D7FF00]" />
                  <span>
                    {submitting
                      ? paymentStatus === "paid"
                        ? "Finalizing & Recording Payment..."
                        : "Finalizing & Deducting Stock..."
                      : paymentStatus === "paid"
                        ? "Finalize & Mark Paid"
                        : "Finalize & Issue Stock"}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function NewInvoicePage() {
  return (
    <Suspense
      fallback={<div className="p-10 text-center text-xs text-neutral-500">Loading invoice form...</div>}
    >
      <NewInvoiceForm />
    </Suspense>
  );
}
