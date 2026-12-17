import { MigrationInterface, QueryRunner } from 'typeorm';

export class RequerySchedule1797600000005 implements MigrationInterface {
  name = 'RequerySchedule1797600000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payments" ADD "requery_delays_minutes" integer array`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD "unknown_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "unknown_at"`);
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN "requery_delays_minutes"`,
    );
  }
}
