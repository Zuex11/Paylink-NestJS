import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * IDEM-07: an idempotency key is forgotten after 24 hours and may then
 * start a new payment or top-up, so (sender_id, idempotency_key) cannot be
 * UNIQUE. Repeats within 24 hours are caught by PaymentsService under a
 * lock on the sender; an index keeps that lookup fast. Also adds
 * payments.reason_code next to the reason message.
 */
export class IdempotencyKeyWindow1797600000001 implements MigrationInterface {
  name = 'IdempotencyKeyWindow1797600000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "UQ_payments_sender_key"`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" DROP CONSTRAINT "UQ_top_ups_sender_key"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD "reason_code" character varying`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payments_sender_key" ON "payments" ("sender_id", "idempotency_key") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_top_ups_sender_key" ON "top_ups" ("sender_id", "idempotency_key") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_top_ups_sender_key"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_payments_sender_key"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "reason_code"`);
    await queryRunner.query(
      `ALTER TABLE "top_ups" ADD CONSTRAINT "UQ_top_ups_sender_key" UNIQUE ("idempotency_key", "sender_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "UQ_payments_sender_key" UNIQUE ("idempotency_key", "sender_id")`,
    );
  }
}
