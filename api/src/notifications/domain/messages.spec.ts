import { Money } from '../../shared/money/money';
import { messageFor } from './messages';

// NOT-02: what each event's message says. Expected texts are copied from
// docs/spec/notifications-spec.md, never from the code.

const m = (raw: string) => Money.of(raw);

describe('NOT-02 message content', () => {
  it('#2: payment completed -> biller, amount, fee, reference and new balance', () => {
    expect(
      messageFor({
        event: 'PAYMENT_COMPLETED',
        billerName: 'ElectroCo',
        amount: m('350.00'),
        fee: m('2.50'),
        reference: 'PL-2026-000123',
        balance: m('647.50'),
      }),
    ).toBe(
      'You paid ElectroCo 350.00 EGP (fee 2.50). Ref PL-2026-000123. Balance: 647.50 EGP.',
    );
  });

  it('#4: payment failed -> the reason and that the money was returned', () => {
    const text = messageFor({
      event: 'PAYMENT_FAILED',
      billerName: 'AquaCo',
      reason: 'The amount is above the bill.',
      returned: m('122.50'),
      reference: 'PL-2026-000124',
    });
    expect(text).toContain('The amount is above the bill.');
    expect(text).toContain('122.50 EGP was returned');
  });

  it('#3: top-up completed -> the amount and the new balance', () => {
    expect(
      messageFor({
        event: 'TOP_UP',
        amount: m('500.00'),
        balance: m('500.00'),
      }),
    ).toBe('Your wallet was topped up with 500.00 EGP. Balance: 500.00 EGP.');
  });

  it('#20: verification approved -> the exact text', () => {
    expect(
      messageFor({ event: 'VERIFICATION_APPROVED', dailyLimit: m('30000.00') }),
    ).toBe('Your account is now verified. Your daily limit is 30,000.00 EGP.');
  });

  it('amounts always use 2 decimals and thousands separators', () => {
    expect(
      messageFor({ event: 'TOP_UP', amount: m('1500'), balance: m('70005') }),
    ).toBe(
      'Your wallet was topped up with 1,500.00 EGP. Balance: 70,005.00 EGP.',
    );
  });
});
