import { EntityManager } from 'typeorm';

export const employeeLedgerLinkSql = `
WITH employee_sources AS (
  SELECT e.id AS employee_id, e.party_id, r.id AS source_id, 'salary' AS source_type
  FROM employees e JOIN salary_runs r ON r.employee_id=e.id WHERE e.party_id IS NOT NULL
  UNION ALL
  SELECT e.id, e.party_id, a.id, 'advance' FROM employees e JOIN employee_advances a ON a.employee_id=e.id WHERE e.party_id IS NOT NULL
  UNION ALL
  SELECT e.id, e.party_id, w.id, 'salary_withdrawal' FROM employees e JOIN employee_salary_withdrawals w ON w.employee_id=e.id WHERE e.party_id IS NOT NULL
)
UPDATE ledger_entries le SET party_id = CASE
  WHEN es.source_type='salary' AND (
    a.code='accounts_receivable'
    OR le.description LIKE 'Salary applied to employee receivable for %'
    OR (le.description='Cancellation reversal' AND EXISTS (
      SELECT 1 FROM ledger_entries original
      WHERE original.source_type=le.source_type AND original.source_id=le.source_id
      AND original.account_id=le.account_id AND original.amount=le.amount
      AND original.entry_date=le.entry_date AND original.entry_type<>le.entry_type
      AND original.description LIKE 'Salary applied to employee receivable for %'
    ))
  ) THEN NULL
  ELSE es.party_id END
FROM employee_sources es, chart_of_accounts a
WHERE le.source_id=es.source_id AND le.source_type::text=es.source_type AND a.id=le.account_id
AND a.code IN ('employee_salary_payable','employee_advance','accounts_receivable')
AND ($1::uuid IS NULL OR es.employee_id=$1::uuid)
`;

export async function linkEmployeeLedger(
  manager: EntityManager,
  employeeId?: string,
) {
  await manager.query(employeeLedgerLinkSql, [employeeId ?? null]);
}
