/**
 * The calendar day in Cairo time, "YYYY-MM-DD". Promotions (FEE-05, D6)
 * and the daily limit (LIM-04) use Cairo days, not UTC days: 00:05 Cairo
 * on 3 December is still 2 December in UTC.
 */
export function cairoDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** FEE-05: both the start and the end day are included. */
export function isInPromotion(
  promotion: { startDate: string; endDate: string },
  at: Date,
): boolean {
  const day = cairoDate(at);
  return promotion.startDate <= day && day <= promotion.endDate;
}
