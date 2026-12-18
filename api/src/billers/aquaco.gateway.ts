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

const KNOWN_CODES: Record<string, string> = {
  'AQ-01': 'The water account was not found.',
  'AQ-02': 'The amount is above the bill.',
};

/** Adapter for AquaCo: XML over HTTP (SOAP-style), 2 to 4 seconds. */
export class AquaCoGateway implements BillerGateway {
  private readonly logger = new Logger('AquaCo');

  constructor(private readonly baseUrl: string) {}

  async inquire(account: string, signal?: AbortSignal): Promise<Money> {
    const xml = await this.post(
      'inquiry',
      `<InquiryRequest><Account>${esc(account)}</Account></InquiryRequest>`,
      signal,
    );
    if (tag(xml, 'Result') === 'ERROR') {
      throw new Error('BILL_NOT_FOUND: AquaCo has no bill for this account.');
    }
    return Money.of(tag(xml, 'AmountDue') ?? '');
  }

  async pay(req: {
    reference: string;
    account: string;
    amount: Money;
  }): Promise<PayAnswer> {
    const xml = await this.post(
      'pay',
      `<PaymentRequest><Reference>${esc(req.reference)}</Reference><Account>${esc(req.account)}</Account><Amount>${req.amount.toString()}</Amount></PaymentRequest>`,
    );
    if (tag(xml, 'Result') === 'OK') {
      return { kind: 'confirmed' };
    }
    const answer = refusal(tag(xml, 'ErrorCode') ?? 'UNKNOWN', KNOWN_CODES);
    if (answer.unknown) {
      this.logger.warn(
        `unknown error code ${answer.code} for ${req.reference}`,
      );
    }
    return { kind: 'refused', code: answer.code, reason: answer.reason };
  }

  async status(reference: string, signal?: AbortSignal): Promise<StatusAnswer> {
    const xml = await this.post(
      'status',
      `<StatusRequest><Reference>${esc(reference)}</Reference></StatusRequest>`,
      signal,
    );
    return (tag(xml, 'Status') as StatusAnswer | undefined) ?? 'NOT_FOUND';
  }

  async settlement(date: string): Promise<SettlementLine[]> {
    const res = await fetch(
      `${this.baseUrl}/aquaco/settlement?date=${encodeURIComponent(date)}`,
    );
    return parseSettlementCsv(await res.text());
  }

  private async post(
    path: string,
    xml: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const res = await fetch(`${this.baseUrl}/aquaco/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/xml' },
      body: xml,
      signal,
    });
    return res.text();
  }
}

const tag = (xml: string, name: string) =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
const esc = (s: string) =>
  s.replace(
    /[<>&]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c,
  );
