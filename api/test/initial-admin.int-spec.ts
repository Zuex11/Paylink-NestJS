import { DataSource } from 'typeorm';
import { InitialAdmin } from '../src/accounts/initial-admin';
import { verifyPassword } from '../src/accounts/password';
import { TestDatabase } from './support/test-database';

// Decision B3: one initial admin is created at setup, from configuration
// (INITIAL_ADMIN_PHONE, INITIAL_ADMIN_PASSWORD). Expected behaviour comes
// from B3, NFR-5 (audited) and the PHONE / 8-character password rules.

const db = new TestDatabase('initial_admin');
let ds: DataSource;
const PHONE = '01000000001';
const PASSWORD = 'admin-pass-123';

beforeAll(async () => {
  ds = await db.start();
});
afterAll(() => db.stop());
beforeEach(async () => {
  await ds.query(`TRUNCATE audit_records`); // append-only: DELETE is refused
  await ds.query(`DELETE FROM wallets WHERE kind = 'CUSTOMER'`);
  await ds.query(`DELETE FROM user_accounts`);
});

const admins = (): Promise<
  { phone_number: string; status: string; password_hash: string }[]
> =>
  ds.query(
    `SELECT phone_number, status, password_hash FROM user_accounts WHERE role = 'ADMIN'`,
  );

it('B3: configured and no admin yet -> one ACTIVE admin whose password works', async () => {
  expect(await new InitialAdmin(ds).ensure(PHONE, PASSWORD)).toBe('created');
  const rows = await admins();
  expect(rows).toHaveLength(1);
  expect(rows[0].phone_number).toBe(PHONE);
  expect(rows[0].status).toBe('ACTIVE');
  expect(verifyPassword(PASSWORD, rows[0].password_hash)).toBe(true);
  expect(rows[0].password_hash).not.toContain(PASSWORD);
});

it('NFR-5: creating the admin writes an audit record (who, what, why)', async () => {
  await new InitialAdmin(ds).ensure(PHONE, PASSWORD);
  const audits: { actor: string; action: string; reason: string }[] =
    await ds.query(
      `SELECT actor, action, reason FROM audit_records WHERE action = 'ADMIN_CREATED'`,
    );
  expect(audits).toEqual([
    expect.objectContaining({ actor: 'system', action: 'ADMIN_CREATED' }),
  ]);
  expect(audits[0].reason.length).toBeGreaterThan(0);
});

it('a restart does nothing: still one admin, one audit record', async () => {
  await new InitialAdmin(ds).ensure(PHONE, PASSWORD);
  expect(await new InitialAdmin(ds).ensure(PHONE, PASSWORD)).toBe('exists');
  expect(await admins()).toHaveLength(1);
  const [{ n }]: { n: string }[] = await ds.query(
    `SELECT count(*) AS n FROM audit_records WHERE action = 'ADMIN_CREATED'`,
  );
  expect(Number(n)).toBe(1);
});

it('an admin already exists -> changed configuration adds or changes nothing', async () => {
  await new InitialAdmin(ds).ensure(PHONE, PASSWORD);
  expect(
    await new InitialAdmin(ds).ensure('01000000002', 'other-pass-123'),
  ).toBe('exists');
  const rows = await admins();
  expect(rows.map((r) => r.phone_number)).toEqual([PHONE]);
  expect(verifyPassword(PASSWORD, rows[0].password_hash)).toBe(true);
});

it('not configured -> nothing is created and start-up goes on', async () => {
  expect(await new InitialAdmin(ds).ensure(undefined, undefined)).toBe(
    'not-configured',
  );
  expect(await new InitialAdmin(ds).ensure(PHONE, '')).toBe('not-configured');
  expect(await admins()).toHaveLength(0);
});

it.each([
  ['12345', PASSWORD, /INITIAL_ADMIN_INVALID.*INITIAL_ADMIN_PHONE/],
  ['0100000000', PASSWORD, /INITIAL_ADMIN_INVALID.*INITIAL_ADMIN_PHONE/],
  [PHONE, 'short12', /INITIAL_ADMIN_INVALID.*INITIAL_ADMIN_PASSWORD/],
])(
  'bad configuration (%s / %s) -> refuses to start, creates nothing',
  async (phone, password, error) => {
    await expect(new InitialAdmin(ds).ensure(phone, password)).rejects.toThrow(
      error,
    );
    expect(await admins()).toHaveLength(0);
  },
);

it('the phone belongs to a customer -> refuses to start; the customer is not promoted', async () => {
  await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'x', 'CUSTOMER', 'ACTIVE', 'BASIC')`,
    [PHONE],
  );
  await expect(new InitialAdmin(ds).ensure(PHONE, PASSWORD)).rejects.toThrow(
    /INITIAL_ADMIN_PHONE_TAKEN/,
  );
  const [row]: { role: string }[] = await ds.query(
    `SELECT role FROM user_accounts WHERE phone_number = $1`,
    [PHONE],
  );
  expect(row.role).toBe('CUSTOMER');
  expect(await admins()).toHaveLength(0);
});

it('two API instances starting at the same moment -> exactly one admin', async () => {
  // Test-only: a slow insert, AFTER the "is there an admin?" check, so all
  // 5 start-ups have checked before the first one commits. Without the
  // lock, several would try to create the admin.
  await ds.query(`
    CREATE FUNCTION slow_insert() RETURNS trigger AS $$
    BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER slow_insert BEFORE INSERT ON user_accounts
      FOR EACH ROW EXECUTE FUNCTION slow_insert();`);
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        new InitialAdmin(ds).ensure(PHONE, PASSWORD),
      ),
    );
    const values = results.map((r) =>
      r.status === 'fulfilled' ? r.value : String(r.reason),
    );
    expect(values.filter((v) => v === 'created')).toHaveLength(1);
    expect(values.filter((v) => v === 'exists')).toHaveLength(4);
    expect(await admins()).toHaveLength(1);
  } finally {
    await ds.query(`DROP TRIGGER slow_insert ON user_accounts;
                    DROP FUNCTION slow_insert();`);
  }
});
