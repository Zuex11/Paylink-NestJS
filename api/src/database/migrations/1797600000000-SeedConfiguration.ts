import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The current business values (CLAUDE.md "Fixed business rules", decision
 * A2 for top-ups). The code never hard-codes them: it reads these rows,
 * and an admin can change them later (US-45).
 */
export class SeedConfiguration1797600000000 implements MigrationInterface {
  name = 'SeedConfiguration1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO fee_rules (category, rule_type, fee, rate, minimum_fee, threshold, fee_up_to_threshold, fee_above_threshold) VALUES
        ('ELECTRICITY', 'FIXED',      2.50, NULL,   NULL, NULL,   NULL, NULL),
        ('WATER',       'FIXED',      2.50, NULL,   NULL, NULL,   NULL, NULL),
        ('MOBILE',      'PERCENTAGE', NULL, 0.0150, 1.00, NULL,   NULL, NULL),
        ('INTERNET',    'TIERED',     NULL, NULL,   NULL, 200.00, 2.00, 4.00)`);
    await queryRunner.query(`
      INSERT INTO business_settings (
        id, min_payment, max_payment, daily_limit_basic, daily_limit_verified,
        min_top_up, max_top_up, velocity_max_attempts, velocity_window_seconds,
        velocity_block_minutes, commission_rate, biller_timeout_seconds
      ) VALUES (1, 5.00, 10000.00, 5000.00, 30000.00, 5.00, 70000.00, 5, 60, 10, 0.4000, 10)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM business_settings WHERE id = 1`);
    await queryRunner.query(`DELETE FROM fee_rules`);
  }
}
