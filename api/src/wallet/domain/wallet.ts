import { Money } from '../../shared/money/money';

/** Wallet kinds from the ER diagram (`wallets.kind`). */
export type WalletKind =
  'CUSTOMER' | 'AGENT_FLOAT' | 'FEE_INCOME' | 'BILLER_PAYABLE';

/**
 * AVAILABLE: money the owner can spend.
 * HELD: money set aside for a payment in progress.
 * OWED: money the owner owes PayLink after a correction (WAL-07).
 */
export type Bucket = 'AVAILABLE' | 'HELD' | 'OWED';

export type EntryType =
  | 'TOPUP'
  | 'HOLD'
  | 'RELEASE'
  | 'CHARGE'
  | 'FEE'
  | 'COMMISSION'
  | 'REFUND'
  | 'REVERSAL';

/**
 * One row of `ledger_entries`, before it is saved. The id, timestamp and
 * actor are added when it is written to the database.
 * `amount` is signed: + adds to the bucket, - takes from it.
 */
export interface LedgerEntry {
  readonly bucket: Bucket;
  readonly amount: Money;
  readonly type: EntryType;
  readonly transactionRef: string;
  readonly reason: string;
}

/**
 * A wallet (or agent float, fee income, biller payable account) as the sum
 * of its ledger entries (WAL-01). There is no balance field to overwrite.
 *
 * The operations only *decide* which entries to write and refuse what
 * breaks a rule; they never change this object. The caller saves the
 * entries (in one transaction, under the wallet lock: WAL-02, WAL-03) and
 * calls `apply` to get the wallet after them.
 */
export class Wallet {
  private constructor(
    readonly kind: WalletKind,
    private readonly ledger: readonly LedgerEntry[],
  ) {}

  static open(kind: WalletKind): Wallet {
    return new Wallet(kind, Object.freeze([]));
  }

  /** Rebuilds a wallet from entries read from the database. */
  static fromEntries(
    kind: WalletKind,
    entries: readonly LedgerEntry[],
  ): Wallet {
    return new Wallet(kind, Object.freeze([...entries]));
  }

  /**
   * Rebuilds a wallet from the per-bucket sums the database computes
   * (SUM of ledger_entries), so a busy wallet is not loaded entry by entry.
   * Each bucket becomes one summary entry; the rules work the same.
   */
  static withBalances(
    kind: WalletKind,
    balances: { available: Money; held: Money; owed: Money },
  ): Wallet {
    const summary = (bucket: Bucket, amount: Money): LedgerEntry =>
      entry(bucket, amount, 'TOPUP', 'BALANCE', 'sum of saved entries');
    return Wallet.fromEntries(kind, [
      summary('AVAILABLE', balances.available),
      summary('HELD', balances.held),
      summary('OWED', balances.owed),
    ]);
  }

  /** The wallet after the given entries: a new object, this one is unchanged. */
  apply(entries: readonly LedgerEntry[]): Wallet {
    return Wallet.fromEntries(this.kind, [...this.ledger, ...entries]);
  }

  entries(): readonly LedgerEntry[] {
    return this.ledger;
  }

  available(): Money {
    return this.sum('AVAILABLE');
  }

  held(): Money {
    return this.sum('HELD');
  }

  owed(): Money {
    return this.sum('OWED');
  }

  /**
   * Money coming in: a card or agent cash top-up (WAL-02). Any amount owed
   * is paid first, with its own entry; only the rest goes to available
   * (WAL-07).
   */
  topUp(amount: Money, ref: string, reason: string): LedgerEntry[] {
    requirePositive(amount);
    const owed = this.owed();
    const toOwed = amount.lessThan(owed) ? amount : owed;
    const toAvailable = amount.subtract(toOwed);
    const entries: LedgerEntry[] = [];
    if (!toOwed.isZero()) {
      entries.push(
        entry('OWED', zeroMinus(toOwed), 'TOPUP', ref, 'pays amount owed'),
      );
    }
    if (!toAvailable.isZero()) {
      entries.push(entry('AVAILABLE', toAvailable, 'TOPUP', ref, reason));
    }
    return entries;
  }

  /**
   * Sets the payment total aside (PAY-02). Available must cover it
   * (`>=`, so an exact balance is enough); otherwise INSUFFICIENT_FUNDS and
   * no entry (WAL-03). Works the same for an agent paying from the float.
   */
  hold(total: Money, ref: string): LedgerEntry[] {
    requirePositive(total);
    if (this.available().lessThan(total)) {
      throw new Error('INSUFFICIENT_FUNDS');
    }
    return [
      entry('AVAILABLE', zeroMinus(total), 'HOLD', ref, 'payment hold'),
      entry('HELD', total, 'HOLD', ref, 'payment hold'),
    ];
  }

  /** The biller confirmed: the hold becomes a final charge (PAY-03). */
  charge(total: Money, ref: string): LedgerEntry[] {
    this.requireHeld(total);
    return [entry('HELD', zeroMinus(total), 'CHARGE', ref, 'payment charged')];
  }

  /** The biller refused: the hold goes back to available (PAY-04). */
  release(total: Money, ref: string): LedgerEntry[] {
    this.requireHeld(total);
    return [
      entry('HELD', zeroMinus(total), 'RELEASE', ref, 'payment refunded'),
      entry('AVAILABLE', total, 'RELEASE', ref, 'payment refunded'),
    ];
  }

  /** Fee income, agent commission or money owed to a biller (PAY-03). */
  credit(
    amount: Money,
    type: 'FEE' | 'COMMISSION' | 'CHARGE',
    ref: string,
    reason: string,
  ): LedgerEntry[] {
    requirePositive(amount);
    return [entry('AVAILABLE', amount, type, ref, reason)];
  }

  /**
   * The agent's side of a cash top-up (WAL-04). The customer's side is
   * `topUp` with the same reference, saved in the same transaction.
   */
  debitForCashTopUp(amount: Money, ref: string): LedgerEntry[] {
    if (this.kind !== 'AGENT_FLOAT') {
      throw new Error('NOT_AN_AGENT_FLOAT');
    }
    requirePositive(amount);
    if (this.available().lessThan(amount)) {
      throw new Error('INSUFFICIENT_AGENT_FLOAT');
    }
    return [
      entry('AVAILABLE', zeroMinus(amount), 'TOPUP', ref, 'agent cash top-up'),
    ];
  }

  /**
   * A support correction that reverses `amount` (WAL-02, WAL-07). A reason
   * is required. Available never goes below 0.00: what it cannot cover is
   * recorded as an amount owed. Checking that the caller is a support
   * employee and writing the audit record happen in the service.
   */
  correct(amount: Money, ref: string, reason: string): LedgerEntry[] {
    if (reason.trim() === '') {
      throw new Error('REASON_REQUIRED');
    }
    requirePositive(amount);
    const available = this.available();
    const fromAvailable = amount.lessThan(available) ? amount : available;
    const owed = amount.subtract(fromAvailable);
    const entries: LedgerEntry[] = [];
    if (!fromAvailable.isZero()) {
      entries.push(
        entry('AVAILABLE', zeroMinus(fromAvailable), 'REVERSAL', ref, reason),
      );
    }
    if (!owed.isZero()) {
      entries.push(entry('OWED', owed, 'REVERSAL', ref, reason));
    }
    return entries;
  }

  private requireHeld(total: Money): void {
    requirePositive(total);
    if (this.held().lessThan(total)) {
      throw new Error('HELD_TOO_LOW');
    }
  }

  private sum(bucket: Bucket): Money {
    return this.ledger
      .filter((e) => e.bucket === bucket)
      .reduce((total, e) => total.add(e.amount), Money.zero());
  }
}

function entry(
  bucket: Bucket,
  amount: Money,
  type: EntryType,
  transactionRef: string,
  reason: string,
): LedgerEntry {
  return { bucket, amount, type, transactionRef, reason };
}

function zeroMinus(amount: Money): Money {
  return Money.zero().subtract(amount);
}

function requirePositive(amount: Money): void {
  if (amount.isZero() || amount.isNegative()) {
    throw new Error(`INVALID_AMOUNT: ${amount.toString()} must be above 0.00`);
  }
}
