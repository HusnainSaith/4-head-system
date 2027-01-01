import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDepartmentNetProfitAccounts1791700000000
  implements MigrationInterface
{
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS parties_department_net_profit_unique
        ON parties(linked_department_id)
        WHERE linked_department_id IS NOT NULL
          AND party_type = 'department_net_profit'
          AND deleted_at IS NULL
    `);

    await queryRunner.query(`
      INSERT INTO parties (
        id, party_type, name, linked_department_id, primary_department_id,
        opening_balance, notes
      )
      SELECT gen_random_uuid(), 'department_net_profit',
             LEFT(d.name || ' Net Profit', 150), d.id, d.id,
             0, 'System-managed net profit settlement account for department ' || d.id::text
        FROM departments d
       WHERE NOT EXISTS (
         SELECT 1 FROM parties p
          WHERE p.party_type = 'department_net_profit'
            AND p.linked_department_id = d.id
            AND p.deleted_at IS NULL
       )
    `);

    await queryRunner.query(`
      INSERT INTO party_departments(party_id, department_id)
      SELECT p.id, p.linked_department_id
        FROM parties p
       WHERE p.party_type = 'department_net_profit'
         AND p.linked_department_id IS NOT NULL
         AND p.deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM party_departments pd
            WHERE pd.party_id = p.id
              AND pd.department_id = p.linked_department_id
         )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM party_departments pd
       USING parties p
       WHERE pd.party_id = p.id
         AND p.party_type = 'department_net_profit'
         AND p.notes LIKE 'System-managed net profit settlement account for department %'
         AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.party_id = p.id)
         AND NOT EXISTS (
           SELECT 1 FROM party_settlements s
            WHERE s.payable_party_id = p.id OR s.receivable_party_id = p.id
         )
    `);
    await queryRunner.query(`
      DELETE FROM parties p
       WHERE p.party_type = 'department_net_profit'
         AND p.notes LIKE 'System-managed net profit settlement account for department %'
         AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.party_id = p.id)
         AND NOT EXISTS (
           SELECT 1 FROM party_settlements s
            WHERE s.payable_party_id = p.id OR s.receivable_party_id = p.id
         )
    `);
    await queryRunner.query(
      'DROP INDEX IF EXISTS parties_department_net_profit_unique',
    );
  }
}
