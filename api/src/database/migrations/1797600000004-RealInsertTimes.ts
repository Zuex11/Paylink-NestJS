import { MigrationInterface, QueryRunner } from 'typeorm';

export class RealInsertTimes1797600000004 implements MigrationInterface {
  name = 'RealInsertTimes1797600000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_state_changes" ALTER COLUMN "at" SET DEFAULT clock_timestamp()`,
    );
    await queryRunner.query(
      `ALTER TABLE "ledger_entries" ALTER COLUMN "created_at" SET DEFAULT clock_timestamp()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ledger_entries" ALTER COLUMN "created_at" SET DEFAULT now()`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_state_changes" ALTER COLUMN "at" SET DEFAULT now()`,
    );
  }
}
