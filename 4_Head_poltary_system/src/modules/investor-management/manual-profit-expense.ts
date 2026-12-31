import { EntityManager } from 'typeorm';

/** Manual profit includes legacy equity postings, without reposting investor balances. */
export async function sumManualInvestorProfitExpense(
  manager: EntityManager,
  departmentId: string | null,
  from?: string,
  to?: string,
  endExclusive = false,
  legacyOnly = false,
): Promise<number> {
  const [row] = await manager.query(
    `SELECT COALESCE(SUM(CASE WHEN le.entry_type='debit' THEN le.amount ELSE -le.amount END),0)::text AS total
       FROM ledger_entries le
       JOIN chart_of_accounts coa ON coa.id=le.account_id
        AND coa.code IN (${legacyOnly ? "'retained_earnings'" : "'operating_expense','retained_earnings'"})
       JOIN investor_capital_transactions tx ON tx.id=le.source_id
        AND tx.transaction_type='manual_profit'
      WHERE le.source_type='investor_capital' AND ($1::uuid IS NULL OR le.department_id=$1::uuid)
        AND ($2::date IS NULL OR le.entry_date >= $2::date)
        AND ($3::date IS NULL OR le.entry_date ${endExclusive ? '<' : '<='} $3::date)`,
    [departmentId, from ?? null, to ?? null],
  );
  return Number(row?.total ?? 0);
}
