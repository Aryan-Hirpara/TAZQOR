import { describe, expect, it } from "vitest";
import {
  formatCustomerNotesFallback,
  getCustomerSecondaryLine,
  isInvalidCustomerTypeEnumError,
  parseCustomerTypeAndNotes,
} from "@/lib/customers/customer-category";

describe("customer category helpers", () => {
  it("parses direct enum categories without modifying notes", () => {
    expect(parseCustomerTypeAndNotes("wholesaler", "Credit 15 days")).toEqual({
      category: "wholesaler",
      cleanNotes: "Credit 15 days",
    });
    expect(parseCustomerTypeAndNotes("retailer", null)).toEqual({
      category: "retailer",
      cleanNotes: undefined,
    });
    expect(parseCustomerTypeAndNotes("reseller", "Weekly dispatch")).toEqual({
      category: "reseller",
      cleanNotes: "Weekly dispatch",
    });
  });

  it("extracts encoded fallback categories and strips tag from visible notes", () => {
    const encoded = formatCustomerNotesFallback("reseller", "Uses own bottles");
    expect(encoded).toBe("[Category: reseller]\nUses own bottles");
    expect(parseCustomerTypeAndNotes("other", encoded)).toEqual({
      category: "reseller",
      cleanNotes: "Uses own bottles",
    });

    const encodedNoNotes = formatCustomerNotesFallback("wholesaler", "");
    expect(encodedNoNotes).toBe("[Category: wholesaler]");
    expect(parseCustomerTypeAndNotes("other", encodedNoNotes)).toEqual({
      category: "wholesaler",
      cleanNotes: undefined,
    });
  });

  it("maps legacy single customer / other / shop types cleanly to retailer", () => {
    expect(parseCustomerTypeAndNotes("other", null).category).toBe("retailer");
    expect(parseCustomerTypeAndNotes("grocery", "Morning delivery").category).toBe("retailer");
    expect(parseCustomerTypeAndNotes(null, null).category).toBe("retailer");
  });

  it("detects postgres customer_type enum validation errors cleanly", () => {
    expect(
      isInvalidCustomerTypeEnumError({
        code: "22P02",
        message: 'invalid input value for enum customer_type: "wholesaler"',
      })
    ).toBe(true);
    expect(isInvalidCustomerTypeEnumError({ code: "42P01", message: "other error" })).toBe(false);
  });

  it("formats secondary display line cleanly without duplicating customer name", () => {
    expect(
      getCustomerSecondaryLine({
        type: "retailer",
        name: "Jeel Domadiya",
        shop_name: "Jeel Domadiya",
      })
    ).toBe("Individual / Direct Retailer");

    expect(
      getCustomerSecondaryLine({
        type: "wholesaler",
        name: "Haresh Bhai",
        raw_shop_name: "Shreeji Trading Co.",
      })
    ).toBe("Shreeji Trading Co.");

    expect(
      getCustomerSecondaryLine({
        type: "reseller",
        name: "Mahesh Desai",
        raw_shop_name: "",
      })
    ).toBe("Independent Reseller");

    expect(
      getCustomerSecondaryLine({
        type: "reseller",
        name: "Mahesh Desai",
        raw_shop_name: "Desai Home Care",
      })
    ).toBe("Desai Home Care");
  });
});
