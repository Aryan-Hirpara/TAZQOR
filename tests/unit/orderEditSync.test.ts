import { describe, expect, it } from "vitest";
import {
  allocateStockForOrderItems,
  buildOrderDeliveryMovementRows,
} from "@/lib/orders/order-server-sync";

function createMockDb(tables: Record<string, unknown[]>) {
  return {
    from(table: string) {
      const rows = [...(tables[table] || [])];
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];

      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          const set = new Set(vals);
          filters.push((r) => set.has(r[col]));
          return builder;
        },
        order() {
          return builder;
        },
        then(resolve: (res: { data: unknown[]; error: null }) => void) {
          const matched = (rows as Array<Record<string, unknown>>).filter((r) =>
            filters.every((fn) => fn(r))
          );
          return Promise.resolve(resolve({ data: matched, error: null }));
        },
      };
      return builder;
    },
  };
}

describe("order edit delivery sync & atomic re-allocation", () => {
  it("maps synthetic allocation indices back to real inserted order_item UUIDs in stock_movements", () => {
    const rows = buildOrderDeliveryMovementRows({
      businessId: "biz-1",
      orderId: "ord-1",
      orderItems: [{ id: "oi-real-0" }, { id: "oi-real-1" }],
      movements: [
        {
          lineIndex: 0,
          actualVariantId: "v-1l",
          batchId: "b-ready",
          quantity: 2,
          isComboComponent: false,
          sourceKind: "direct",
        },
        {
          lineIndex: 1,
          actualVariantId: "v-bulk",
          batchId: "b-bulk",
          quantity: 5,
          isComboComponent: false,
          sourceKind: "bulk_liquid",
        },
      ],
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      reference_id: "ord-1",
      reference_line_id: "oi-real-0",
      reason: "Order delivery stock deduction",
      reference_type: "order_delivery:1",
    });
    expect(rows[1]).toMatchObject({
      reference_id: "ord-1",
      reference_line_id: "oi-real-1",
      reason: "Order delivery — drawn from bulk liquid",
      reference_type: "order_delivery:2",
    });
  });

  it("re-allocates delivered order quantities atomically with prior recoverable movements", async () => {
    // 1 batch has 1 remaining on hand, plus 4 already held by this order's previous delivery movements => 5 recoverable total
    const mockDb = createMockDb({
      product_variants: [
        {
          id: "v-1l",
          product_id: "prod-ll",
          sku: "TQR-LL-1L-PCH",
          pack_size: "1L",
          name: "1L Pouch",
          products: { id: "prod-ll", name: "Laundry Liquid", image_url: null },
        },
      ],
      combo_pack_items: [],
      v_stock_on_hand: [
        {
          business_id: "biz-1",
          batch_id: "b-1",
          product_variant_id: "v-1l",
          quantity_on_hand: 1,
        },
      ],
      batches: [
        {
          id: "b-1",
          business_id: "biz-1",
          product_variant_id: "v-1l",
          cost_per_unit: 50.3,
          expiry_date: null,
          created_at: "2026-12-01T00:00:00Z",
        },
      ],
    });

    // Editing qty from 4 -> 5 succeeds because 1 + 4 = 5
    const okRes = await allocateStockForOrderItems({
      db: mockDb,
      businessId: "biz-1",
      orderId: "ord-1",
      orderItems: [
        {
          id: "tmp-0",
          product_variant_id: "v-1l",
          quantity: 5,
          unit_price: 65,
          discount_percent: 0,
        },
      ],
      stockSources: { "tmp-0": "ready_made" },
      extraRecoverableMovements: [{ batch_id: "b-1", quantity: 4 }],
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.movements).toHaveLength(1);
      expect(okRes.movements[0]).toMatchObject({
        lineIndex: 0,
        batchId: "b-1",
        quantity: 5,
      });
    }

    // Editing qty from 4 -> 7 fails cleanly without partial mutation
    const failRes = await allocateStockForOrderItems({
      db: mockDb,
      businessId: "biz-1",
      orderId: "ord-1",
      orderItems: [
        {
          id: "tmp-0",
          product_variant_id: "v-1l",
          quantity: 7,
          unit_price: 65,
          discount_percent: 0,
        },
      ],
      stockSources: { "tmp-0": "ready_made" },
      extraRecoverableMovements: [{ batch_id: "b-1", quantity: 4 }],
    });
    expect(failRes.ok).toBe(false);
  });
});
