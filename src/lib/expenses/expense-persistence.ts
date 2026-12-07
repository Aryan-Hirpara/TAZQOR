import {
  formatExpenseDescriptionFallback,
  formatExpenseNotesWithSplit,
  isExpensePayerConstraintError,
  isMissingColumnError,
  type RawExpenseDbRow,
  type ValidatedExpenseWriteInput,
} from "@/lib/expenses/expense-record";

type ExpenseQueryResult = PromiseLike<{
  data: unknown;
  error: { code?: string; message?: string } | null;
}>;

/**
 * Executes an expense insert or update using native `payer_splits` / `'Split'` columns when
 * migrated, gracefully falling back to structured `description` metadata on older DB schemas.
 */
export async function executeExpenseWriteWithFallback(
  valid: ValidatedExpenseWriteInput,
  executor: (payload: Record<string, unknown>) => ExpenseQueryResult
): Promise<{ data: RawExpenseDbRow | null; error: { code?: string; message?: string } | null }> {
  const baseFields: Record<string, unknown> = {
    category_id: null,
    amount: valid.amount,
    expense_date: valid.expense_date,
    payment_method: valid.payment_method,
    vendor: valid.vendor,
    receipt_url: valid.receipt_url,
  };

  // Attempt 1: full schema including payer_splits & 'Split'
  let result = await executor({
    ...baseFields,
    expense_name: valid.expense_name,
    paid_by: valid.paid_by,
    payer_splits: valid.payer_splits,
    description: valid.description,
  });

  // Attempt 2: pre-20240025 schema (expense_name + paid_by exist, but payer_splits / 'Split' missing)
  if (result.error && (isMissingColumnError(result.error) || isExpensePayerConstraintError(result.error))) {
    if (valid.is_split && valid.payer_splits) {
      result = await executor({
        ...baseFields,
        expense_name: valid.expense_name,
        paid_by: "Other",
        description: formatExpenseNotesWithSplit(valid.payer_splits, valid.description),
      });
    } else if (isExpensePayerConstraintError(result.error)) {
      result = await executor({
        ...baseFields,
        expense_name: valid.expense_name,
        paid_by: "Other",
        description: formatExpenseDescriptionFallback(
          valid.expense_name,
          valid.paid_by,
          valid.description
        ),
      });
    } else {
      result = await executor({
        ...baseFields,
        expense_name: valid.expense_name,
        paid_by: valid.paid_by,
        description: valid.description,
      });
    }
  }

  // Attempt 3: pre-20240009 legacy schema lacking expense_name / paid_by columns
  if (result.error && isMissingColumnError(result.error)) {
    result = await executor({
      ...baseFields,
      description: formatExpenseDescriptionFallback(
        valid.expense_name,
        valid.paid_by,
        valid.description,
        valid.payer_splits
      ),
    });
  }

  return {
    data: (result.data as RawExpenseDbRow | null) || null,
    error: result.error,
  };
}
