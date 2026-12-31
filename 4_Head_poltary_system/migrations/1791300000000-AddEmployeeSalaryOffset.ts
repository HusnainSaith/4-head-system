import { MigrationInterface, QueryRunner } from 'typeorm';
export class AddEmployeeSalaryOffset1791300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE salary_runs ADD COLUMN party_offset_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (party_offset_amount >= 0)',
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE salary_runs DROP COLUMN party_offset_amount',
    );
  }
}
