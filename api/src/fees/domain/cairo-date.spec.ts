import { cairoDate, isInPromotion } from './cairo-date';

// FEE-05 / D6: promotion days include both the start and the end day, in
// Cairo time. Cairo is UTC+2 in December, so 00:00 Cairo = 22:00 UTC the
// day before. Values are fees-spec rows #9 to #12.

const promotion = { startDate: '2026-12-01', endDate: '2026-12-07' };

describe('cairoDate', () => {
  it('00:00 Cairo is still the previous day in UTC', () => {
    expect(cairoDate(new Date('2026-11-30T22:00:00Z'))).toBe('2026-12-01');
    expect(cairoDate(new Date('2026-11-30T21:59:00Z'))).toBe('2026-11-30');
  });
});

describe('isInPromotion (FEE-05)', () => {
  it('#9: 2026-12-01 00:00 Cairo, first minute -> inside', () => {
    expect(isInPromotion(promotion, new Date('2026-11-30T22:00:00Z'))).toBe(
      true,
    );
  });

  it('#10: 2026-11-30 23:59 Cairo, one minute before -> outside', () => {
    expect(isInPromotion(promotion, new Date('2026-11-30T21:59:00Z'))).toBe(
      false,
    );
  });

  it('#11: 2026-12-07 23:59 Cairo, last minute -> inside (end day included)', () => {
    expect(isInPromotion(promotion, new Date('2026-12-07T21:59:00Z'))).toBe(
      true,
    );
  });

  it('#12: 2026-12-08 00:00 Cairo, one minute after -> outside', () => {
    expect(isInPromotion(promotion, new Date('2026-12-07T22:00:00Z'))).toBe(
      false,
    );
  });
});
