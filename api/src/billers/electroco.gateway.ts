import { Logger } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Money } from '../shared/money/money';
import {
  BillerGateway,
  PayAnswer,
  refusal,
  StatusAnswer,
  SettlementLine,
} from './biller-gateway';

/** ElectroCo's error codes and what the customer is told (PAY-04, ECV2-04/05). */
const KNOWN_CODES: Record<string, string> = {
  E101: 'The electricity account is closed.',
  E401: "ElectroCo could not verify PayLink's request.",
};

/** ECV2-05: v2 re-query states in PayLink's words. */
const STATES: Record<string, StatusAnswer> = {
  ACCEPTED: 'PAID',
  DECLINED: 'REFUSED',
  UNKNOWN_REF: 'NOT_FOUND',
};

/**
 * ECV2-02: Money -> whole piasters as a string of digits, by moving the
 * decimal point in the text ("350.00" -> "35000", "0.05" -> "5"), never
 * through a floating-point number.
 */
export function toPiasters(amount: Money): string {
  if (amount.isNegative()) {
    throw new Error('INVALID_AMOUNT: a payment amount cannot be negative.');
  }
  return amount
    .toString()
    .replace('.', '')
    .replace(/^0+(?=\d)/, '');
}

/**
 * ECV2-02: whole piasters from ElectroCo -> Money ("35000" -> 350.00).
 * Anything but a string of digits is a bad answer, not an amount.
 */
export function fromPiasters(raw: unknown): Money {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new Error(
      `ELECTROCO_BAD_ANSWER: ${JSON.stringify(raw)} is not a piaster amount.`,
    );
  }
  const digits = raw.padStart(3, '0');
  return Money.of(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
}

/**
 * Adapter for ElectroCo API v2 (the Phase 2 change request): REST/JSON,
 * snake_case field names, amounts in piasters, and every request signed
 * with the shared secret (ECV2-03). Only this class knows any of that; the
 * rest of PayLink still sees BillerGateway and Money.
 */
export class ElectroCoGateway implements BillerGateway {
  private readonly logger = new Logger('ElectroCo');

  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {
    if (!secret) {
      throw new Error(
        'BILLER_NOT_CONFIGURED: ELECTROCO_SECRET is not set (ElectroCo v2 signs every request).',
      );
    }
  }

  async inquire(meter: string, signal?: AbortSignal): Promise<Money> {
    const res = await this.send(
      'GET',
      `/electroco/v2/bills/${encodeURIComponent(meter)}`,
      '',
      signal,
    );
    if (res.status === 404) {
      throw new Error('BILL_NOT_FOUND: ElectroCo has no bill for this meter.');
    }
    const body = (await res.json()) as { due_piasters?: unknown };
    return fromPiasters(body.due_piasters);
  }

  async pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer> {
    const res = await this.send(
      'POST',
      '/electroco/v2/payments',
      JSON.stringify({
        client_ref: req.reference,
        meter_id: req.account,
        amount_piasters: toPiasters(req.amount),
      }),
    );
    const body = (await res.json()) as {
      result?: string;
      error?: { code?: string };
    };
    if (body.result === 'ACCEPTED') {
      return { kind: 'confirmed' };
    }
    const answer = refusal(body.error?.code ?? 'UNKNOWN', KNOWN_CODES);
    if (answer.unknown) {
      this.logger.warn(
        `unknown error code ${answer.code} for ${req.reference}`,
      );
    }
    return { kind: 'refused', code: answer.code, reason: answer.reason };
  }

  async status(reference: string, signal?: AbortSignal): Promise<StatusAnswer> {
    const res = await this.send(
      'GET',
      `/electroco/v2/payments/${encodeURIComponent(reference)}`,
      '',
      signal,
    );
    const body = (await res.json()) as { state?: string };
    const state = STATES[body.state ?? ''];
    if (!state) {
      throw new Error(
        `ELECTROCO_BAD_ANSWER: unexpected re-query state ${body.state}.`,
      );
    }
    return state;
  }

  async settlement(date: string): Promise<SettlementLine[]> {
    const res = await this.send(
      'GET',
      `/electroco/v2/settlement?date=${encodeURIComponent(date)}`,
    );
    return (await res.text())
      .split('\n')
      .slice(1)
      .map((row) => row.trim())
      .filter((row) => row.length > 0)
      .map((row) => {
        const [reference, piasters] = row.split(',');
        return { reference, amount: fromPiasters(piasters) };
      });
  }

  /**
   * ECV2-03: signs METHOD \n PATH_AND_QUERY \n TIMESTAMP \n BODY with
   * HMAC-SHA256 and sends the timestamp and signature as headers.
   */
  private send(
    method: 'GET' | 'POST',
    path: string,
    body = '',
    signal?: AbortSignal,
  ) {
    const timestamp = String(this.now());
    const signature = createHmac('sha256', this.secret)
      .update(`${method}\n${path}\n${timestamp}\n${body}`)
      .digest('hex');
    return fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        'x-electroco-timestamp': timestamp,
        'x-electroco-signature': signature,
      },
      body: body || undefined,
      signal,
    });
  }
}
