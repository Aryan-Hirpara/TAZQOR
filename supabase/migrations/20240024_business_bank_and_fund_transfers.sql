-- ============================================================
-- TAZQOR Business Manager — Business Bank & Dynamic Fund Transfers
-- Migration: 20240024_business_bank_and_fund_transfers.sql
-- ============================================================
-- 1. Allows 'Business Bank' in expenses.paid_by and payments.collected_by
-- 2. Adds public.fund_transfers table for dynamic deposits, withdrawals
--    for expenses, capital additions, and partner-to-partner settlements.
-- ============================================================

-- 1. Expand expenses.paid_by constraint to allow 'Business Bank'
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_paid_by_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_paid_by_check
  CHECK (paid_by IN ('Aryan', 'Yug', 'Business Bank', 'Other'));

UPDATE public.expenses
SET paid_by = 'Business Bank'
WHERE paid_by = 'Other'
  AND description ~ '\[Expense:[^\]\r\n]+\|\s*Paid by:\s*Business Bank\]';

-- 2. Ensure payments.collected_by column & constraint + record_payment RPC
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS collected_by TEXT;

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_collected_by_check;

ALTER TABLE public.payments
  ADD CONSTRAINT payments_collected_by_check
  CHECK (collected_by IS NULL OR collected_by IN ('Aryan', 'Yug', 'Business Bank', 'Other'));

CREATE INDEX IF NOT EXISTS idx_payments_business_collected_by
  ON public.payments (business_id, collected_by);

UPDATE public.payments
SET collected_by = (regexp_match(notes, '\[Collected by:\s*(Aryan|Yug|Business Bank|Other)\]'))[1]
WHERE collected_by IS NULL
  AND notes ~ '\[Collected by:\s*(Aryan|Yug|Business Bank|Other)\]';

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

  IF p_collected_by IS NOT NULL AND p_collected_by NOT IN ('Aryan', 'Yug', 'Business Bank', 'Other') THEN
    RAISE EXCEPTION 'collected_by must be Aryan, Yug, Business Bank, or Other';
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

-- 3. Dynamic Fund & Bank Transfers ledger table
CREATE TABLE IF NOT EXISTS public.fund_transfers (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  transfer_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  transfer_type  TEXT NOT NULL CHECK (transfer_type IN (
    'deposit_to_bank',
    'fetch_from_bank',
    'partner_transfer',
    'capital_to_bank'
  )),
  from_party     TEXT NOT NULL CHECK (from_party IN ('Aryan', 'Yug', 'Business Bank', 'Capital')),
  to_party       TEXT NOT NULL CHECK (to_party IN ('Aryan', 'Yug', 'Business Bank')),
  amount         NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  reference      TEXT,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fund_transfers_business_date
  ON public.fund_transfers (business_id, transfer_date DESC, created_at DESC);

ALTER TABLE public.fund_transfers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.fund_transfers FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fund_transfers TO authenticated;
GRANT ALL ON TABLE public.fund_transfers TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'fund_transfers' AND policyname = 'fund_transfers_select'
  ) THEN
    CREATE POLICY "fund_transfers_select"
      ON public.fund_transfers FOR SELECT
      TO authenticated
      USING (business_id = (SELECT public.current_business_id()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'fund_transfers' AND policyname = 'fund_transfers_insert'
  ) THEN
    CREATE POLICY "fund_transfers_insert"
      ON public.fund_transfers FOR INSERT
      TO authenticated
      WITH CHECK (business_id = (SELECT public.current_business_id()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'fund_transfers' AND policyname = 'fund_transfers_update'
  ) THEN
    CREATE POLICY "fund_transfers_update"
      ON public.fund_transfers FOR UPDATE
      TO authenticated
      USING (business_id = (SELECT public.current_business_id()))
      WITH CHECK (business_id = (SELECT public.current_business_id()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'fund_transfers' AND policyname = 'fund_transfers_delete'
  ) THEN
    CREATE POLICY "fund_transfers_delete"
      ON public.fund_transfers FOR DELETE
      TO authenticated
      USING (business_id = (SELECT public.current_business_id()));
  END IF;
END $$;

CREATE OR REPLACE TRIGGER trg_fund_transfers_updated_at
  BEFORE UPDATE ON public.fund_transfers
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();
