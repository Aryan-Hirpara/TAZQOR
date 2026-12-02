import {
  arePackagingTypesCompatible,
  isBulkLiquidVariant,
  normalizePackSizeKey,
  parsePackLiters,
} from "@/lib/products/variant-category";
import type { PrePackedPackagingType } from "@/lib/products/tier-pricing";

export interface AllocationVariantMeta {
  id: string;
  product_id: string;
  sku: string;
  name: string;
  pack_size: string;
  product_name: string;
  is_combo?: boolean;
  packaging_type?: PrePackedPackagingType | null;
}

export interface AllocationBatchPoolItem {
  batch_id: string;
  product_variant_id: string;
  remaining: number;
}

export interface AllocationRequirement {
  invoiceItemId: string;
  targetVariantId: string;
  quantity: number;
  isComboComponent: boolean;
}

export interface AllocatedBatchMovement {
  invoiceItemId: string;
  targetVariantId: string;
  actualVariantId: string;
  batchId: string;
  quantity: number;
  isComboComponent: boolean;
  sourceKind: "direct" | "sibling_pack" | "bulk_liquid" | "combo_component";
}

export function allocateOrderDeliveryStock(input: {
  deductions: AllocationRequirement[];
  variantMetaById: Map<string, AllocationVariantMeta>;
  variantsByProductId: Map<string, AllocationVariantMeta[]>;
  batchesByVariant: Map<string, AllocationBatchPoolItem[]>;
}):
  | { ok: true; movements: AllocatedBatchMovement[] }
  | { ok: false; error: string } {
  // Clone remaining amounts so a failure doesn't mutate caller state
  const remainingByBatch = new Map<string, number>();
  for (const list of input.batchesByVariant.values()) {
    for (const b of list) {
      remainingByBatch.set(b.batch_id, Math.max(0, Number(b.remaining) || 0));
    }
  }

  const consumeFromVariantBatches = (
    variantId: string,
    neededQty: number
  ): Array<{ batchId: string; taken: number }> => {
    const takenList: Array<{ batchId: string; taken: number }> = [];
    const pool = input.batchesByVariant.get(variantId) || [];
    let rem = neededQty;
    for (const b of pool) {
      if (rem <= 1e-6) break;
      const avail = remainingByBatch.get(b.batch_id) || 0;
      if (avail <= 1e-6) continue;
      const take = Number(Math.min(avail, rem).toFixed(3));
      if (take <= 0) continue;
      remainingByBatch.set(b.batch_id, Number((avail - take).toFixed(3)));
      rem = Number((rem - take).toFixed(3));
      takenList.push({ batchId: b.batch_id, taken: take });
    }
    return takenList;
  };

  const movements: AllocatedBatchMovement[] = [];

  for (const req of input.deductions) {
    const meta = input.variantMetaById.get(req.targetVariantId);
    let remPacks = Math.max(0, Number(req.quantity) || 0);

    // 1. Direct variant FEFO allocation
    const directTakes = consumeFromVariantBatches(req.targetVariantId, remPacks);
    for (const t of directTakes) {
      remPacks = Number((remPacks - t.taken).toFixed(3));
      movements.push({
        invoiceItemId: req.invoiceItemId,
        targetVariantId: req.targetVariantId,
        actualVariantId: req.targetVariantId,
        batchId: t.batchId,
        quantity: t.taken,
        isComboComponent: req.isComboComponent,
        sourceKind: req.isComboComponent ? "combo_component" : "direct",
      });
    }

    // 2. For non-combo category variants, allow shared same-size packs & bulk tank liters
    if (remPacks > 1e-6 && !req.isComboComponent && meta && !meta.is_combo) {
      const siblings = input.variantsByProductId.get(meta.product_id) || [];
      const targetPackKey = normalizePackSizeKey(meta.pack_size || meta.name);

      // Prefer -STK- pre-packed stock first, then other same-pack-size compatible sibling variants
      const sameSizeSiblings = siblings
        .filter(
          (s) =>
            s.id !== meta.id &&
            !isBulkLiquidVariant(s) &&
            Boolean(targetPackKey) &&
            normalizePackSizeKey(s.pack_size || s.name) === targetPackKey &&
            arePackagingTypesCompatible(meta, s)
        )
        .sort((a, b) => {
          const aPre = /(?:^|-)STK(?:$|-)/.test((a.sku || "").toUpperCase()) ? 0 : 1;
          const bPre = /(?:^|-)STK(?:$|-)/.test((b.sku || "").toUpperCase()) ? 0 : 1;
          return aPre - bPre;
        });

      for (const sib of sameSizeSiblings) {
        if (remPacks <= 1e-6) break;
        const sibTakes = consumeFromVariantBatches(sib.id, remPacks);
        for (const t of sibTakes) {
          remPacks = Number((remPacks - t.taken).toFixed(3));
          movements.push({
            invoiceItemId: req.invoiceItemId,
            targetVariantId: req.targetVariantId,
            actualVariantId: sib.id,
            batchId: t.batchId,
            quantity: t.taken,
            isComboComponent: false,
            sourceKind: "sibling_pack",
          });
        }
      }

      // 3. Draw remaining liters from Bulk Chemical Liquid (-BULK-LOOSE) if measurable in Liters
      if (remPacks > 1e-6) {
        const packLiters = parsePackLiters(meta.pack_size || meta.name, {
          isCombo: meta.is_combo,
        });
        if (packLiters && packLiters > 0) {
          const bulkVariants = siblings.filter((s) => isBulkLiquidVariant(s));
          let remLiters = Number((remPacks * packLiters).toFixed(3));
          for (const bv of bulkVariants) {
            if (remLiters <= 1e-6) break;
            const bulkTakes = consumeFromVariantBatches(bv.id, remLiters);
            for (const t of bulkTakes) {
              remLiters = Number((remLiters - t.taken).toFixed(3));
              movements.push({
                invoiceItemId: req.invoiceItemId,
                targetVariantId: req.targetVariantId,
                actualVariantId: bv.id,
                batchId: t.batchId,
                quantity: t.taken,
                isComboComponent: false,
                sourceKind: "bulk_liquid",
              });
            }
          }
          remPacks = Number((remLiters / packLiters).toFixed(3));
        }
      }
    }

    if (remPacks > 1e-6) {
      const displayName = meta
        ? `${meta.product_name} (${meta.pack_size || meta.name})`
        : req.targetVariantId;
      return {
        ok: false,
        error: `Insufficient stock for "${displayName}". Short by ${Number(remPacks.toFixed(2))} pack(s).`,
      };
    }
  }

  return { ok: true, movements };
}
