import { MigrationInterface, QueryRunner } from 'typeorm';

export class AccountOtp1797600000002 implements MigrationInterface {
  name = 'AccountOtp1797600000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_accounts" ADD "otp_hash" character varying`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_accounts" DROP COLUMN "otp_hash"`,
    );
  }
}
