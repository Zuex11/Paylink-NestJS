import { Money } from './money';

/**
 * An amount as customers see it in messages: thousands separators and 2
 * decimals, e.g. "10,000.00". Built from Money's exact string, never from
 * a JS number, so nothing is rounded on the way.
 */
export function displayAmount(amount: Money): string {
  const [whole, decimals] = amount.toString().split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = sign ? whole.slice(1) : whole;
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${decimals}`;
}
