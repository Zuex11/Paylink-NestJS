import { Money } from '../../shared/money/money';

/**
 * Strategy pattern. There are several interchangeable ways to compute a
 * fee, and which one applies is chosen at run time from configuration
 * (fee_rules.rule_type). The caller only ever sees FeeStrategy.feeFor, so
 * adding a new fee type means adding one class here and one case in
 * strategyFor, without touching Payments.
 */
export interface FeeStrategy {
  feeFor(amount: Money): Money;
}

/** The values of one fee_rules row (FeeRuleEntity has this shape). */
export interface FeeRuleValues {
  ruleType: 'FIXED' | 'PERCENTAGE' | 'TIERED';
  fee: Money | null;
  rate: string | null;
  minimumFee: Money | null;
  threshold: Money | null;
  feeUpToThreshold: Money | null;
  feeAboveThreshold: Money | null;
}

/** FEE-01: the same fee whatever the amount (electricity, water). */
export class FixedFee implements FeeStrategy {
  constructor(private readonly fee: Money) {}

  feeFor(): Money {
    return this.fee;
  }
}

/**
 * FEE-02, FEE-04: a percentage of the amount, rounded half up to 0.01 by
 * Money.multiply, with a minimum (mobile top-up: 1.5%, at least 1.00).
 */
export class PercentageFee implements FeeStrategy {
  constructor(
    private readonly rate: string,
    private readonly minimum: Money,
  ) {}

  feeFor(amount: Money): Money {
    const fee = amount.multiply(this.rate);
    return fee.lessThan(this.minimum) ? this.minimum : fee;
  }
}

/** FEE-03: one fee up to and including the threshold, another above it. */
export class TieredFee implements FeeStrategy {
  constructor(
    private readonly threshold: Money,
    private readonly upTo: Money,
    private readonly above: Money,
  ) {}

  feeFor(amount: Money): Money {
    return amount.lessThanOrEqual(this.threshold) ? this.upTo : this.above;
  }
}

/** Picks the strategy for a fee rule; refuses a rule missing its values. */
export function strategyFor(rule: FeeRuleValues): FeeStrategy {
  switch (rule.ruleType) {
    case 'FIXED':
      if (rule.fee) {
        return new FixedFee(rule.fee);
      }
      break;
    case 'PERCENTAGE':
      if (rule.rate && rule.minimumFee) {
        return new PercentageFee(rule.rate, rule.minimumFee);
      }
      break;
    case 'TIERED':
      if (rule.threshold && rule.feeUpToThreshold && rule.feeAboveThreshold) {
        return new TieredFee(
          rule.threshold,
          rule.feeUpToThreshold,
          rule.feeAboveThreshold,
        );
      }
      break;
  }
  throw new Error(`INVALID_FEE_RULE: ${rule.ruleType} is missing a value`);
}
