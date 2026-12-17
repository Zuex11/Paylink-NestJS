import { Money } from '../shared/money/money';
import {
  BillerGateway,
  PayAnswer,
  SettlementLine,
  StatusAnswer,
} from './biller-gateway';

/**
 * Decorator pattern: wraps ANY gateway and adds the biller timeout (PAY-05,
 * B5) without changing the adapters. Every biller gets the same rule, and
 * a new biller gets it for free.
 * - inquiry: no answer in time -> BILLER_TIMEOUT (US-21)
 * - payment: no answer in time -> "timeout", and the late answer (if it
 *   ever comes) is handed back so it can still resolve the payment (#27)
 * - re-query: no answer in time -> NO_ANSWER
 */
export class TimeoutGateway implements BillerGateway {
  constructor(
    private readonly inner: BillerGateway,
    private readonly timeoutMs: number,
  ) {}

  async inquire(account: string): Promise<Money | null> {
    const result = await race(this.inner.inquire(account), this.timeoutMs);
    if (result.timedOut) {
      throw new Error(
        'BILLER_TIMEOUT: The biller is not responding. Please try again later.',
      );
    }
    return result.value;
  }

  async pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer> {
    const call = this.inner.pay(req);
    const result = await race(call, this.timeoutMs);
    return result.timedOut ? { kind: 'timeout', late: call } : result.value;
  }

  async status(reference: string): Promise<StatusAnswer> {
    const result = await race(this.inner.status(reference), this.timeoutMs);
    return result.timedOut ? 'NO_ANSWER' : result.value;
  }

  /** A daily batch file, not a live call: no timeout. */
  settlement(date: string): Promise<SettlementLine[]> {
    return this.inner.settlement(date);
  }
}

async function race<T>(
  work: Promise<T>,
  ms: number,
): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([
      work.then((value) => ({ timedOut: false as const, value })),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
