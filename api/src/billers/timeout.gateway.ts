import { Logger } from '@nestjs/common';
import { Money } from '../shared/money/money';
import {
  BillerGateway,
  PayAnswer,
  SettlementLine,
  StatusAnswer,
} from './biller-gateway';

const NOT_RESPONDING =
  'BILLER_TIMEOUT: The biller is not responding. Please try again later.';
/** Our own errors start with a code; a network or format error does not. */
const CODED = /^[A-Z][A-Z0-9_]+(:|$)/;

/**
 * Decorator pattern: wraps ANY gateway and adds the biller timeout (PAY-05,
 * B5) without changing the adapters. Every biller gets the same rule, and
 * a new biller gets it for free.
 * - inquiry: no answer in time -> BILLER_TIMEOUT (US-21), request cancelled;
 *   the same when the biller cannot be reached at all
 * - payment: no answer in time -> "timeout", and the late answer (if it
 *   ever comes) is handed back so it can still resolve the payment (#27)
 * - re-query: no answer in time -> NO_ANSWER, request cancelled
 */
export class TimeoutGateway implements BillerGateway {
  private readonly logger = new Logger('BillerGateway');

  constructor(
    private readonly inner: BillerGateway,
    private readonly timeoutMs: number,
  ) {}

  async inquire(account: string): Promise<Money | null> {
    const cancel = new AbortController();
    const result = await race(
      this.inner.inquire(account, cancel.signal),
      this.timeoutMs,
    ).catch((error) => this.unreachable(error));
    if (result.timedOut) {
      cancel.abort();
      throw new Error(NOT_RESPONDING);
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
    const cancel = new AbortController();
    const result = await race(
      this.inner.status(reference, cancel.signal),
      this.timeoutMs,
    );
    if (result.timedOut) {
      cancel.abort();
      return 'NO_ANSWER';
    }
    return result.value;
  }

  /** A daily batch file, not a live call: no timeout. */
  settlement(date: string): Promise<SettlementLine[]> {
    return this.inner
      .settlement(date)
      .catch((error) => this.unreachable(error));
  }

  private unreachable(error: unknown): never {
    if (error instanceof Error && CODED.test(error.message)) {
      throw error;
    }
    this.logger.warn(`biller not reachable: ${String(error)}`);
    throw new Error(NOT_RESPONDING);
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
