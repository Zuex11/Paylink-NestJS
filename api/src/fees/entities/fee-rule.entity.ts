import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { CATEGORIES } from '../../catalog/entities/biller.entity';
import { moneyColumn, oneOf } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';

export const RULE_TYPES = ['FIXED', 'PERCENTAGE', 'TIERED'] as const;

/**
 * fee_rules: one fee rule per bill category (FEE-01 to FEE-03). Which
 * columns are used depends on rule_type. The rate stays a string because
 * Money.multiply takes the rate as a string.
 */
@Entity('fee_rules')
@Check(oneOf('category', CATEGORIES))
@Check(oneOf('rule_type', RULE_TYPES))
export class FeeRuleEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', unique: true })
  category!: (typeof CATEGORIES)[number];

  @Column({ name: 'rule_type', type: 'varchar' })
  ruleType!: (typeof RULE_TYPES)[number];

  /** FIXED: the fee, e.g. 2.50. */
  @Column(moneyColumn({ nullable: true }))
  fee!: Money | null;

  /** PERCENTAGE: e.g. "0.0150" for 1.5%. */
  @Column({ type: 'numeric', precision: 7, scale: 4, nullable: true })
  rate!: string | null;

  /** PERCENTAGE: e.g. 1.00. */
  @Column(moneyColumn({ name: 'minimum_fee', nullable: true }))
  minimumFee!: Money | null;

  /** TIERED: e.g. 200.00, with "up to" and "above" fees. */
  @Column(moneyColumn({ nullable: true }))
  threshold!: Money | null;

  @Column(moneyColumn({ name: 'fee_up_to_threshold', nullable: true }))
  feeUpToThreshold!: Money | null;

  @Column(moneyColumn({ name: 'fee_above_threshold', nullable: true }))
  feeAboveThreshold!: Money | null;
}
