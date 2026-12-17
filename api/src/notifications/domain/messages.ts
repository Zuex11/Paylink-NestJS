import { displayAmount } from '../../shared/money/display';
import { Money } from '../../shared/money/money';

export type MessageInput =
  | {
      event: 'PAYMENT_COMPLETED';
      billerName: string;
      amount: Money;
      fee: Money;
      reference: string;
      balance: Money;
    }
  | {
      event: 'PAYMENT_FAILED';
      billerName: string;
      reason: string;
      returned: Money;
      reference: string;
    }
  | { event: 'TOP_UP'; amount: Money; balance: Money }
  | { event: 'VERIFICATION_APPROVED'; dailyLimit: Money };

/** NOT-02: what the message for each event says. */
export function messageFor(input: MessageInput): string {
  const egp = (m: Money) => displayAmount(m);
  switch (input.event) {
    case 'PAYMENT_COMPLETED':
      return `You paid ${input.billerName} ${egp(input.amount)} EGP (fee ${egp(input.fee)}). Ref ${input.reference}. Balance: ${egp(input.balance)} EGP.`;
    case 'PAYMENT_FAILED':
      return `Your payment to ${input.billerName} failed: ${input.reason} ${egp(input.returned)} EGP was returned to your wallet. Ref ${input.reference}.`;
    case 'TOP_UP':
      return `Your wallet was topped up with ${egp(input.amount)} EGP. Balance: ${egp(input.balance)} EGP.`;
    case 'VERIFICATION_APPROVED':
      return `Your account is now verified. Your daily limit is ${egp(input.dailyLimit)} EGP.`;
  }
}
