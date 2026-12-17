import Decimal from 'decimal.js';

/**
 * Our own copy of decimal.js with settings for money, so we never change the
 * library's global defaults for other code.
 * - precision 40: enough significant digits that no step of a calculation
 *   on a NUMERIC(14,2) amount is ever rounded early.
 * - ROUND_HALF_UP: FEE-04 (1.005 -> 1.01).
 */
const MoneyDecimal = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
});

/** An amount: optional minus, digits, then optionally a dot and 1 or 2 digits. */
const AMOUNT_PATTERN = /^-?\d+(\.\d{1,2})?$/;
/**
 * A rate such as "0.015" (1.5%) or "0.40" (40%). Same shape as the
 * fee_rules.rate column, NUMERIC(7,4): up to 3 digits before the dot and
 * up to 4 after. A longer rate would be rounded by Postgres when saved, and
 * with at most 4 decimals every product is exact before the final rounding.
 */
const RATE_PATTERN = /^\d{1,3}(\.\d{1,4})?$/;
/**
 * Longest amount text accepted: "-999999999999.99" is 16 characters; a few
 * more allow leading zeros. Anything longer is refused before parsing.
 */
const MAX_INPUT_LENGTH = 20;
/** The largest value Postgres NUMERIC(14,2) can store. */
const MAX_ABSOLUTE = new MoneyDecimal('999999999999.99');

/**
 * An amount of money in EGP with exactly 2 decimals.
 *
 * - Never built from a JS number: amounts arrive as strings (JSON, NUMERIC
 *   columns), so floating-point errors can never get in.
 * - Immutable: add, subtract and multiply return a new Money.
 * - Allows negative values (a debit ledger entry, a difference). Refusing a
 *   negative balance is the wallet's job, not this class's.
 */
export class Money {
  private constructor(private readonly value: Decimal) {}

  /** Parses "350", "2.5" or "352.50". Throws INVALID_AMOUNT otherwise. */
  static of(raw: string): Money {
    if (typeof raw === 'string' && raw.length > MAX_INPUT_LENGTH) {
      throw new Error('INVALID_AMOUNT: too long');
    }
    if (typeof raw !== 'string' || !AMOUNT_PATTERN.test(raw)) {
      throw new Error(`INVALID_AMOUNT: "${String(raw)}"`);
    }
    return Money.fromDecimal(new MoneyDecimal(raw));
  }

  static zero(): Money {
    return new Money(new MoneyDecimal(0));
  }

  /**
   * The single place every Money is checked: 2 decimals, in range, no -0.
   * Rounds first, then checks the size, because the rounded value is the
   * one that is stored.
   */
  private static fromDecimal(value: Decimal): Money {
    const rounded = value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (rounded.abs().greaterThan(MAX_ABSOLUTE)) {
      throw new Error('INVALID_AMOUNT: too large for NUMERIC(14,2)');
    }
    // Turn -0.00 into 0.00 so it prints and compares as plain zero.
    return new Money(rounded.isZero() ? new MoneyDecimal(0) : rounded);
  }

  add(other: Money): Money {
    return Money.fromDecimal(this.value.plus(other.value));
  }

  subtract(other: Money): Money {
    return Money.fromDecimal(this.value.minus(other.value));
  }

  /**
   * Multiplies by a rate given as a string ("0.015" = 1.5%) and rounds the
   * result half up to 0.01 EGP (FEE-04). Used for percentage fees and the
   * agent commission.
   */
  multiply(rate: string): Money {
    if (typeof rate !== 'string' || !RATE_PATTERN.test(rate)) {
      throw new Error('INVALID_RATE: use up to 3 digits and 4 decimals');
    }
    return Money.fromDecimal(this.value.times(new MoneyDecimal(rate)));
  }

  equals(other: Money): boolean {
    return this.value.equals(other.value);
  }

  lessThan(other: Money): boolean {
    return this.value.lessThan(other.value);
  }

  lessThanOrEqual(other: Money): boolean {
    return this.value.lessThanOrEqualTo(other.value);
  }

  greaterThan(other: Money): boolean {
    return this.value.greaterThan(other.value);
  }

  greaterThanOrEqual(other: Money): boolean {
    return this.value.greaterThanOrEqualTo(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isNegative(): boolean {
    return this.value.isNegative();
  }

  /** Always 2 decimals: "350.00". This is the form for JSON and NUMERIC. */
  toString(): string {
    return this.value.toFixed(2);
  }

  /** Called by JSON.stringify, so API responses send "352.50", not 352.5. */
  toJSON(): string {
    return this.toString();
  }
}
