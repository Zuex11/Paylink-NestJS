import { Money } from '../shared/money/money';
import {
  BillerGateway,
  parseSettlementCsv,
  SettlementLine,
  PayAnswer,
  StatusAnswer,
} from './biller-gateway';

/** TopUpNet's error codes and what the customer is told (PAY-04). */
export const TOPUPNET_CODES: Record<string, string> = {
  T05: 'This mobile number cannot be topped up.',
};

/**
 * Adapter for TopUpNet: asynchronous. It accepts the top-up at once (202)
 * and sends the result later to our callback URL (US-32, CB rules). There
 * is no bill to inquire: the customer enters the amount (B4).
 */
export class TopUpNetGateway implements BillerGateway {
  constructor(
    private readonly baseUrl: string,
    private readonly callbackUrl: string,
  ) {}

  inquire(): Promise<null> {
    return Promise.resolve(null);
  }

  async pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer> {
    const res = await fetch(`${this.baseUrl}/topupnet/topups`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: req.reference,
        mobileNumber: req.account,
        amount: req.amount.toString(),
        callbackUrl: this.callbackUrl,
      }),
    });
    return res.status === 202
      ? { kind: 'accepted' }
      : {
          kind: 'refused',
          code: `HTTP_${res.status}`,
          reason: `Biller refused the payment (code HTTP_${res.status})`,
        };
  }

  async status(reference: string, signal?: AbortSignal): Promise<StatusAnswer> {
    const res = await fetch(
      `${this.baseUrl}/topupnet/topups/${encodeURIComponent(reference)}`,
      { signal },
    );
    const body = (await res.json()) as { status: string };
    return body.status === 'PAID'
      ? 'PAID'
      : body.status === 'FAILED'
        ? 'REFUSED'
        : body.status === 'NOT_FOUND'
          ? 'NOT_FOUND'
          : 'PENDING';
  }

  async settlement(date: string): Promise<SettlementLine[]> {
    const res = await fetch(
      `${this.baseUrl}/topupnet/settlement?date=${encodeURIComponent(date)}`,
    );
    return parseSettlementCsv(await res.text());
  }
}
