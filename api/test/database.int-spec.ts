import { DataSource } from 'typeorm';
import { Money } from '../src/shared/money/money';
import { TestDatabase } from './support/test-database';

// Integration tests on a real PostgreSQL 17 (embedded, no Docker).
// Expected values come from docs/design/er-diagram.puml and the SPECs
// (WAL-xx, IDEM-xx, NOT-01, REC-04, CB-05), never from the code.

const ERD_TABLES = [
  'user_accounts',
  'verification_requests',
  'wallets',
  'ledger_entries',
  'top_ups',
  'billers',
  'biller_services',
  'input_fields',
  'payments',
  'payment_state_changes',
  'refund_requests',
  'fee_rules',
  'promotions',
  'business_settings',
  'notifications',
  'message_templates',
  'settlement_files',
  'settlement_lines',
  'reconciliation_differences',
  'audit_records',
].sort();

const db = new TestDatabase('schema_test');
let ds: DataSource;

beforeAll(async () => {
  ds = await db.start();
});

afterAll(async () => {
  await db.stop();
});

async function columns(table: string) {
  const rows: {
    column_name: string;
    data_type: string;
    numeric_precision: number | null;
    numeric_scale: number | null;
  }[] = await ds.query(
    `SELECT column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return rows;
}

let counter = 0;
const uid = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

async function insertUser(phone: string, role = 'CUSTOMER'): Promise<string> {
  const id = uid();
  await ds.query(
    `INSERT INTO user_accounts (id, phone_number, password_hash, role, status, verification_level, failed_sign_in_count)
     VALUES ($1, $2, 'hash', $3, 'ACTIVE', 'BASIC', 0)`,
    [id, phone, role],
  );
  return id;
}

async function insertWallet(userId: string): Promise<string> {
  const id = uid();
  await ds.query(
    `INSERT INTO wallets (id, kind, user_account_id) VALUES ($1, 'CUSTOMER', $2)`,
    [id, userId],
  );
  return id;
}

async function insertLedgerEntry(walletId: string, amount: string) {
  const id = uid();
  await ds.query(
    `INSERT INTO ledger_entries (id, wallet_id, transaction_ref, bucket, amount, currency, type, reason, actor, created_at)
     VALUES ($1, $2, 'TU-1', 'AVAILABLE', $3, 'EGP', 'TOPUP', 'card top-up', 'sara', now())`,
    [id, walletId, amount],
  );
  return id;
}

async function insertCatalog(): Promise<string> {
  const billerId = uid();
  const serviceId = uid();
  await ds.query(
    `INSERT INTO billers (id, name, category, integration_type, status)
     VALUES ($1, 'ElectroCo', 'ELECTRICITY', 'REST_JSON', 'ACTIVE')`,
    [billerId],
  );
  await ds.query(
    `INSERT INTO biller_services (id, biller_id, name, min_amount, max_amount, allows_partial_payment, amount_source, status)
     VALUES ($1, $2, 'Electricity bill', 5.00, 10000.00, false, 'BILL_INQUIRY', 'ACTIVE')`,
    [serviceId, billerId],
  );
  return serviceId;
}

async function insertPayment(
  sender: string,
  customer: string,
  wallet: string,
  service: string,
  key: string,
) {
  await ds.query(
    `INSERT INTO payments (id, reference, idempotency_key, sender_id, customer_id, biller_service_id, wallet_id,
                           input_values, amount, fee, total, currency, state, requery_count, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '{"meter":"12345678"}', 350.00, 2.50, 352.50, 'EGP', 'Initiated', 0, now())`,
    [uid(), `PL-${uid()}`, key, sender, customer, service, wallet],
  );
}

describe('schema from the migration', () => {
  it('creates exactly the 20 tables of the ER diagram', async () => {
    const rows: { table_name: string }[] = await ds.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          AND table_name <> 'migrations'`,
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual(ERD_TABLES);
  });

  it('matches the entities exactly: no schema change is pending', async () => {
    const pending = await ds.driver.createSchemaBuilder().log();
    expect(pending.upQueries.map((q) => q.query)).toEqual([]);
  });

  it('WAL-01: wallets have no balance column', async () => {
    const names = (await columns('wallets')).map((c) => c.column_name);
    expect(names.some((n) => n.includes('balance'))).toBe(false);
  });

  it('every money column is NUMERIC(14,2)', async () => {
    const moneyColumns: [string, string][] = [
      ['ledger_entries', 'amount'],
      ['top_ups', 'amount'],
      ['payments', 'amount'],
      ['payments', 'fee'],
      ['payments', 'total'],
      ['payments', 'commission'],
      ['biller_services', 'min_amount'],
      ['biller_services', 'max_amount'],
      ['fee_rules', 'fee'],
      ['business_settings', 'daily_limit_basic'],
      ['settlement_lines', 'amount'],
    ];
    for (const [table, column] of moneyColumns) {
      const col = (await columns(table)).find((c) => c.column_name === column);
      expect([
        table,
        column,
        col?.data_type,
        col?.numeric_precision,
        col?.numeric_scale,
      ]).toEqual([table, column, 'numeric', 14, 2]);
    }
  });

  it('WAL-02: ledger entries record the actor', async () => {
    const names = (await columns('ledger_entries')).map((c) => c.column_name);
    expect(names).toContain('actor');
  });
});

describe('WAL-02: ledger entries are never changed or deleted', () => {
  let entryId: string;

  beforeAll(async () => {
    const wallet = await insertWallet(await insertUser('01000000001'));
    entryId = await insertLedgerEntry(wallet, '500.00');
  });

  it('#5: updating an entry is refused by the database', async () => {
    await expect(
      ds.query(`UPDATE ledger_entries SET amount = 900.00 WHERE id = $1`, [
        entryId,
      ]),
    ).rejects.toThrow('LEDGER_ENTRIES_ARE_APPEND_ONLY');
    const rows: { amount: string }[] = await ds.query(
      `SELECT amount FROM ledger_entries WHERE id = $1`,
      [entryId],
    );
    expect(rows[0].amount).toBe('500.00');
  });

  it('#6: deleting an entry is refused by the database', async () => {
    await expect(
      ds.query(`DELETE FROM ledger_entries WHERE id = $1`, [entryId]),
    ).rejects.toThrow('LEDGER_ENTRIES_ARE_APPEND_ONLY');
  });

  it('refuses a bucket that is not AVAILABLE, HELD or OWED', async () => {
    const wallet = await insertWallet(await insertUser('01000000002'));
    await expect(
      ds.query(
        `INSERT INTO ledger_entries (id, wallet_id, transaction_ref, bucket, amount, currency, type, reason, actor, created_at)
         VALUES ($1, $2, 'X', 'SAVINGS', 1.00, 'EGP', 'TOPUP', 'r', 'a', now())`,
        [uid(), wallet],
      ),
    ).rejects.toThrow();
  });
});

describe('IDEM-06: an idempotency key is unique per sender, not globally', () => {
  let service: string;
  let sara: string;
  let omar: string;
  let saraWallet: string;
  let omarWallet: string;

  beforeAll(async () => {
    service = await insertCatalog();
    sara = await insertUser('01000000011');
    omar = await insertUser('01000000012');
    saraWallet = await insertWallet(sara);
    omarWallet = await insertWallet(omar);
  });

  it('Sara and Omar can both use key P1', async () => {
    await insertPayment(sara, sara, saraWallet, service, 'P1');
    await expect(
      insertPayment(omar, omar, omarWallet, service, 'P1'),
    ).resolves.toBeUndefined();
  });

  it('IDEM-04: the same sender cannot store key P1 twice', async () => {
    await expect(
      insertPayment(sara, sara, saraWallet, service, 'P1'),
    ).rejects.toThrow(/duplicate key/);
  });

  it('top-ups follow the same rule', async () => {
    const topUp = (sender: string, wallet: string) =>
      ds.query(
        `INSERT INTO top_ups (id, idempotency_key, sender_id, wallet_id, method, amount, currency, status, created_at)
         VALUES ($1, 'K1', $2, $3, 'CARD', 500.00, 'EGP', 'COMPLETED', now())`,
        [uid(), sender, wallet],
      );
    await topUp(sara, saraWallet);
    await expect(topUp(omar, omarWallet)).resolves.toBeDefined();
    await expect(topUp(sara, saraWallet)).rejects.toThrow(/duplicate key/);
  });
});

describe('values the SPECs added after the ER diagram', () => {
  it('NOT-01: a VERIFICATION_APPROVED notification can be stored', async () => {
    const user = await insertUser('01000000021');
    await expect(
      ds.query(
        `INSERT INTO notifications (id, user_account_id, event, channel, status, attempts)
         VALUES ($1, $2, 'VERIFICATION_APPROVED', 'SMS', 'PENDING', 0)`,
        [uid(), user],
      ),
    ).resolves.toBeDefined();
  });

  it('CB-05 / REC-04: conflicting callbacks and duplicate lines can be flagged', async () => {
    const insert = (type: string) =>
      ds.query(
        `INSERT INTO reconciliation_differences (id, type) VALUES ($1, $2)`,
        [uid(), type],
      );
    await expect(insert('CONFLICTING_CALLBACK')).resolves.toBeDefined();
    await expect(insert('DUPLICATE_LINE')).resolves.toBeDefined();
    await expect(insert('SOMETHING_ELSE')).rejects.toThrow();
  });
});

describe('Money through the database (WAL-06)', () => {
  it('a NUMERIC amount read through the entity comes back as Money', async () => {
    const wallet = await insertWallet(await insertUser('01000000031'));
    const id = await insertLedgerEntry(wallet, '352.50');
    const entry = await ds
      .getRepository('LedgerEntryEntity')
      .findOneByOrFail({ id });
    expect(entry.amount).toBeInstanceOf(Money);
    expect((entry.amount as Money).toString()).toBe('352.50');
  });
});
