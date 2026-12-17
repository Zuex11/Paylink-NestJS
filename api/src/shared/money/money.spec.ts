import { Money } from './money';

// Tests for the Money value class. Expected values come from the SPECs
// (docs/spec) and the money rule in CLAUDE.md, never from the code.
// Each test names the rule it checks.

describe('Money', () => {
  describe('creating from a string (amounts arrive as strings in JSON)', () => {
    it('accepts whole pounds and stores 2 decimals', () => {
      expect(Money.of('350').toString()).toBe('350.00');
    });

    it('accepts one or two decimals', () => {
      expect(Money.of('2.5').toString()).toBe('2.50');
      expect(Money.of('352.49').toString()).toBe('352.49');
    });

    it('accepts zero and the top of the NUMERIC(14,2) column', () => {
      expect(Money.of('0').toString()).toBe('0.00');
      expect(Money.of('999999999999.99').toString()).toBe('999999999999.99');
    });

    it('accepts negative amounts (a debit ledger entry)', () => {
      expect(Money.of('-352.50').toString()).toBe('-352.50');
    });

    it('rejects a third decimal instead of rounding it (amounts have at most 2 decimals)', () => {
      expect(() => Money.of('350.001')).toThrow('INVALID_AMOUNT');
    });

    it.each([
      '',
      ' ',
      'abc',
      '1e3',
      '1,000.00',
      '12.',
      '.5',
      '+5',
      'NaN',
      'Infinity',
    ])('rejects the malformed amount %p', (raw) => {
      expect(() => Money.of(raw)).toThrow('INVALID_AMOUNT');
    });

    it('rejects amounts too large for NUMERIC(14,2)', () => {
      expect(() => Money.of('1000000000000.00')).toThrow('INVALID_AMOUNT');
    });

    it('rejects a JS number passed in by mistake (money is never a number)', () => {
      expect(() => Money.of(350 as unknown as string)).toThrow(
        'INVALID_AMOUNT',
      );
    });

    it('"-0.00" becomes plain 0.00, not negative zero', () => {
      const zero = Money.of('-0.00');
      expect(zero.toString()).toBe('0.00');
      expect(zero.isNegative()).toBe(false);
      expect(zero.equals(Money.zero())).toBe(true);
    });

    it('rejects an over-long amount before parsing it', () => {
      expect(() => Money.of('9'.repeat(5000))).toThrow('INVALID_AMOUNT');
    });

    it('does not copy an over-long input into the error message', () => {
      let message = '';
      try {
        Money.of('9'.repeat(5000));
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message.length).toBeLessThan(100);
    });

    it('zero() is 0.00', () => {
      expect(Money.zero().toString()).toBe('0.00');
      expect(Money.zero().isZero()).toBe(true);
    });
  });

  describe('exact adding and subtracting (FEE-07, LIM-02)', () => {
    it('FEE-07: bill amount + fee is exact: 350.00 + 2.50 = 352.50', () => {
      expect(Money.of('350.00').add(Money.of('2.50')).toString()).toBe(
        '352.50',
      );
    });

    it('LIM-02: 4999.90 + 0.10 is exactly 5000.00 (a float gives 4999.999...)', () => {
      const total = Money.of('4999.90').add(Money.of('0.10'));
      expect(total.equals(Money.of('5000.00'))).toBe(true);
    });

    it('0.10 + 0.20 is exactly 0.30', () => {
      expect(Money.of('0.10').add(Money.of('0.20')).toString()).toBe('0.30');
    });

    it('LIM-02: the remaining limit 5000.00 - 4800.00 = 200.00', () => {
      expect(Money.of('5000.00').subtract(Money.of('4800.00')).toString()).toBe(
        '200.00',
      );
    });

    it('subtracting can go below zero; the wallet, not Money, refuses negative balances', () => {
      expect(Money.of('352.49').subtract(Money.of('352.50')).toString()).toBe(
        '-0.01',
      );
    });

    it('never changes the original value (Money is immutable)', () => {
      const bill = Money.of('350.00');
      bill.add(Money.of('2.50'));
      expect(bill.toString()).toBe('350.00');
    });
  });

  describe('multiplying by a rate, rounded half up to 0.01 (FEE-02, FEE-04)', () => {
    it('FEE-04: 1.5% of 67.00 = 1.005 rounds UP to 1.01 (a float gives 1.00)', () => {
      expect(Money.of('67.00').multiply('0.015').toString()).toBe('1.01');
    });

    it('FEE-04: 1.5% of 123.45 = 1.85175 rounds down to 1.85', () => {
      expect(Money.of('123.45').multiply('0.015').toString()).toBe('1.85');
    });

    it('FEE-02: 1.5% of 100.00 = 1.50', () => {
      expect(Money.of('100.00').multiply('0.015').toString()).toBe('1.50');
    });

    it('FEE-02: 1.5% of 66.99 = 1.00485 rounds to 1.00', () => {
      expect(Money.of('66.99').multiply('0.015').toString()).toBe('1.00');
    });

    it('FEE-02: 1.5% of 10,000.00 = 150.00', () => {
      expect(Money.of('10000.00').multiply('0.015').toString()).toBe('150.00');
    });

    it('FEE-04 (commission, open question 1): 40% of 1.86 = 0.744 rounds to 0.74', () => {
      expect(Money.of('1.86').multiply('0.40').toString()).toBe('0.74');
    });

    it('FEE-04 (commission): 40% of 2.50 = 1.00', () => {
      expect(Money.of('2.50').multiply('0.40').toString()).toBe('1.00');
    });

    it('rejects a rate that is not a decimal string', () => {
      expect(() => Money.of('100.00').multiply('abc')).toThrow('INVALID_RATE');
      expect(() =>
        Money.of('100.00').multiply(0.015 as unknown as string),
      ).toThrow('INVALID_RATE');
    });

    it('accepts rates with up to 4 decimals, like fee_rules.rate NUMERIC(7,4)', () => {
      expect(Money.of('10000.00').multiply('0.0001').toString()).toBe('1.00');
    });

    it('rejects a rate with more than 4 decimals (the database would round it)', () => {
      expect(() => Money.of('100.00').multiply('0.00015')).toThrow(
        'INVALID_RATE',
      );
    });

    it('rejects a long rate instead of rounding the result twice', () => {
      // 1.00 x 0.00499...9 is just under 0.005, so the right answer is 0.00;
      // rounding first to 40 digits made it exactly 0.005 and gave 0.01.
      expect(() =>
        Money.of('1.00').multiply(
          '0.00499999999999999999999999999999999999999999',
        ),
      ).toThrow('INVALID_RATE');
    });

    it('rejects a rate too large for NUMERIC(7,4)', () => {
      expect(() => Money.of('1.00').multiply('1000.0000')).toThrow(
        'INVALID_RATE',
      );
    });

    it('checks the size after rounding: a result that rounds down to the maximum fits', () => {
      // 999,700,089,973.00 x 1.0003 = 999,999,999,999.9919 -> 999,999,999,999.99
      expect(Money.of('999700089973.00').multiply('1.0003').toString()).toBe(
        '999999999999.99',
      );
    });

    it('checks the size after rounding: a result that rounds up past the maximum is refused', () => {
      // 999,900,009,999.00 x 1.0001 = 999,999,999,999.9999 -> 1,000,000,000,000.00
      expect(() => Money.of('999900009999.00').multiply('1.0001')).toThrow(
        'INVALID_AMOUNT',
      );
    });
  });

  describe('comparing (LIM-01, LIM-02, FEE-02, FEE-03, IDEM-03)', () => {
    it('LIM-01: 5.00 is allowed (>= min) and 4.99 is not', () => {
      const min = Money.of('5.00');
      expect(Money.of('5.00').greaterThanOrEqual(min)).toBe(true);
      expect(Money.of('4.99').greaterThanOrEqual(min)).toBe(false);
    });

    it('LIM-01: 10,000.00 is allowed (<= max) and 10,000.01 is not', () => {
      const max = Money.of('10000.00');
      expect(Money.of('10000.00').lessThanOrEqual(max)).toBe(true);
      expect(Money.of('10000.01').lessThanOrEqual(max)).toBe(false);
    });

    it('FEE-03: 200.01 is above 200.00 and 200.00 is not', () => {
      const edge = Money.of('200.00');
      expect(Money.of('200.01').greaterThan(edge)).toBe(true);
      expect(Money.of('200.00').greaterThan(edge)).toBe(false);
    });

    it('FEE-02: 0.75 is below the 1.00 minimum fee', () => {
      expect(Money.of('0.75').lessThan(Money.of('1.00'))).toBe(true);
      expect(Money.of('1.00').lessThan(Money.of('1.00'))).toBe(false);
    });

    it('IDEM-03: 350.00 and 350.01 are different; "350" and "350.00" are the same', () => {
      expect(Money.of('350.00').equals(Money.of('350.01'))).toBe(false);
      expect(Money.of('350').equals(Money.of('350.00'))).toBe(true);
    });

    it('knows when an amount is negative', () => {
      expect(Money.of('-0.01').isNegative()).toBe(true);
      expect(Money.of('0.00').isNegative()).toBe(false);
    });
  });

  describe('sending to JSON and the database', () => {
    it('serialises to a string, never a number', () => {
      expect(JSON.stringify({ amount: Money.of('352.5') })).toBe(
        '{"amount":"352.50"}',
      );
    });
  });
});
