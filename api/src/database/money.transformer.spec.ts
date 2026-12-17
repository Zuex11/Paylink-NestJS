import { Money } from '../shared/money/money';
import { moneyColumn, moneyTransformer } from './money.transformer';

// Money columns are NUMERIC(14,2). Postgres sends NUMERIC to Node as a
// string, so the transformer turns it into Money and back, and a plain JS
// number never appears (money rule in CLAUDE.md, WAL-06).

describe('moneyTransformer', () => {
  it('writes Money as its 2-decimal string', () => {
    expect(moneyTransformer.to(Money.of('352.5'))).toBe('352.50');
  });

  it('reads the database string back as Money', () => {
    const value = moneyTransformer.from('352.50');
    expect(value).toBeInstanceOf(Money);
    expect(value?.toString()).toBe('352.50');
  });

  it('keeps NULL as null both ways (nullable columns like commission)', () => {
    expect(moneyTransformer.to(null)).toBeNull();
    expect(moneyTransformer.from(null)).toBeNull();
  });

  it('refuses a plain number on the way in', () => {
    expect(() => moneyTransformer.to(352.5 as unknown as Money)).toThrow(
      'INVALID_AMOUNT',
    );
  });
});

describe('moneyColumn', () => {
  it('is NUMERIC(14,2) with the Money transformer', () => {
    expect(moneyColumn()).toEqual({
      type: 'numeric',
      precision: 14,
      scale: 2,
      nullable: false,
      transformer: moneyTransformer,
    });
    expect(moneyColumn({ nullable: true }).nullable).toBe(true);
  });
});
