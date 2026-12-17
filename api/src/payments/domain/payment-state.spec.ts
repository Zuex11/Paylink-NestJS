import {
  PAYMENT_EVENTS,
  PaymentEvent,
  PaymentStateName,
  stateOf,
} from './payment-state';

// PAY-01: a payment changes state only along these 9 transitions; any
// other change is refused with INVALID_STATE_TRANSITION. The list is
// copied from docs/spec/payment-states-spec.md, never from the code.

const ALLOWED: [PaymentStateName, PaymentEvent, PaymentStateName][] = [
  ['Initiated', 'hold', 'FundsHeld'],
  ['Initiated', 'reject', 'Rejected'],
  ['FundsHeld', 'send', 'SentToBiller'],
  ['SentToBiller', 'complete', 'Completed'],
  ['SentToBiller', 'fail', 'Failed'],
  ['SentToBiller', 'timeOut', 'Unknown'],
  ['Unknown', 'complete', 'Completed'],
  ['Unknown', 'fail', 'Failed'],
  ['Failed', 'refund', 'Refunded'],
];

const STATES: PaymentStateName[] = [
  'Initiated',
  'FundsHeld',
  'SentToBiller',
  'Completed',
  'Rejected',
  'Failed',
  'Unknown',
  'Refunded',
];

describe('PAY-01: the 9 allowed transitions', () => {
  it.each(ALLOWED)('%s --%s--> %s', (from, event, to) => {
    expect(stateOf(from)[event]().name).toBe(to);
  });
});

describe('PAY-01: every other change is refused', () => {
  const refused = STATES.flatMap((from) =>
    PAYMENT_EVENTS.filter(
      (event) => !ALLOWED.some(([f, e]) => f === from && e === event),
    ).map((event) => [from, event] as const),
  );

  it('there are 8 states x 7 events - 9 allowed = 47 refused moves', () => {
    expect(refused).toHaveLength(47);
  });

  it.each(refused)('%s --%s--> INVALID_STATE_TRANSITION', (from, event) => {
    expect(() => stateOf(from)[event]()).toThrow('INVALID_STATE_TRANSITION');
  });
});

describe('final states and PAY-06', () => {
  it('Completed, Rejected and Refunded are final', () => {
    expect(STATES.filter((s) => stateOf(s).isFinal)).toEqual([
      'Completed',
      'Rejected',
      'Refunded',
    ]);
  });

  it('PAY-06: Unknown is never refunded directly', () => {
    expect(() => stateOf('Unknown').refund()).toThrow(
      'INVALID_STATE_TRANSITION',
    );
  });

  it('SentToBiller -> Refunded is refused (it must become Failed first)', () => {
    expect(() => stateOf('SentToBiller').refund()).toThrow(
      'INVALID_STATE_TRANSITION',
    );
  });
});
