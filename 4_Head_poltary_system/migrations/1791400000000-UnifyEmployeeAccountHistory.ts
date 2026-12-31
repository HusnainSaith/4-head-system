import { MigrationInterface, QueryRunner } from 'typeorm';
import { employeeLedgerLinkSql } from '../src/modules/employees/employee-account-ledger';

export class UnifyEmployeeAccountHistory1791400000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`WITH candidates AS MATERIALIZED (
      SELECT id AS employee_id, gen_random_uuid() AS party_id, full_name, phone, department_id
      FROM employees WHERE party_id IS NULL AND is_active=true AND deleted_at IS NULL AND department_id IS NOT NULL
    ), inserted AS (
      INSERT INTO parties(id,party_type,name,phone,primary_department_id,opening_balance,notes)
      SELECT party_id,'employee',left(full_name,150),left(phone,30),department_id,0,'Payment account for employee ' || employee_id::text FROM candidates
      RETURNING id
    ) UPDATE employees e SET party_id=c.party_id FROM candidates c JOIN inserted i ON i.id=c.party_id WHERE e.id=c.employee_id`);
    await queryRunner.query(`INSERT INTO party_departments(party_id,department_id)
      SELECT e.party_id,e.department_id FROM employees e WHERE e.party_id IS NOT NULL AND e.department_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM party_departments pd WHERE pd.party_id=e.party_id AND pd.department_id=e.department_id)`);
    await queryRunner.query(employeeLedgerLinkSql, [null]);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE ledger_entries le SET party_id=NULL
      FROM chart_of_accounts a WHERE a.id=le.account_id
      AND le.source_type IN ('salary','advance','salary_withdrawal')
      AND a.code IN ('employee_salary_payable','employee_advance')`);
    await queryRunner.query(`UPDATE ledger_entries le SET party_id=e.party_id
      FROM salary_runs r, employees e, chart_of_accounts a
      WHERE le.source_type='salary' AND le.source_id=r.id AND r.employee_id=e.id
      AND a.id=le.account_id AND a.code='accounts_receivable' AND e.party_id IS NOT NULL`);
  }
}
