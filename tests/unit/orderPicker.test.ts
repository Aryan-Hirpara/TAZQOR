import { describe, expect, it } from "vitest";
import { filterVariantsForCustomerCategory } from "@/lib/products/variant-category";
import {
  filterCustomersByQuery,
  filterVariantsByQuery,
  formatCustomerOptionLabel,
  formatVariantSearchLabel,
  getVariantStockSummary,
  type SearchableCustomerOption,
  type SearchableVariantOption,
} from "@/lib/orders/order-picker";

const SAMPLE_CUSTOMERS: SearchableCustomerOption[] = [
  {
    id: "cust-new",
    name: "Rameshbhai Patel",
    shop_name: "New Bharat Supermart (Rameshbhai Patel)",
    raw_shop_name: "New Bharat Supermart",
    contact_person: "Rameshbhai Patel",
    phone: "9876500001",
    whatsapp: "9876500001",
    type: "wholesaler",
    city: "Rajkot",
    customer_code: "CUST-042",
  },
  {
    id: "cust-mid",
    name: "Kamleshbhai patoliya",
    shop_name: "Gajanan Provision Store",
    raw_shop_name: "Gajanan Provision Store",
    contact_person: "Kamleshbhai patoliya",
    phone: "9601930204",
    whatsapp: "9601930204",
    type: "retailer",
    city: "Vadal",
    customer_code: "CUST-018",
  },
  {
    id: "cust-old",
    name: "Sureshbhai Mehta",
    shop_name: "Sureshbhai Mehta",
    raw_shop_name: "",
    contact_person: "Sureshbhai Mehta",
    phone: "9825011223",
    whatsapp: "9825011223",
    type: "reseller",
    city: "Junagadh",
    customer_code: "CUST-003",
  },
];

const SAMPLE_VARIANTS: SearchableVariantOption[] = [
  {
    id: "var-ll-1l-pch",
    variant_id: "var-ll-1l-pch",
    product_id: "prod-ll",
    prod_name: "Laundry Liquid (lavender)",
    name: "1L Pouch",
    pack: "1L",
    pack_size: "1L",
    sku: "TQR-LL-1L-PCH",
    cost_price: 42,
    selling_price: 58,
    wholesale_price: 52,
    wholesale_cost: 42,
    retail_price: 58,
    retail_cost: 40,
    reseller_price: 54,
    reseller_cost: 40,
    current_stock: 15,
    is_combo: false,
    packaging_type: "pouch",
    bulk_liquid_liters: 80,
    bulk_liquid_cost: 35,
  },
  {
    id: "var-ll-bulk",
    variant_id: "var-ll-bulk",
    product_id: "prod-ll",
    prod_name: "Laundry Liquid (lavender)",
    name: "Loose Liquid (Bulk Liquid)",
    pack: "1L",
    pack_size: "1L",
    sku: "TQR-LL-BULK-LOOSE",
    cost_price: 35,
    selling_price: 0,
    current_stock: 80,
    is_combo: false,
    packaging_type: null,
  },
  {
    id: "var-wp-1l-btl",
    variant_id: "var-wp-1l-btl",
    product_id: "prod-wp",
    prod_name: "White Phenyl (kapur)",
    name: "1L Bottle",
    pack: "1L",
    pack_size: "1L",
    sku: "TQR-WP-1L-BTL",
    cost_price: 26,
    selling_price: 37,
    wholesale_price: 33,
    wholesale_cost: 26,
    retail_price: 37,
    retail_cost: 24,
    reseller_price: 35,
    reseller_cost: 24,
    current_stock: 0,
    is_combo: false,
    packaging_type: "bottle",
    bulk_liquid_liters: 45,
    bulk_liquid_cost: 20,
  },
  {
    id: "var-combo-starter",
    variant_id: "var-combo-starter",
    product_id: "prod-combo",
    prod_name: "Home Care Starter Combo",
    name: "3 Items Combo",
    pack: "3 Items",
    pack_size: "3 Items",
    sku: "TQR-CMB-01",
    cost_price: 110,
    selling_price: 150,
    current_stock: 9,
    is_combo: true,
    packaging_type: null,
  },
];

describe("order-picker customer & product search helpers", () => {
  it("formats customer option labels with firm name when distinct", () => {
    expect(formatCustomerOptionLabel(SAMPLE_CUSTOMERS[0])).toBe(
      "New Bharat Supermart (Rameshbhai Patel)"
    );
    expect(formatCustomerOptionLabel(SAMPLE_CUSTOMERS[2])).toBe("Sureshbhai Mehta");
  });

  it("filters both recent and old customers by name, shop, phone, city, code, or category", () => {
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, "").map((c) => c.id)).toEqual([
      "cust-new",
      "cust-mid",
      "cust-old",
    ]);

    // Recent customer match
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, "bharat").map((c) => c.id)).toEqual([
      "cust-new",
    ]);

    // Old customer match by city + name
    expect(
      filterCustomersByQuery(SAMPLE_CUSTOMERS, "suresh junagadh").map((c) => c.id)
    ).toEqual(["cust-old"]);

    // Match by phone substring
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, "96019").map((c) => c.id)).toEqual([
      "cust-mid",
    ]);

    // Match by customer code & category
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, "CUST-003").map((c) => c.id)).toEqual([
      "cust-old",
    ]);
    expect(filterCustomersByQuery(SAMPLE_CUSTOMERS, "wholesaler").map((c) => c.id)).toEqual([
      "cust-new",
    ]);
  });

  it("filters variants by product name, pack size, SKU, packaging type, and combo tag", () => {
    const eligible = filterVariantsForCustomerCategory(SAMPLE_VARIANTS, "retailer");

    expect(filterVariantsByQuery(eligible, "lavender 1l").map((v) => v.variant_id)).toEqual([
      "var-ll-1l-pch",
    ]);

    expect(filterVariantsByQuery(eligible, "bottle").map((v) => v.variant_id)).toEqual([
      "var-wp-1l-btl",
    ]);

    expect(
      filterVariantsByQuery(eligible, "TQR-WP-1L-BTL").map((v) => v.variant_id)
    ).toEqual(["var-wp-1l-btl"]);

    expect(filterVariantsByQuery(eligible, "combo").map((v) => v.variant_id)).toEqual([
      "var-combo-starter",
    ]);

    expect(formatVariantSearchLabel(SAMPLE_VARIANTS[0])).toBe(
      "Laundry Liquid (lavender) — 1L • Pouch"
    );
  });

  it("summarizes ready-made, bulk, and combo stock cleanly for product picker rows", () => {
    const comboVariant = SAMPLE_VARIANTS.find((v) => v.variant_id === "var-combo-starter")!;
    const pouchVariant = SAMPLE_VARIANTS.find((v) => v.variant_id === "var-ll-1l-pch")!;

    const comboSummary = getVariantStockSummary(comboVariant, SAMPLE_VARIANTS);
    expect(comboSummary.label).toBe("9 combo ready");
    expect(comboSummary.tone).toBe("ok");

    const pouchSummary = getVariantStockSummary(pouchVariant, SAMPLE_VARIANTS);
    expect(pouchSummary.readyMadeStock).toBe(15);
    expect(pouchSummary.convertibleFromBulk).toBe(80);
    expect(pouchSummary.label).toBe("15 ready · 80 bulk (80L)");
    expect(pouchSummary.tone).toBe("ok");

    const outOfStockVariant: SearchableVariantOption = {
      ...SAMPLE_VARIANTS[2],
      current_stock: 0,
      bulk_liquid_liters: 0,
    };
    const emptySummary = getVariantStockSummary(outOfStockVariant, [outOfStockVariant]);
    expect(emptySummary.label).toBe("Out of stock");
    expect(emptySummary.tone).toBe("empty");
  });
});
