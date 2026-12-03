-- ============================================================
-- TAZQOR Business Manager — Synchronize Order Date Across Bills & Reports
-- Migration: 20240022_sync_finalized_order_invoice_dates.sql
-- ============================================================
-- Allows controlled date-only synchronization on finalized invoices linked
-- to an edited customer order without unlocking financial amounts or line items.
-- ============================================================

-- 1. Allow updating ONLY invoice_date / due_date / updated_at on a finalized
--    invoice inside the controlled sync_order_document_dates RPC.
CREATE OR REPLACE FUNCTION public.trg_enforce_invoice_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'finalized' THEN
    IF current_setting('app.allow_order_date_sync', true) = 'on' AND
       NEW.status = OLD.status AND
       NEW.invoice_number IS NOT DISTINCT FROM OLD.invoice_number AND
       NEW.grand_total IS NOT DISTINCT FROM OLD.grand_total AND
       NEW.subtotal IS NOT DISTINCT FROM OLD.subtotal AND
       NEW.tax_total IS NOT DISTINCT FROM OLD.tax_total AND
       NEW.discount_total IS NOT DISTINCT FROM OLD.discount_total AND
       NEW.round_off IS NOT DISTINCT FROM OLD.round_off AND
       NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id AND
       NEW.business_id IS NOT DISTINCT FROM OLD.business_id THEN
      RETURN NEW;
    END IF;

    -- Allow updating only status (to cancelled or credited) and cancelled_at
    IF (NEW.status = 'cancelled' OR NEW.status = 'credited') AND
       NEW.invoice_number = OLD.invoice_number AND
       NEW.grand_total = OLD.grand_total AND
       NEW.customer_id = OLD.customer_id AND
       NEW.business_id = OLD.business_id THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Finalized invoice % is immutable and cannot be updated.', OLD.invoice_number;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled invoice % cannot be modified.', OLD.invoice_number;
  END IF;

  RETURN NEW;
END;
$$;

-- 2. Atomic RPC to keep order created_at, linked draft/finalized invoice dates,
--    same-day settlement payment dates, and delivery stock movement dates in sync.
CREATE OR REPLACE FUNCTION public.sync_order_document_dates(
  p_business_id UUID,
  p_order_id UUID,
  p_new_date DATE
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_new_ts TIMESTAMPTZ := (p_new_date::text || ' 12:00:00+05:30')::timestamptz;
  v_inv_rec RECORD;
  v_invoices_updated INTEGER := 0;
  v_payments_updated INTEGER := 0;
BEGIN
  IF p_business_id IS NULL OR p_order_id IS NULL OR p_new_date IS NULL THEN
    RAISE EXCEPTION 'business_id, order_id, and new_date are required';
  END IF;

  UPDATE public.orders
  SET created_at = v_new_ts,
      updated_at = NOW()
  WHERE id = p_order_id
    AND business_id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  PERFORM set_config('app.allow_order_date_sync', 'on', true);

  FOR v_inv_rec IN
    SELECT id, invoice_date, due_date
    FROM public.invoices
    WHERE order_id = p_order_id
      AND business_id = p_business_id
      AND status != 'cancelled'
  LOOP
    UPDATE public.invoices
    SET invoice_date = p_new_date,
        due_date = CASE
          WHEN v_inv_rec.due_date IS NOT NULL AND v_inv_rec.invoice_date IS NOT NULL
          THEN (p_new_date + (v_inv_rec.due_date - v_inv_rec.invoice_date))
          ELSE v_inv_rec.due_date
        END,
        updated_at = NOW()
    WHERE id = v_inv_rec.id
      AND business_id = p_business_id;

    v_invoices_updated := v_invoices_updated + 1;

    -- Shift payments allocated to this bill when they were recorded on the old bill date
    UPDATE public.payments p
    SET payment_date = p_new_date,
        updated_at = NOW()
    FROM public.payment_allocations pa
    WHERE pa.invoice_id = v_inv_rec.id
      AND pa.business_id = p_business_id
      AND p.id = pa.payment_id
      AND p.business_id = p_business_id
      AND p.payment_date = v_inv_rec.invoice_date;

    IF FOUND THEN
      v_payments_updated := v_payments_updated + 1;
    END IF;

    -- Keep invoice-level sale stock movements aligned with the edited date
    UPDATE public.stock_movements
    SET created_at = v_new_ts
    WHERE reference_id = v_inv_rec.id
      AND business_id = p_business_id
      AND movement_type = 'sale_out';
  END LOOP;

  -- Keep order-delivery stock movements aligned with the edited date
  UPDATE public.stock_movements
  SET created_at = v_new_ts
  WHERE reference_id = p_order_id
    AND business_id = p_business_id
    AND reference_type LIKE 'order_delivery%';

  PERFORM set_config('app.allow_order_date_sync', 'off', true);

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'synced_date', p_new_date,
    'invoices_updated', v_invoices_updated,
    'payments_updated', v_payments_updated
  );
END;
$$;
