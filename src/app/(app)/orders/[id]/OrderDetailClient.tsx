"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Loader2,
  AlertCircle,
  FilePlus,
  Trash2,
  Ban,
  Package,
  Pencil,
  Wallet,
  CheckCircle2,
  Edit2,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { formatINR } from "@/lib/formatting/currency";
import { formatDate } from "@/lib/formatting/dates";
import { createClient } from "@/lib/supabase/client";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MarkPaidModal, type MarkPaidTargetInvoice } from "@/components/invoices/MarkPaidModal";
import {
  PaymentCollectorModal,
  type EditablePaymentTarget,
} from "@/components/payments/PaymentCollectorModal";
import { computePaymentDistributionSummary } from "@/lib/payments/payment-collector";
import type { NormalizedPaymentRow } from "@/app/api/payments/route";
import {
  CUSTOMER_CATEGORY_META,
  getCustomerSecondaryLine,
  parseCustomerTypeAndNotes,
} from "@/lib/customers/customer-category";
import {
  computeOrderTotalWithPackaging,
  parseOrderDocumentMetadata,
  resolveLinePackagingTotal,
  resolveLineStockSource,
} from "@/lib/orders/order-packaging";

const ORDER_STATUSES = [
  { value: "draft", label: "Draft" },
  { value: "confirmed", label: "Confirmed" },
  { value: "processing", label: "Processing" },
  { value: "dispatched", label: "Out for delivery" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

export default function OrderDetailClient({ id }: { id: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [order, setOrder] = useState<any>(null);
  const [orderPayments, setOrderPayments] = useState<NormalizedPaymentRow[]>([]);
  const [linkedOutstanding, setLinkedOutstanding] = useState<number>(0);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [confirmKind, setConfirmKind] = useState<"delete" | "cancel" | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [markPaidInvoice, setMarkPaidInvoice] = useState<MarkPaidTargetInvoice | null>(null);
  const [editingPayment, setEditingPayment] = useState<EditablePaymentTarget | null>(null);

  const loadOrder = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("orders")
        .select(
          "*, customers(id, name, shop_name, type, notes, phone, city, delivery_address), order_items(*, product_variants(name, pack_size, sku, products(name)))"
        )
        .eq("id", id)
        .maybeSingle();

      if (!error && data) {
        const [{ data: linkedInv }, payRes] = await Promise.all([
          supabase
            .from("invoices")
            .select("id, invoice_number, status, grand_total")
            .eq("order_id", data.id)
            .neq("status", "cancelled")
            .maybeSingle(),
          fetch(`/api/payments?orderId=${encodeURIComponent(data.id)}`, {
            cache: "no-store",
          }).catch(() => null),
        ]);

        let outBalance = Number(linkedInv?.grand_total) || 0;
        if (linkedInv?.id && linkedInv.status === "finalized") {
          const { data: outRow } = await supabase
            .from("v_invoice_outstanding")
            .select("outstanding")
            .eq("invoice_id", linkedInv.id)
            .maybeSingle();
          if (outRow) {
            outBalance = Number(outRow.outstanding) || 0;
          }
        }
        setLinkedOutstanding(outBalance);

        if (payRes && payRes.ok) {
          const payJson = await payRes.json().catch(() => null);
          setOrderPayments(Array.isArray(payJson?.payments) ? payJson.payments : []);
        } else {
          setOrderPayments([]);
        }

        setOrder({ ...data, linkedInvoice: linkedInv || null });
      } else {
        setOrder(null);
        setOrderPayments([]);
      }
    } catch (err) {
      console.warn("Could not load order details:", err);
      setOrder(null);
      setOrderPayments([]);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const handleStatusChange = async (newStatus: string) => {
    if (!order || newStatus === order.status) return;
    setUpdatingStatus(true);
    try {
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        toast.error(payload?.error || "Could not update order status");
        return;
      }
      const updatedOrder: any = { ...order, status: newStatus };
      if (payload.linked_invoice) {
        updatedOrder.linkedInvoice = payload.linked_invoice;
      }
      if (newStatus === "delivered" && payload.stock_deducted) {
        updatedOrder.delivery_stock_deducted = true;
        toast.success("Order delivered — stock deducted & draft invoice created!");
      } else if (newStatus === "cancelled") {
        updatedOrder.delivery_stock_deducted = false;
        toast.success(
          payload.stock_reverted
            ? "Order cancelled — stock restored."
            : "Order cancelled."
        );
      } else {
        toast.success(`Order status updated to ${newStatus}`);
      }
      setOrder(updatedOrder);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update status");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleConfirm = async () => {
    if (!order || !confirmKind) return;
    setConfirmLoading(true);
    setConfirmError(null);
    try {
      if (confirmKind === "delete") {
        const res = await fetch(
          `/api/orders/${order.id}?delete_linked_invoices=true`,
          { method: "DELETE" }
        );
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.success) {
          setConfirmError(payload?.error || "Failed to delete order.");
          return;
        }
        toast.success(
          payload.deletedInvoices > 0
            ? `Order ${order.order_number}, linked bill(s), and stock updated.`
            : `Order ${order.order_number} permanently deleted.`
        );
        router.push("/orders");
      } else {
        const res = await fetch(`/api/orders/${order.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "cancelled" }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.success) {
          setConfirmError(payload?.error || "Could not cancel order.");
          return;
        }
        toast.success(
          payload.stock_reverted
            ? `Order ${order.order_number} cancelled — stock restored.`
            : `Order ${order.order_number} cancelled.`
        );
        setConfirmKind(null);
        await loadOrder();
      }
    } catch (err: any) {
      setConfirmError(err?.message || "Operation failed");
    } finally {
      setConfirmLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen p-12 flex flex-col items-center justify-center gap-3 text-xs text-neutral-500">
        <Loader2 className="w-6 h-6 animate-spin text-black" />
        <span>Loading order details...</span>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen p-12 text-center space-y-4">
        <AlertCircle className="w-10 h-10 mx-auto text-neutral-400" />
        <p className="text-sm font-medium text-neutral-800">Order not found</p>
        <Link
          href="/orders"
          className="inline-flex items-center px-5 py-2.5 rounded-full bg-black text-white text-xs"
        >
          Back to Orders
        </Link>
      </div>
    );
  }

  const items = order.order_items || [];
  const {
    productsSubtotal,
    packagingCharge,
    totalAmount,
    cleanNotes,
  } = computeOrderTotalWithPackaging(items, order.notes);
  const { stockSources, linePackagingTotals } = parseOrderDocumentMetadata(order.notes);
  const cust = order.customers || {};

  return (
    <div className="min-h-screen pb-12">
      <TopHeader
        title={`Order ${order.order_number}`}
        subtitle={`${cust.shop_name || cust.name || "Customer"} • ${formatDate(order.created_at)}`}
      />

      <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/orders"
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-black transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Orders</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/orders/${order.id}/edit`}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-white/85 text-neutral-900 border border-black/15 text-xs font-medium hover:bg-black hover:text-white transition-all"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Order</span>
            </Link>

            {order.linkedInvoice ? (
              <Link
                href={`/invoices/${order.linkedInvoice.id}`}
                className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-[#D7FF00] text-black text-xs font-medium hover:brightness-95 transition-all"
              >
                <FilePlus className="w-3.5 h-3.5" />
                <span>View Bill ({order.linkedInvoice.invoice_number || "Draft"})</span>
              </Link>
            ) : (
              order.status !== "cancelled" && (
                <Link
                  href={`/invoices/new?order_id=${order.id}`}
                  className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all"
                >
                  <FilePlus className="w-3.5 h-3.5 text-[#D7FF00]" />
                  <span>Convert to Invoice</span>
                </Link>
              )
            )}

            {order.status !== "draft" &&
              order.status !== "cancelled" &&
              !order.linkedInvoice && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmError(null);
                    setConfirmKind("cancel");
                  }}
                  className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium hover:bg-amber-100 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Cancel Order</span>
                </button>
              )}

            <button
              type="button"
              onClick={() => {
                setConfirmError(null);
                setConfirmKind("delete");
              }}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-medium hover:bg-rose-100 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Order</span>
            </button>
          </div>
        </div>

        {/* Summary Card */}
        <div className="bg-white/60 backdrop-blur-xl rounded-[28px] p-6 border border-white/75 grid grid-cols-1 sm:grid-cols-3 gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-light text-neutral-500">Customer</span>
              {(() => {
                const { category } = parseCustomerTypeAndNotes(cust.type, cust.notes);
                return (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-black text-[#D7FF00]">
                    {CUSTOMER_CATEGORY_META[category].label}
                  </span>
                );
              })()}
            </div>
            {cust.id ? (
              <Link
                href={`/customers/${cust.id}`}
                className="text-sm font-semibold text-neutral-900 hover:underline block truncate mt-0.5"
              >
                {cust.shop_name || cust.name}
              </Link>
            ) : (
              <span className="text-sm font-semibold text-neutral-900 block truncate mt-0.5">
                {cust.shop_name || cust.name || "Customer"}
              </span>
            )}
            <p className="text-xs font-light text-neutral-600 mt-0.5 truncate">
              {(() => {
                const { category } = parseCustomerTypeAndNotes(cust.type, cust.notes);
                const sub = getCustomerSecondaryLine({
                  type: category,
                  name: cust.name || "",
                  raw_shop_name: cust.shop_name || "",
                });
                return [sub, cust.city || cust.delivery_address].filter(Boolean).join(" • ") || "—";
              })()}
            </p>
            {cust.phone && <p className="text-xs text-neutral-500 mt-0.5">{cust.phone}</p>}
          </div>

          <div className="min-w-0">
            <label className="text-[11px] font-light text-neutral-500 block mb-1">
              Fulfillment Status
            </label>
            <StyledSelect
              aria-label="Update order status"
              value={order.status}
              disabled={updatingStatus}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="h-10 py-0 text-xs bg-white border-neutral-200"
            >
              {ORDER_STATUSES.map((st) => (
                <option key={st.value} value={st.value}>
                  {st.label}
                </option>
              ))}
            </StyledSelect>
          </div>

          <div className="sm:text-right min-w-0">
            <span className="text-[11px] font-light text-neutral-500 block">Order Total</span>
            <div className="text-2xl font-semibold text-neutral-900 tracking-tight mt-0.5">
              {formatINR(totalAmount)}
            </div>
            <p className="text-xs font-light text-neutral-500 mt-0.5">
              {items.length} line item(s)
              {packagingCharge > 0
                ? ` • Products ${formatINR(productsSubtotal)} + Pkg ${formatINR(packagingCharge)}`
                : ""}
            </p>
          </div>
        </div>

        {/* Order Notes */}
        {cleanNotes && (
          <div className="bg-white/55 backdrop-blur-xl rounded-[24px] p-5 border border-white/70">
            <span className="text-[11px] font-light text-neutral-500 block">Delivery Instructions / Notes</span>
            <p className="text-xs text-neutral-800 mt-1">{cleanNotes}</p>
          </div>
        )}

        {/* Payment Collections for This Order */}
        {(() => {
          const paySummary = computePaymentDistributionSummary(orderPayments, "all");
          const canCollectDirect =
            order.linkedInvoice?.status === "finalized" && linkedOutstanding > 0;

          return (
            <div className="bg-white/60 backdrop-blur-xl rounded-[28px] p-5 sm:p-6 border border-white/75 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/50">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Wallet className="w-4 h-4 text-neutral-700 shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-medium text-neutral-900">
                      Payment Collections for This Order
                    </h2>
                    <p className="text-[11px] font-light text-neutral-500">
                      Track how much was collected by Aryan, Yug, Business Bank, or Other on {order.order_number}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canCollectDirect && (
                    <button
                      type="button"
                      onClick={() =>
                        setMarkPaidInvoice({
                          id: order.linkedInvoice.id,
                          invoice_number: order.linkedInvoice.invoice_number || "Bill",
                          customer_name: cust.shop_name || cust.name || "Customer",
                          grand_total: Number(order.linkedInvoice.grand_total) || totalAmount,
                          outstanding: linkedOutstanding,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#D7FF00]" aria-hidden="true" />
                      <span>Record Payment ({formatINR(linkedOutstanding)} due)</span>
                    </button>
                  )}
                  <Link
                    href="/distribution"
                    className="inline-flex items-center gap-1 px-3.5 h-9 rounded-full bg-white/80 text-neutral-800 border border-black/10 text-xs font-medium hover:bg-white transition-all"
                  >
                    <span>All Distribution</span>
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="rounded-2xl bg-white/75 border border-white/90 p-3">
                  <span className="text-[11px] font-light text-neutral-500 block">
                    Total Collected
                  </span>
                  <span className="text-base font-semibold text-neutral-900 mt-0.5 block">
                    {formatINR(paySummary.scopedTotal)}
                  </span>
                </div>
                <div className="rounded-2xl bg-neutral-900 text-white p-3">
                  <span className="text-[11px] font-light text-neutral-300 block">
                    Aryan Collected
                  </span>
                  <span className="text-base font-semibold text-[#E0FE52] mt-0.5 block">
                    {formatINR(paySummary.collectorTotals.Aryan)}
                  </span>
                </div>
                <div className="rounded-2xl bg-sky-50/90 border border-sky-200/70 p-3">
                  <span className="text-[11px] font-light text-sky-700 block">
                    Yug Collected
                  </span>
                  <span className="text-base font-semibold text-sky-900 mt-0.5 block">
                    {formatINR(paySummary.collectorTotals.Yug)}
                  </span>
                </div>
                <div className="rounded-2xl bg-emerald-50/90 border border-emerald-200/70 p-3">
                  <span className="text-[11px] font-light text-emerald-700 block">
                    Business Bank
                  </span>
                  <span className="text-base font-semibold text-emerald-900 mt-0.5 block">
                    {formatINR(paySummary.collectorTotals["Business Bank"])}
                  </span>
                </div>
                <div className="rounded-2xl bg-white/75 border border-white/90 p-3">
                  <span className="text-[11px] font-light text-neutral-500 block">
                    Other / Unassigned
                  </span>
                  <span className="text-base font-semibold text-neutral-900 mt-0.5 block">
                    {formatINR(
                      paySummary.collectorTotals.Other + paySummary.collectorTotals.Unassigned
                    )}
                  </span>
                </div>
              </div>

              {orderPayments.length === 0 ? (
                <p className="text-xs text-neutral-500 font-light">
                  {order.linkedInvoice
                    ? order.linkedInvoice.status === "finalized"
                      ? "No payments collected on this order yet."
                      : "Finalize the draft bill to record payment collections."
                    : "Convert this order to a finalized bill to start recording payment collections."}
                </p>
              ) : (
                <div className="space-y-2">
                  {orderPayments.map((pay) => (
                    <div
                      key={pay.id}
                      className="rounded-2xl bg-white/75 border border-white/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-neutral-900">
                            {formatINR(pay.amount)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                              pay.collected_by === "Aryan"
                                ? "bg-neutral-900 text-[#E0FE52] border-neutral-900"
                                : pay.collected_by === "Yug"
                                ? "bg-sky-50 text-sky-800 border-sky-200"
                                : pay.collected_by === "Business Bank"
                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                : pay.collected_by === "Other"
                                ? "bg-neutral-100 text-neutral-800 border-black/10"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                            }`}
                          >
                            {pay.collected_by === "Unassigned"
                              ? "Unassigned (Old)"
                              : `Collected by ${pay.collected_by}`}
                          </span>
                          <span className="text-neutral-500 capitalize">
                            {pay.method.replace("_", " ")} • {formatDate(pay.payment_date)}
                          </span>
                        </div>
                        {(pay.allocated_to || pay.reference !== "—") && (
                          <p className="text-[11px] font-light text-neutral-500 truncate">
                            {pay.allocated_to}
                            {pay.reference && pay.reference !== "—" ? ` • Ref: ${pay.reference}` : ""}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setEditingPayment(pay)}
                        className="inline-flex items-center gap-1 px-3 h-8 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 hover:bg-black hover:text-white transition-all cursor-pointer shrink-0"
                      >
                        <Edit2 className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {pay.collected_by === "Unassigned"
                            ? "Assign Collector"
                            : "Edit / Split"}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Line Items Table */}
        <div className="bg-white/60 backdrop-blur-xl rounded-[28px] border border-white/75 table-wrapper">
          <div className="p-5 border-b border-white/60 flex items-center gap-2">
            <Package className="w-4 h-4 text-neutral-600" />
            <h2 className="text-sm font-medium text-neutral-900">Booked Line Items</h2>
          </div>

          {items.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-500">
              No line items recorded on this order.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                <tr>
                  <th className="py-3.5 px-6">Product & Pack Size</th>
                  <th className="py-3.5 px-4 text-right">Quantity</th>
                  <th className="py-3.5 px-4 text-right">Unit Price</th>
                  <th className="py-3.5 px-6 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/50">
                {items.map((it: any, idx: number) => {
                  const prodName = it.product_variants?.products?.name || "Product";
                  const pack = it.product_variants?.pack_size || it.product_variants?.name || "Standard";
                  const qty = Number(it.quantity) || 0;
                  const price = Number(it.unit_price) || 0;
                  const src = resolveLineStockSource(
                    stockSources,
                    it.id,
                    idx,
                    it.product_variant_id
                  );
                  const linePkg = resolveLinePackagingTotal(
                    linePackagingTotals,
                    it.id,
                    idx,
                    it.product_variant_id
                  );
                  return (
                    <tr key={it.id}>
                      <td className="py-3.5 px-6">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-neutral-900">{prodName}</span>
                          {src === "ready_made" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                              Ready-Made Stock
                            </span>
                          )}
                          {src === "bulk" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200/70">
                              From Bulk Tank
                            </span>
                          )}
                          {linePkg > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-neutral-100 text-neutral-700 border border-black/10">
                              Incl. {formatINR(linePkg)} pkg
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-light text-neutral-500">
                          {pack} {it.product_variants?.sku ? `• ${it.product_variants.sku}` : ""}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums">{qty}</td>
                      <td className="py-3.5 px-4 text-right tabular-nums">{formatINR(price)}</td>
                      <td className="py-3.5 px-6 text-right font-semibold tabular-nums">
                        {formatINR(qty * price)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {packagingCharge > 0 && (
                <tfoot className="bg-white/40 border-t border-white/70 text-xs">
                  <tr>
                    <td colSpan={3} className="py-2.5 px-6 text-right text-neutral-500 font-normal">
                      Products Subtotal
                    </td>
                    <td className="py-2.5 px-6 text-right font-medium text-neutral-800 tabular-nums">
                      {formatINR(productsSubtotal)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={3} className="py-2 px-6 text-right text-neutral-500 font-normal">
                      General Packaging Charges
                    </td>
                    <td className="py-2 px-6 text-right font-medium text-neutral-900 tabular-nums">
                      +{formatINR(packagingCharge)}
                    </td>
                  </tr>
                  <tr className="border-t border-black/10">
                    <td colSpan={3} className="py-3 px-6 text-right font-semibold text-neutral-900">
                      Order Total
                    </td>
                    <td className="py-3 px-6 text-right font-semibold text-neutral-900 tabular-nums">
                      {formatINR(totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmKind)}
        title={
          confirmKind === "delete"
            ? `Delete order ${order.order_number}?`
            : `Cancel order ${order.order_number}?`
        }
        description={
          confirmKind === "delete"
            ? order.linkedInvoice
              ? `This permanently deletes order ${order.order_number} and its linked bill (${order.linkedInvoice.invoice_number || "Draft"}) from the database and software, and recovers any deducted inventory stock.`
              : `This permanently deletes order ${order.order_number} from your workspace and database, and recovers any deducted inventory stock.`
            : "This marks the order as cancelled. It will no longer appear as active."
        }
        confirmLabel={confirmKind === "delete" ? "Delete Order" : "Cancel Order"}
        loading={confirmLoading}
        error={confirmError}
        onConfirm={handleConfirm}
        onClose={() => !confirmLoading && setConfirmKind(null)}
      />

      <MarkPaidModal
        open={Boolean(markPaidInvoice)}
        invoice={markPaidInvoice}
        onClose={() => setMarkPaidInvoice(null)}
        onSuccess={loadOrder}
      />

      <PaymentCollectorModal
        open={Boolean(editingPayment)}
        payment={editingPayment}
        onClose={() => setEditingPayment(null)}
        onSuccess={loadOrder}
      />
    </div>
  );
}

