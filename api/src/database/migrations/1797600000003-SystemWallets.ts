import { MigrationInterface, QueryRunner } from 'typeorm';

/** PayLink's own fee income wallet (PAY-03: the fee is credited to it). */
export class SystemWallets1797600000003 implements MigrationInterface {
  name = 'SystemWallets1797600000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`INSERT INTO wallets (kind) VALUES ('FEE_INCOME')`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM wallets WHERE kind = 'FEE_INCOME'`);
  }
}
