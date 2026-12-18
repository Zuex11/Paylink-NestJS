import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// ADR 0003, checked on every push: a module writes only its own tables,
// and reads another module's tables only where the ADR lists it. Reading
// a new table means adding it here AND to the ADR, in the same change.

const OWNER: Record<string, string> = {
  user_accounts: 'accounts',
  verification_requests: 'accounts',
  wallets: 'wallet',
  ledger_entries: 'wallet',
  top_ups: 'wallet',
  billers: 'catalog',
  biller_services: 'catalog',
  input_fields: 'catalog',
  fee_rules: 'fees',
  promotions: 'fees',
  payments: 'payments',
  payment_state_changes: 'payments',
  refund_requests: 'payments',
  notifications: 'notifications',
  message_templates: 'notifications',
  settlement_files: 'reconciliation',
  settlement_lines: 'reconciliation',
  reconciliation_differences: 'reconciliation',
  business_settings: 'settings',
  audit_records: 'audit',
  outbox_events: 'shared',
};

/** Accounts and Wallet are one module in the brief, in two folders. */
const moduleOf = (folder: string) =>
  folder === 'wallet' || folder === 'accounts' ? 'accounts-wallet' : folder;

/** The reads ADR 0003 accepts ("Reads across ownership"). */
const ALLOWED_READS: Record<string, string[]> = {
  fees: ['billers'],
  fraud: ['payments'],
  notifications: [
    'user_accounts',
    'wallets',
    'top_ups',
    'payments',
    'biller_services',
  ],
  payments: [
    'user_accounts',
    'wallets',
    'ledger_entries',
    'billers',
    'biller_services',
    'notifications',
  ],
  reconciliation: [
    'payments',
    'payment_state_changes',
    'billers',
    'biller_services',
  ],
};

const root = __dirname;
const files = (readdirSync(root, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .map((f) => join(root, f));
const read = (f: string) => readFileSync(f, 'utf8');

/** Entity class name -> table, from the @Entity decorators. */
const TABLE_OF = new Map<string, string>();
for (const f of files) {
  const m = /@Entity\('(\w+)'\)[\s\S]*?export class (\w+)/.exec(read(f));
  if (m) TABLE_OF.set(m[2], m[1]);
}

interface Use {
  module: string;
  table: string;
  write: boolean;
  file: string;
}
const uses: Use[] = [];
for (const f of files) {
  const path = relative(root, f).split(sep);
  // Migrations build every table; entities only describe relations.
  if (path.length < 2 || path[0] === 'database' || path.includes('entities'))
    continue;
  const code = read(f).replace(/^import [\s\S]*?;$/gm, '');
  const add = (table: string | undefined, write: boolean) => {
    if (table && OWNER[table])
      uses.push({
        module: moduleOf(path[0]),
        table,
        write,
        file: path.join('/'),
      });
  };
  for (const m of code.matchAll(/\.(\w+)(?:<[^>]*>)?\(\s*(\w+Entity)\b/g)) {
    const write = ['save', 'insert', 'update', 'delete', 'remove', 'into'];
    add(TABLE_OF.get(m[2]), write.includes(m[1]));
  }
  for (const m of code.matchAll(/\b(?:INSERT INTO|DELETE FROM) "?(\w+)/g))
    add(m[1], true);
  for (const m of code.matchAll(/\bUPDATE "?(\w+)"? SET\b/g)) add(m[1], true);
  for (const m of code.matchAll(/\b(?<!DELETE )(?:FROM|JOIN) "?(\w+)/g))
    add(m[1], false);
}

it('every table has an owner', () => {
  expect([...TABLE_OF.values()].sort()).toEqual(Object.keys(OWNER).sort());
});

it('the scan finds known uses (so it is not passing because it sees nothing)', () => {
  const has = (module: string, table: string, write: boolean) =>
    uses.some(
      (u) => u.module === module && u.table === table && u.write === write,
    );
  expect(has('payments', 'payment_state_changes', true)).toBe(true);
  expect(has('fraud', 'payments', false)).toBe(true);
  expect(has('reconciliation', 'reconciliation_differences', true)).toBe(true);
});

it('a module writes only its own tables (audit records are appended by all)', () => {
  const foreign = uses.filter(
    (u) =>
      u.write &&
      u.table !== 'audit_records' &&
      moduleOf(OWNER[u.table]) !== u.module,
  );
  expect(foreign).toEqual([]);
});

it("a module reads another module's tables only where ADR 0003 lists it", () => {
  const used: Record<string, Set<string>> = {};
  for (const u of uses) {
    if (u.write || moduleOf(OWNER[u.table]) === u.module) continue;
    if (u.table === 'business_settings') continue; // configuration, read by all
    (used[u.module] ??= new Set()).add(u.table);
  }
  const actual = Object.fromEntries(
    Object.entries(used).map(([m, t]) => [m, [...t].sort()]),
  );
  const allowed = Object.fromEntries(
    Object.entries(ALLOWED_READS).map(([m, t]) => [m, [...t].sort()]),
  );
  expect(actual).toEqual(allowed);
});

it('hard case 8, NFR-4: no other module knows a concrete biller adapter', () => {
  // The exception: TopUpNet answers by callback, and its endpoint belongs to
  // Payments. A new biller that answers by callback needs an endpoint too.
  const EXCEPTIONS = ['payments/topupnet-callbacks.ts'];
  const knows = files
    .filter((f) =>
      /from '[^']*billers\/(?!biller-gateway|billers\.module)/.test(read(f)),
    )
    .map((f) => relative(root, f).split(sep).join('/'))
    .filter((f) => !f.startsWith('billers/'));
  expect(knows).toEqual(EXCEPTIONS);
});
