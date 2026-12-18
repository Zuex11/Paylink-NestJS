import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The event outbox (ADR 0002), and the two unique indexes that make a
 * redelivered event harmless: one notification per event, reference and
 * channel (NOT-05), one conflicting-callback flag per payment (CB-05).
 */
export class EventOutbox1797600000007 implements MigrationInterface {
  name = 'EventOutbox1797600000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "outbox_events" ("id" uuid NOT NULL, "seq" BIGSERIAL NOT NULL, "type" character varying NOT NULL, "payload" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(), "published_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_outbox_events" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_outbox_waiting" ON "outbox_events" ("seq") WHERE published_at IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_notification_once" ON "notifications" ("event", "reference", "channel")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_conflict_once" ON "reconciliation_differences" ("payment_id") WHERE type = 'CONFLICTING_CALLBACK'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_conflict_once"`);
    await queryRunner.query(`DROP INDEX "UQ_notification_once"`);
    await queryRunner.query(`DROP TABLE "outbox_events"`);
  }
}
