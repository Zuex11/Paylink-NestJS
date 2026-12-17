import { Money } from './money';
import { displayAmount } from './display';

// Customer messages show amounts with thousands separators and 2
// decimals, e.g. "The maximum payment is 10,000.00 EGP" (LIM-01) and
// "You can pay 3,500.00 EGP more today" (LIM-02).

describe('displayAmount', () => {
  it.each([
    ['5', '5.00'],
    ['200', '200.00'],
    ['3500', '3,500.00'],
    ['10000', '10,000.00'],
    ['1234567.8', '1,234,567.80'],
    ['0.01', '0.01'],
    ['-1500.5', '-1,500.50'],
  ])('%s -> %s', (raw, shown) => {
    expect(displayAmount(Money.of(raw))).toBe(shown);
  });
});
