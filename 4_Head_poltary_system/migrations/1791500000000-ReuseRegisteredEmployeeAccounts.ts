import { MigrationInterface, QueryRunner } from 'typeorm';
import { employeeLedgerLinkSql } from '../src/modules/employees/employee-account-ledger';

type EmployeeIdentity = {
  id: string | null;
  user_id: string;
  party_id: string | null;
  department_id: string | null;
  full_name: string;
};
type PartyIdentity = {
  id: string;
  user_id: string | null;
  opening_balance: string;
};
type PartyReference = { table_name: string; column_name: string };

/** Consolidate only verified user identities, never merely matching display names. */
export class ReuseRegisteredEmployeeAccounts1791500000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    const employees =
      await queryRunner.query(`SELECT e.id,e.user_id,e.party_id,e.department_id,u.full_name
      FROM employees e JOIN users u ON u.id=e.user_id
      UNION ALL
      SELECT NULL::uuid,u.id,NULL::uuid,u.department_id,u.full_name FROM users u JOIN roles r ON r.id=u.role_id
      WHERE NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id=u.id)
      AND (UPPER(r.name)='EMPLOYEE' OR (SELECT count(*) FROM parties p WHERE p.user_id=u.id AND p.party_type='employee' AND p.deleted_at IS NULL)>1)
      ORDER BY user_id`);
    const references =
      await queryRunner.query(`SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='public' AND udt_name='uuid'
      AND column_name IN ('party_id','farm_party_id','customer_party_id','payable_party_id','receivable_party_id','investor_party_id')
      AND table_name NOT IN ('party_departments','parties')
      AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')`);
    for (const employee of employees) {
      const candidates: PartyIdentity[] = await queryRunner.query(
        `SELECT * FROM parties WHERE deleted_at IS NULL
        AND party_type<>'internal_department' AND (user_id=$1 OR id=$2)
        ORDER BY CASE WHEN notes=$3 THEN 1 ELSE 0 END,created_at,id`,
        [
          employee.user_id,
          employee.party_id,
          'Payment account for employee ' + employee.id,
        ],
      );
      if (!candidates.length) continue;
      if (
        candidates.some(
          (party) => party.user_id && party.user_id !== employee.user_id,
        )
      )
        throw new Error('Employee account identity conflict: ' + employee.id);
      const target = candidates[0];
      const otherOwners = await queryRunner.query(
        'SELECT id FROM employees WHERE party_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR id<>$2)',
        [candidates.map((party: any) => party.id), employee.id],
      );
      if (otherOwners.length)
        throw new Error(
          'Employee account belongs to another payroll record: ' + employee.id,
        );
      for (const source of candidates.slice(1)) {
        await queryRunner.query(
          `INSERT INTO party_departments(party_id,department_id)
          SELECT $1,department_id FROM party_departments WHERE party_id=$2 ON CONFLICT DO NOTHING`,
          [target.id, source.id],
        );
        await queryRunner.query(
          'DELETE FROM party_departments WHERE party_id=$1',
          [source.id],
        );
        for (const reference of references) {
          const table = reference.table_name.replaceAll('"', '""');
          const column = reference.column_name.replaceAll('"', '""');
          await queryRunner.query(
            'UPDATE "' +
              table +
              '" SET "' +
              column +
              '"=$1 WHERE "' +
              column +
              '"=$2',
            [target.id, source.id],
          );
        }
        await queryRunner.query(
          'UPDATE parties SET opening_balance=opening_balance+$1 WHERE id=$2',
          [source.opening_balance, target.id],
        );
        await queryRunner.query(
          `UPDATE parties SET deleted_at=NOW(),user_id=NULL,
          notes=COALESCE(notes,'') || $1 WHERE id=$2`,
          [
            '; merged into employee account ' +
              target.id +
              ' for registered user ' +
              employee.user_id,
            source.id,
          ],
        );
      }
      await queryRunner.query('UPDATE employees SET party_id=$1 WHERE id=$2', [
        target.id,
        employee.id,
      ]);
      await queryRunner.query(
        `UPDATE parties SET user_id=$1,party_type='employee',name=$2 WHERE id=$3`,
        [employee.user_id, employee.full_name.slice(0, 150), target.id],
      );
      if (employee.department_id)
        await queryRunner.query(
          `INSERT INTO party_departments(party_id,department_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,
          [target.id, employee.department_id],
        );
    }
    await queryRunner.query(employeeLedgerLinkSql, [null]);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS parties_employee_user_unique ON parties(user_id)
      WHERE user_id IS NOT NULL AND party_type='employee' AND deleted_at IS NULL`);
  }
  async down(): Promise<void> {
    throw new Error(
      'Employee identity consolidation preserves transactions and cannot be automatically split back into duplicate accounts. Restore a pre-migration backup to undo this repair.',
    );
  }
}
