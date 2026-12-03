-- ============================================================
-- TAZQOR Business Manager — Payment Collector Tracking
-- Migration: 20240023_payment_collector_tracking.sql
-- ============================================================
-- Adds nullable `collected_by` column ('Aryan', 'Yug', 'Other')
-- on `public.payments` so newly recorded payments require a collector
-- while un-tagged historical payments remain identifiable as Unassigned.
-- ============================================================

-- 1. Add collected_by column with constraint
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS collected_by TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payments_collected_by_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_collected_by_check
      CHECK (collected_by IS NULL OR collected_by IN ('Aryan', 'Yug', 'Other'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_business_collected_by
  ON public.payments (business_id, collected_by);

-- 2. Backfill any payments tagged in fallback notes format
UPDATE public.payments
SET collected_by = (regexp_match(notes, '\[Collected by:\s*(Aryan|Yug|Other)\]'))[1]
WHERE collected_by IS NULL
  AND notes ~ '\[Collected by:\s*(Aryan|Yug|Other)\]';

-- 3. Update record_payment RPC to accept optional p_collected_by cleanly
DROP FUNCTION IF EXISTS public.record_payment(
  UUID, UUID, NUMERIC, DATE, payment_method, TEXT, TEXT, TEXT, JSONB
);

CREATE OR REPLACE FUNCTION public.record_payment(
  p_business_id UUID,
  p_customer_id UUID,
  p_amount NUMERIC(14,2),
  p_payment_date DATE,
  p_method payment_method,
  p_reference TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_allocations JSONB DEFAULT '[]'::JSONB,
  p_collected_by TEXT DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_payment_id UUID;
  v_alloc RECORD;
  v_total_allocated NUMERIC(14,2) := 0;
  v_invoice_outstanding NUMERIC(14,2);
  v_alloc_amount NUMERIC(14,2);
  v_invoice_id UUID;
BEGIN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_payment_id FROM payments WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'already_recorded',
        'payment_id', v_payment_id
      );
    END IF;
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  IF p_collected_by IS NOT NULL AND p_collected_by NOT IN ('Aryan', 'Yug', 'Other') THEN
    RAISE EXCEPTION 'collected_by must be Aryan, Yug, or Other';
  END IF;

  INSERT INTO payments (
    business_id,
    customer_id,
    amount,
    payment_date,
    method,
    reference,
    notes,
    idempotency_key,
    collected_by
  ) VALUES (
    p_business_id,
    p_customer_id,
    p_amount,
    p_payment_date,
    p_method,
    p_reference,
    p_notes,
    p_idempotency_key,
    p_collected_by
  ) RETURNING id INTO v_payment_id;

  FOR v_alloc IN SELECT * FROM jsonb_to_recordset(p_allocations) AS x(invoice_id UUID, amount NUMERIC(14,2))
  LOOP
    v_invoice_id := v_alloc.invoice_id;
    v_alloc_amount := v_alloc.amount;

    IF v_alloc_amount <= 0 THEN
      CONTINUE;
    END IF;

    SELECT outstanding INTO v_invoice_outstanding
    FROM v_invoice_outstanding
    WHERE invoice_id = v_invoice_id
      AND business_id = p_business_id
      AND customer_id = p_customer_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invoice % not found or not eligible for allocation', v_invoice_id;
    END IF;

    IF v_alloc_amount > v_invoice_outstanding THEN
      RAISE EXCEPTION 'Allocation amount % exceeds invoice outstanding balance %',
        v_alloc_amount, v_invoice_outstanding;
    END IF;

    INSERT INTO payment_allocations (
      payment_id,
      invoice_id,
      business_id,
      amount_allocated
    ) VALUES (
      v_payment_id,
      v_invoice_id,
      p_business_id,
      v_alloc_amount
    );

    v_total_allocated := v_total_allocated + v_alloc_amount;
  END LOOP;

  IF v_total_allocated > p_amount THEN
    RAISE EXCEPTION 'Sum of allocations (%) exceeds payment amount (%)',
      v_total_allocated, p_amount;
  END IF;

  RETURN jsonb_build_object(
    'status', 'recorded',
    'payment_id', v_payment_id,
    'amount', p_amount,
    'allocated', v_total_allocated,
    'advance', (p_amount - v_total_allocated)
  );
END;
$$;
