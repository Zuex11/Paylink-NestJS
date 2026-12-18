import { Money } from '../shared/money/money';

/** What a biller answered to a payment, in PayLink's own terms. */
export type PayAnswer =
  | { kind: 'confirmed' }
  | { kind: 'refused'; code: string; reason: string }
  /** Asynchronous billers (TopUpNet): the result comes later by callback. */
  | { kind: 'accepted' }
  /** No answer in time (PAY-05); `late` is the answer if it ever comes. */
  | { kind: 'timeout'; late: Promise<PayAnswer> };

/** A re-query answer (PAY-05). */
export type StatusAnswer =
  'PAID' | 'REFUSED' | 'NOT_FOUND' | 'PENDING' | 'NO_ANSWER';

/**
 * Adapter pattern: the one interface Payments uses for every biller.
 * ElectroCo speaks JSON, AquaCo XML and TopUpNet answers by callback; each
 * adapter translates its biller's format to and from this interface, so
 * Payments never knows which biller it is talking to (US-33, NFR-4).
 */
export interface BillerGateway {
  /**
   * The bill amount for the account, or null for billers without bills.
   * Throws BILL_NOT_FOUND. Aborting `signal` cancels the request.
   */
  inquire(account: string, signal?: AbortSignal): Promise<Money | null>;
  /** Takes no signal on purpose: a late answer still resolves the payment. */
  pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer>;
  status(reference: string, signal?: AbortSignal): Promise<StatusAnswer>;
  /** The biller's settlement file for a Cairo day (REC-01): what it received. */
  settlement(date: string): Promise<SettlementLine[]>;
}

export interface SettlementLine {
  reference: string;
  amount: Money;
}

/** Reads a settlement CSV: "reference,amount,date" with a header line. */
export function parseSettlementCsv(csv: string): SettlementLine[] {
  return csv
    .split('\n')
    .slice(1)
    .map((row) => row.trim())
    .filter((row) => row.length > 0)
    .map((row) => {
      const [reference, amount] = row.split(',');
      return { reference, amount: Money.of(amount) };
    });
}

/**
 * PAY-04: a known error code gets its clear reason; an unknown one gets the
 * generic reason with the code, and the caller logs it.
 */
export function refusal(
  code: string,
  known: Record<string, string>,
): { kind: 'refused'; code: string; reason: string; unknown: boolean } {
  const reason = known[code];
  return reason
    ? { kind: 'refused', code, reason, unknown: false }
    : {
        kind: 'refused',
        code,
        reason: `Biller refused the payment (code ${code})`,
        unknown: true,
      };
}
