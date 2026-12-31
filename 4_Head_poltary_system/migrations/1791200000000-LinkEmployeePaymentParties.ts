import { MigrationInterface, QueryRunner } from 'typeorm';
export class LinkEmployeePaymentParties1791200000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE employees ADD COLUMN party_id uuid REFERENCES parties(id) ON DELETE RESTRICT',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX employees_payment_party_unique ON employees(party_id) WHERE party_id IS NOT NULL',
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE employees DROP COLUMN party_id');
  }
}
