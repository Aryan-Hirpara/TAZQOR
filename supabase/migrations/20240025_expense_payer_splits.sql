-- ============================================================
-- TAZQOR Business Manager — Split / Distributed Expense Payers
-- Migration: 20240025_expense_payer_splits.sql
-- ============================================================
-- Allows a single business expense bill to be distributed across
-- multiple payers (e.g. Aryan ₹2,000 + Yug ₹8,000 for ₹10,000 total)
-- via public.expenses.payer_splits JSONB and paid_by = 'Split'.
-- ============================================================

-- 1. Expand expenses.paid_by constraint to allow 'Split' alongside single payers
ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_paid_by_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_paid_by_check
  CHECK (paid_by IN ('Aryan', 'Yug', 'Business Bank', 'Other', 'Split'));

-- 2. Add structured JSONB column for distributed payer legs
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS payer_splits JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'expenses_payer_splits_array_check'
      AND conrelid = 'public.expenses'::regclass
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_payer_splits_array_check
      CHECK (
        payer_splits IS NULL OR (
          jsonb_typeof(payer_splits) = 'array'
          AND jsonb_array_length(payer_splits) >= 1
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_expenses_payer_splits
  ON public.expenses USING GIN (payer_splits)
  WHERE payer_splits IS NOT NULL;

-- 3. Trigger to enforce valid split entries and exact sum equality with expenses.amount
CREATE OR REPLACE FUNCTION public.validate_expense_payer_splits()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_elem JSONB;
  v_payer TEXT;
  v_amt NUMERIC(14,2);
  v_sum NUMERIC(14,2) := 0;
BEGIN
  IF NEW.payer_splits IS NULL THEN
    RETURN NEW;
  END IF;

  IF jsonb_typeof(NEW.payer_splits) <> 'array' OR jsonb_array_length(NEW.payer_splits) < 1 THEN
    RAISE EXCEPTION 'payer_splits must be a non-empty JSON array';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(NEW.payer_splits)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'Each payer_splits entry must be a JSON object';
    END IF;

    v_payer := v_elem->>'payer';
    IF v_payer IS NULL OR v_payer NOT IN ('Aryan', 'Yug', 'Business Bank', 'Other') THEN
      RAISE EXCEPTION 'Invalid split payer: %', COALESCE(v_payer, '<null>');
    END IF;

    BEGIN
      v_amt := ROUND((v_elem->>'amount')::NUMERIC, 2);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Invalid numeric split amount for %', v_payer;
    END;

    IF v_amt IS NULL OR v_amt <= 0 THEN
      RAISE EXCEPTION 'Split amount for % must be greater than zero', v_payer;
    END IF;

    v_sum := v_sum + v_amt;
  END LOOP;

  IF ABS(v_sum - COALESCE(NEW.amount, 0)) > 0.02 THEN
    RAISE EXCEPTION 'Sum of payer_splits (%) must equal expense amount (%)', v_sum, NEW.amount;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_expense_payer_splits ON public.expenses;

CREATE TRIGGER trg_validate_expense_payer_splits
  BEFORE INSERT OR UPDATE OF amount, paid_by, payer_splits
  ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_expense_payer_splits();

-- 4. Backfill any split rows previously encoded in description before migration
WITH parsed_rows AS (
  SELECT
    e.id,
    e.amount AS expected_amount,
    regexp_match(e.description, '^\[Split:\s*([^\r\n\]]+)\](?:\r?\n([\s\S]*))?$') AS m
  FROM public.expenses e
  WHERE e.payer_splits IS NULL
    AND e.description ~ '^\[Split:\s*([^\r\n\]]+)\]'
),
split_legs AS (
  SELECT
    p.id,
    p.expected_amount,
    NULLIF(btrim(COALESCE(p.m[2], '')), '') AS clean_notes,
    btrim(split_part(leg, '=', 1)) AS payer,
    ROUND(NULLIF(btrim(split_part(leg, '=', 2)), '')::NUMERIC, 2) AS leg_amount
  FROM parsed_rows p,
  LATERAL regexp_split_to_table(p.m[1], '\s*[;,]\s*') AS leg
  WHERE leg LIKE '%=%'
),
aggregated AS (
  SELECT
    id,
    MAX(expected_amount) AS expected_amount,
    MAX(clean_notes) AS clean_notes,
    jsonb_agg(jsonb_build_object('payer', payer, 'amount', leg_amount)) AS splits,
    SUM(leg_amount) AS total_split,
    BOOL_AND(
      payer IN ('Aryan', 'Yug', 'Business Bank', 'Other')
      AND leg_amount IS NOT NULL
      AND leg_amount > 0
    ) AS all_valid
  FROM split_legs
  GROUP BY id
)
UPDATE public.expenses e
SET
  paid_by = CASE WHEN jsonb_array_length(a.splits) > 1 THEN 'Split' ELSE a.splits->0->>'payer' END,
  payer_splits = CASE WHEN jsonb_array_length(a.splits) > 1 THEN a.splits ELSE NULL END,
  description = a.clean_notes
FROM aggregated a
WHERE e.id = a.id
  AND a.all_valid
  AND ABS(a.total_split - a.expected_amount) <= 0.05;
