import { MigrationInterface, QueryRunner } from 'typeorm';

export class NotificationDetails1797600000006 implements MigrationInterface {
  name = 'NotificationDetails1797600000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "notifications" ADD "message" text`);
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "reference" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "retry_delays_seconds" integer array`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD "first_failed_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "first_failed_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "retry_delays_seconds"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "reference"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "message"`,
    );
  }
}
