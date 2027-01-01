import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDepartmentNetProfitPartyType1791600000000
  implements MigrationInterface
{
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."parties_party_type_enum"
       ADD VALUE IF NOT EXISTS 'department_net_profit'`,
    );
  }

  // PostgreSQL enum values cannot be removed safely once rows may use them.
  async down(): Promise<void> {}
}
