import { Logger } from '@nestjs/common';
import { Money } from '../shared/money/money';
import {
  BillerGateway,
  PayAnswer,
  refusal,
  StatusAnswer,
  parseSettlementCsv,
  SettlementLine,
} from './biller-gateway';

/** ElectroCo's error codes and what the customer is told (PAY-04). */
const KNOWN_CODES: Record<string, string> = {
  E101: 'The electricity account is closed.',
};

/** Adapter for ElectroCo: REST/JSON, amounts as strings in pounds. */
export class ElectroCoGateway implements BillerGateway {
  private readonly logger = new Logger('ElectroCo');

  constructor(private readonly baseUrl: string) {}

  async inquire(meter: string): Promise<Money> {
    const res = await fetch(
      `${this.baseUrl}/electroco/bills/${encodeURIComponent(meter)}`,
    );
    if (res.status === 404) {
      throw new Error('BILL_NOT_FOUND: ElectroCo has no bill for this meter.');
    }
    const body = (await res.json()) as { amountDue: string };
    return Money.of(body.amountDue);
  }

  async pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer> {
    const res = await fetch(`${this.baseUrl}/electroco/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: req.reference,
        meterNumber: req.account,
        amount: req.amount.toString(),
      }),
    });
    const body = (await res.json()) as { status: string; errorCode?: string };
    if (body.status === 'PAID') {
      return { kind: 'confirmed' };
    }
    const answer = refusal(body.errorCode ?? 'UNKNOWN', KNOWN_CODES);
    if (answer.unknown) {
      this.logger.warn(
        `unknown error code ${answer.code} for ${req.reference}`,
      );
    }
    return { kind: 'refused', code: answer.code, reason: answer.reason };
  }

  async status(reference: string): Promise<StatusAnswer> {
    const res = await fetch(
      `${this.baseUrl}/electroco/payments/${encodeURIComponent(reference)}`,
    );
    const body = (await res.json()) as {
      status: 'PAID' | 'REFUSED' | 'NOT_FOUND';
    };
    return body.status;
  }

  async settlement(date: string): Promise<SettlementLine[]> {
    const res = await fetch(
      `${this.baseUrl}/electroco/settlement?date=${encodeURIComponent(date)}`,
    );
    return parseSettlementCsv(await res.text());
  }
}
