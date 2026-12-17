import { Money } from '../../shared/money/money';
import { FeeRuleValues, strategyFor } from './fee-strategy';

// Fee strategies. Expected values come from docs/spec/fees-spec.md
// (FEE-xx rules, "#n" = its chosen-values row), never from the code.
// The rule values here are the current configuration values from the
// SPEC; the integration test checks the same values in the database.

const m = (raw: string) => Money.of(raw);

const NONE = {
  fee: null,
  rate: null,
  minimumFee: null,
  threshold: null,
  feeUpToThreshold: null,
  feeAboveThreshold: null,
};
const fixed: FeeRuleValues = { ...NONE, ruleType: 'FIXED', fee: m('2.50') };
const mobile: FeeRuleValues = {
  ...NONE,
  ruleType: 'PERCENTAGE',
  rate: '0.0150',
  minimumFee: m('1.00'),
};
const internet: FeeRuleValues = {
  ...NONE,
  ruleType: 'TIERED',
  threshold: m('200.00'),
  feeUpToThreshold: m('2.00'),
  feeAboveThreshold: m('4.00'),
};

const fee = (rule: FeeRuleValues, amount: string) =>
  strategyFor(rule).feeFor(m(amount)).toString();

describe('FIXED (FEE-01)', () => {
  it('#1: electricity 350.00 -> 2.50', () => {
    expect(fee(fixed, '350.00')).toBe('2.50');
  });

  it('#2: water 10,000.00 -> still 2.50 (the fixed fee does not grow)', () => {
    expect(fee(fixed, '10000.00')).toBe('2.50');
  });
});

describe('PERCENTAGE with a minimum (FEE-02, FEE-04)', () => {
  it('#3: mobile 50.00 -> 1.00 (1.5% = 0.75, so the minimum)', () => {
    expect(fee(mobile, '50.00')).toBe('1.00');
  });

  it('#4: mobile 66.99 -> 1.00 (1.00485 rounds to 1.00)', () => {
    expect(fee(mobile, '66.99')).toBe('1.00');
  });

  it('#5: mobile 67.00 -> 1.01 (1.005 rounds half up)', () => {
    expect(fee(mobile, '67.00')).toBe('1.01');
  });

  it('#6: mobile 123.45 -> 1.85 (1.85175 rounds down)', () => {
    expect(fee(mobile, '123.45')).toBe('1.85');
  });

  it('#19: mobile 10,000.00 -> 150.00 (no maximum cap)', () => {
    expect(fee(mobile, '10000.00')).toBe('150.00');
  });

  it('100.00 -> 1.50', () => {
    expect(fee(mobile, '100.00')).toBe('1.50');
  });
});

describe('TIERED (FEE-03)', () => {
  it('#7: internet 200.00 -> 2.00 ("or less")', () => {
    expect(fee(internet, '200.00')).toBe('2.00');
  });

  it('#8: internet 200.01 -> 4.00', () => {
    expect(fee(internet, '200.01')).toBe('4.00');
  });

  it('150.00 -> 2.00 and 350.00 -> 4.00', () => {
    expect(fee(internet, '150.00')).toBe('2.00');
    expect(fee(internet, '350.00')).toBe('4.00');
  });
});

describe('choosing the strategy from configuration', () => {
  it('a rule missing the value its type needs -> INVALID_FEE_RULE', () => {
    expect(() => strategyFor({ ...NONE, ruleType: 'FIXED' })).toThrow(
      'INVALID_FEE_RULE',
    );
    expect(() =>
      strategyFor({ ...NONE, ruleType: 'PERCENTAGE', rate: '0.0150' }),
    ).toThrow('INVALID_FEE_RULE');
    expect(() =>
      strategyFor({ ...NONE, ruleType: 'TIERED', threshold: m('200.00') }),
    ).toThrow('INVALID_FEE_RULE');
  });
});
