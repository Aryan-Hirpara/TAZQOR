import { createClient } from "@/lib/supabase/client";
import {
  type CustomerCategory,
  formatCustomerNotesFallback,
  isCustomerCategory,
  isInvalidCustomerTypeEnumError,
  parseCustomerTypeAndNotes,
} from "@/lib/customers/customer-category";

export type { CustomerCategory };

export interface Customer {
  id: string;
  business_id: string;
  name: string;
  shop_name: string;
  raw_shop_name?: string;
  contact_person?: string;
  phone: string;
  whatsapp?: string;
  email?: string;
  type: CustomerCategory;
  billing_address?: string;
  delivery_address?: string;
  city: string;
  district?: string;
  state: string;
  pin?: string;
  lat?: number | null;
  lng?: number | null;
  notes?: string;
  status: "active" | "archived";
  customer_code?: string;
  total_invoiced: number;
  total_paid: number;
  outstanding: number;
  advance: number;
  created_at: string;
}

function mapCustomerRow(row: any, bal?: any): Customer {
  const { category, cleanNotes } = parseCustomerTypeAndNotes(row.type, row.notes);
  return {
    id: row.id,
    business_id: row.business_id,
    name: row.name,
    shop_name: row.shop_name || row.name,
    raw_shop_name: row.shop_name || undefined,
    contact_person: row.contact_person || undefined,
    phone: row.phone || "",
    whatsapp: row.whatsapp || undefined,
    email: row.email || undefined,
    type: category,
    billing_address: row.billing_address || undefined,
    delivery_address: row.delivery_address || undefined,
    city: row.city || undefined,
    district: row.district || undefined,
    state: row.state || undefined,
    pin: row.pin || undefined,
    lat: row.lat || undefined,
    lng: row.lng || undefined,
    notes: cleanNotes,
    status: row.status === "archived" ? "archived" : "active",
    customer_code: row.customer_code || undefined,
    total_invoiced: Number(bal?.total_invoiced) || 0,
    total_paid: Number(bal?.total_payments) || 0,
    outstanding: Number(bal?.outstanding) || 0,
    advance: Number(bal?.advance) || 0,
    created_at: row.created_at,
  };
}

export async function getCustomers(query?: {
  search?: string;
  type?: string;
  status?: string;
}): Promise<Customer[]> {
  try {
    const supabase = createClient();
    let dbQuery = supabase.from("customers").select("*").order("created_at", { ascending: false });

    if (query?.status && query.status !== "all") {
      dbQuery = dbQuery.eq("status", query.status);
    } else {
      dbQuery = dbQuery.neq("status", "archived");
    }

    const [{ data: customersData, error: custErr }, { data: balancesData }] = await Promise.all([
      dbQuery,
      supabase
        .from("v_customer_balances")
        .select("customer_id, total_invoiced, total_payments, outstanding, advance"),
    ]);

    if (!custErr && customersData && customersData.length > 0) {
      const balMap = new Map<string, any>();
      for (const b of balancesData || []) {
        balMap.set(b.customer_id, b);
      }

      let list: Customer[] = customersData.map((row: any) =>
        mapCustomerRow(row, balMap.get(row.id))
      );

      if (query?.type && query.type !== "all") {
        const wantedType = query.type.toLowerCase();
        list = list.filter((c) => c.type === wantedType);
      }

      if (query?.search) {
        const q = query.search.toLowerCase();
        list = list.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.shop_name.toLowerCase().includes(q) ||
            c.phone.includes(q) ||
            (c.city || "").toLowerCase().includes(q) ||
            (c.district || "").toLowerCase().includes(q) ||
            (c.state || "").toLowerCase().includes(q) ||
            (c.pin || "").toLowerCase().includes(q) ||
            (c.delivery_address || "").toLowerCase().includes(q) ||
            (c.customer_code || "").toLowerCase().includes(q)
        );
      }
      return list;
    }
  } catch (err) {
    console.warn("Supabase customer fetch error:", err);
  }

  return [];
}

export async function getCustomerById(id: string): Promise<Customer | null> {
  const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

  if (isUUID) {
    try {
      const supabase = createClient();
      const [{ data, error }, { data: balData }] = await Promise.all([
        supabase.from("customers").select("*").eq("id", id).maybeSingle(),
        supabase
          .from("v_customer_balances")
          .select("total_invoiced, total_payments, outstanding, advance")
          .eq("customer_id", id)
          .maybeSingle(),
      ]);

      if (!error && data) {
        return mapCustomerRow(data, balData);
      }
    } catch (err) {
      console.warn("Supabase getCustomerById fallback:", err);
    }
  }

  return null;
}

export async function createCustomer(data: Partial<Customer>): Promise<Customer> {
  const supabase = createClient();
  const category: CustomerCategory = isCustomerCategory(data.type) ? data.type : "retailer";
  const cleanNotes = data.notes?.trim() || null;

  const basePayload = {
    business_id: "00000000-0000-0000-0000-000000000001",
    name: data.name?.trim() || data.shop_name?.trim() || "Customer",
    shop_name:
      category === "retailer"
        ? null
        : data.shop_name !== undefined
        ? data.shop_name.trim() || null
        : null,
    contact_person: category === "wholesaler" ? data.contact_person?.trim() || null : null,
    customer_code: category === "wholesaler" ? data.customer_code?.trim() || null : null,
    phone: data.phone?.trim() || "",
    whatsapp: data.whatsapp?.trim() || null,
    email: category === "retailer" ? null : data.email?.trim() || null,
    billing_address: category === "wholesaler" ? data.billing_address?.trim() || null : null,
    delivery_address: data.delivery_address?.trim() || null,
    city: data.city?.trim() || null,
    district: data.district?.trim() || null,
    state: data.state?.trim() || null,
    pin: data.pin?.trim() || null,
    lat: data.lat !== undefined && data.lat !== null ? Number(data.lat) : null,
    lng: data.lng !== undefined && data.lng !== null ? Number(data.lng) : null,
    status: "active",
  };

  let { data: created, error } = await supabase
    .from("customers")
    .insert({
      ...basePayload,
      type: category as any,
      notes: cleanNotes,
    })
    .select()
    .single();

  if (error && isInvalidCustomerTypeEnumError(error)) {
    const retry = await supabase
      .from("customers")
      .insert({
        ...basePayload,
        type: "other",
        notes: formatCustomerNotesFallback(category, cleanNotes),
      })
      .select()
      .single();
    created = retry.data;
    error = retry.error;
  }

  if (error || !created) {
    console.error("Supabase createCustomer error:", error);
    throw error || new Error("Failed to create customer");
  }

  return mapCustomerRow(created);
}

export async function updateCustomer(
  id: string,
  data: Partial<Customer>
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();
    const updatePayload: Record<string, any> = {};

    const targetCategory: CustomerCategory | undefined = isCustomerCategory(data.type)
      ? data.type
      : undefined;

    if (data.name !== undefined) updatePayload.name = data.name.trim();
    if (data.shop_name !== undefined) updatePayload.shop_name = data.shop_name.trim() || null;
    if (data.contact_person !== undefined) {
      updatePayload.contact_person = data.contact_person?.trim() || null;
    }
    if (data.customer_code !== undefined) {
      updatePayload.customer_code = data.customer_code?.trim() || null;
    }
    if (data.phone !== undefined) updatePayload.phone = data.phone.trim();
    if (data.whatsapp !== undefined) updatePayload.whatsapp = data.whatsapp?.trim() || null;
    if (data.email !== undefined) updatePayload.email = data.email?.trim() || null;
    if (targetCategory !== undefined) updatePayload.type = targetCategory;
    if (data.billing_address !== undefined) {
      updatePayload.billing_address = data.billing_address?.trim() || null;
    }
    if (data.delivery_address !== undefined) {
      updatePayload.delivery_address = data.delivery_address?.trim() || null;
    }
    if (data.city !== undefined) updatePayload.city = data.city?.trim() || null;
    if (data.district !== undefined) updatePayload.district = data.district?.trim() || null;
    if (data.state !== undefined) updatePayload.state = data.state?.trim() || null;
    if (data.pin !== undefined) updatePayload.pin = data.pin?.trim() || null;
    if (data.lat !== undefined) {
      updatePayload.lat = data.lat !== null && Number.isFinite(Number(data.lat)) ? Number(data.lat) : null;
    }
    if (data.lng !== undefined) {
      updatePayload.lng = data.lng !== null && Number.isFinite(Number(data.lng)) ? Number(data.lng) : null;
    }
    if (data.notes !== undefined) updatePayload.notes = data.notes?.trim() || null;

    updatePayload.updated_at = new Date().toISOString();

    let { error } = await supabase.from("customers").update(updatePayload).eq("id", id);

    if (error && targetCategory && isInvalidCustomerTypeEnumError(error)) {
      let cleanNotesForFallback = data.notes;
      if (cleanNotesForFallback === undefined) {
        const { data: existingRow } = await supabase
          .from("customers")
          .select("notes")
          .eq("id", id)
          .maybeSingle();
        cleanNotesForFallback = parseCustomerTypeAndNotes(null, existingRow?.notes).cleanNotes;
      }

      const fallbackPayload = {
        ...updatePayload,
        type: "other",
        notes: formatCustomerNotesFallback(targetCategory, cleanNotesForFallback),
      };
      const retry = await supabase.from("customers").update(fallbackPayload).eq("id", id);
      error = retry.error;
    }

    if (error) {
      console.error("Supabase updateCustomer error:", error);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    console.error("updateCustomer exception:", err);
    return { success: false, error: err?.message || "Unknown error" };
  }
}

export async function deleteCustomer(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("customers")
      .update({ status: "archived" })
      .eq("id", id)
      .select("id");

    if (error) {
      console.error("Supabase deleteCustomer error:", error);
      return { success: false, error: error.message };
    }
    if (!data || data.length === 0) {
      return { success: false, error: "Customer not found or could not be archived." };
    }
    return { success: true };
  } catch (err: any) {
    console.error("deleteCustomer exception:", err);
    return { success: false, error: err?.message || "Unknown error" };
  }
}
