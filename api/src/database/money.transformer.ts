import { ColumnOptions, ValueTransformer } from 'typeorm';
import { Money } from '../shared/money/money';

/**
 * Converts between Money and Postgres NUMERIC(14,2). The pg driver gives
 * NUMERIC values to Node as strings ("352.50"), so they go straight into
 * Money.of and a JS number never appears.
 */
export const moneyTransformer = {
  to(value: Money | null | undefined): string | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (!(value instanceof Money)) {
      throw new Error('INVALID_AMOUNT: money columns only take Money');
    }
    return value.toString();
  },
  from(value: string | null): Money | null {
    return value === null ? null : Money.of(value);
  },
} satisfies ValueTransformer;

/** Column options for every money column: NUMERIC(14,2) read as Money. */
export function moneyColumn(
  options: { nullable?: boolean; name?: string } = {},
): ColumnOptions {
  return {
    type: 'numeric',
    precision: 14,
    scale: 2,
    nullable: options.nullable ?? false,
    transformer: moneyTransformer,
    ...(options.name ? { name: options.name } : {}),
  };
}

/**
 * SQL for a CHECK constraint that limits a VARCHAR column to a list of
 * values, as the ER diagram shows them (e.g. bucket [AVAILABLE, HELD, OWED]).
 */
export function oneOf(column: string, values: readonly string[]): string {
  return `"${column}" IN (${values.map((v) => `'${v}'`).join(', ')})`;
}
