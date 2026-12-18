// What the two NFR tests share: fake customers with money, sessions, the
// billers, and the checks on the database afterwards.
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';

export const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
export const BILLERS = process.env.MOCK_BILLERS_URL ?? 'http://localhost:4000';
const SECRET = process.env.JWT_SECRET ?? 'local-dev-only-not-a-real-secret';

/** Test customers have these numbers, so they cannot be mistaken for others. */
const TEST_PHONES = '0199';

export const db = new pg.Client({
  connectionString:
    process.env.DATABASE_URL ??
    'postgres://paylink:paylink_dev_password@localhost:5432/paylink',
});

export async function start() {
  await db.connect();
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM user_accounts WHERE role = 'CUSTOMER' AND phone_number NOT LIKE $1`,
    [`${TEST_PHONES}%`],
  );
  if (rows[0].n > 0) {
    throw new Error(
      'This database has other customers. Run the test on its own stack (scripts/test-nfr.sh), never on the deployed one.',
    );
  }
}

/** A session like the one sign-in gives (JWT, HS256); signing in 1,500 people would measure scrypt. */
function session(userId, role) {
  const part = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: userId, role, iat: now, exp: now + 900 })}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

/** New customers with `amount` EGP each, written straight to the database. */
export async function customers(count, amount) {
  const { rows } = await db.query(
    `WITH last AS (
       SELECT COALESCE(max(substr(phone_number, 5)::int), 0) AS n
         FROM user_accounts WHERE phone_number LIKE $3
     ), people AS (
       INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
       SELECT $4 || lpad((last.n + i)::text, 7, '0'), 'no-sign-in', 'CUSTOMER', 'ACTIVE', 'BASIC'
         FROM last, generate_series(1, $1::int) AS i
       RETURNING id
     ), purses AS (
       INSERT INTO wallets (kind, user_account_id) SELECT 'CUSTOMER', id FROM people
       RETURNING id, user_account_id
     ), money AS (
       INSERT INTO ledger_entries (wallet_id, transaction_ref, bucket, amount, type, reason, actor)
       SELECT id, 'NFR-SEED', 'AVAILABLE', $2::numeric, 'TOPUP', 'test money', 'nfr-test' FROM purses
     )
     SELECT user_account_id AS id FROM purses`,
    [count, amount, `${TEST_PHONES}%`, TEST_PHONES],
  );
  return rows.map((r) => ({ id: r.id, token: session(r.id, 'CUSTOMER') }));
}

/** The demo billers of the web page; returns their service ids by name. */
export async function billers() {
  const { rows } = await db.query(
    `SELECT id FROM user_accounts WHERE role = 'ADMIN' LIMIT 1`,
  );
  const headers = {
    authorization: `Bearer ${session(rows[0].id, 'ADMIN')}`,
    'content-type': 'application/json',
  };
  for (const b of await (await fetch(`${BASE}/demo-billers.json`)).json()) {
    const res = await fetch(`${BASE}/admin/billers`, {
      method: 'POST',
      headers,
      body: JSON.stringify(b),
    });
    if (res.status !== 201 && res.status !== 409) {
      throw new Error(`could not add ${b.name}: ${await res.text()}`);
    }
  }
  const list = await (await fetch(`${BASE}/billers`, { headers })).json();
  return Object.fromEntries(list.map((b) => [b.name, b.services[0].id]));
}

const BILLS = {
  ElectroCo: [{ 'Meter number': '12345678901' }, '350.00'],
  AquaCo: [{ 'Account number': '20001' }, '120.00'],
  TopUpNet: [{ 'Mobile number': '01012345678' }, '50.00'],
};

/** One payment request, as the app sends it; never throws. */
export async function pay(customer, biller, serviceId) {
  const [inputValues, amount] = BILLS[biller];
  const started = performance.now();
  let status = 0;
  let body = {};
  try {
    const res = await fetch(`${BASE}/payments`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${customer.token}`,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ billerServiceId: serviceId, inputValues, amount }),
    });
    status = res.status;
    body = await res.json();
  } catch (error) {
    body = { code: String(error.cause?.code ?? error) };
  }
  return { biller, status, body, ms: performance.now() - started };
}

export async function setBiller(name, state) {
  const res = await fetch(`${BILLERS}/control/${name}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state }),
  });
  if (!res.ok) throw new Error(`control ${name}: ${await res.text()}`);
}

/** Waits until `check` returns a truthy value; false when time runs out. */
export async function until(check, seconds) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

export const states = async () =>
  Object.fromEntries(
    (
      await db.query(
        `SELECT state, count(*)::int AS n FROM payments GROUP BY state ORDER BY state`,
      )
    ).rows.map((r) => [r.state, r.n]),
  );

export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

/** NFR-1 after the storm: the money adds up, in the database's own decimals. */
export async function moneyChecks() {
  const { rows } = await db.query(`
    WITH b AS (
      SELECT w.id, w.kind,
             COALESCE(sum(l.amount) FILTER (WHERE l.bucket = 'AVAILABLE'), 0) AS available,
             COALESCE(sum(l.amount) FILTER (WHERE l.bucket = 'HELD'), 0) AS held
        FROM wallets w LEFT JOIN ledger_entries l ON l.wallet_id = w.id
       GROUP BY w.id, w.kind
    ), p AS (
      SELECT COALESCE(sum(amount) FILTER (WHERE state = 'Completed'), 0) AS bills,
             COALESCE(sum(fee) FILTER (WHERE state = 'Completed'), 0) AS fees,
             COALESCE(sum(total) FILTER (WHERE state IN ('FundsHeld', 'SentToBiller', 'Unknown')), 0) AS pending
        FROM payments
    ), seed AS (
      SELECT COALESCE(sum(amount), 0) AS total FROM ledger_entries WHERE transaction_ref = 'NFR-SEED'
    ), b2 AS (
      SELECT count(*) FILTER (WHERE available < 0 OR held < 0)::int AS negative,
             COALESCE(sum(available) FILTER (WHERE kind = 'CUSTOMER'), 0) AS customers,
             COALESCE(sum(held), 0) AS held,
             COALESCE(sum(available) FILTER (WHERE kind = 'FEE_INCOME'), 0) AS fee_income,
             COALESCE(sum(available) FILTER (WHERE kind = 'BILLER_PAYABLE'), 0) AS payable
        FROM b
    )
    SELECT b2.negative = 0 AS none_negative,
           b2.held = p.pending AS held_is_pending,
           b2.fee_income = p.fees AS fees_match,
           b2.payable = p.bills AS bills_match,
           b2.customers + b2.held + p.bills + p.fees = seed.total AS nothing_lost,
           (SELECT count(*) = count(DISTINCT transaction_ref) FROM ledger_entries
             WHERE type = 'CHARGE' AND bucket = 'HELD') AS charged_once
      FROM b2, p, seed`);
  const r = rows[0];
  return [
    ['no balance is below 0.00', r.none_negative],
    ['money on hold equals the payments in progress', r.held_is_pending],
    ['fee income equals the fees of completed payments', r.fees_match],
    ['owed to billers equals the completed bills', r.bills_match],
    ['customers + hold + bills + fees = the money put in', r.nothing_lost],
    ['every payment was charged once', r.charged_once],
  ];
}

/** Prints the result and ends the process: 1 when a check failed. */
export async function finish(title, facts, checks) {
  await db.end();
  const ok = checks.every(([, passed]) => passed);
  console.log(`\n### ${title}: ${ok ? 'PASSED' : 'FAILED'}\n`);
  for (const [name, value] of facts) console.log(`- ${name}: ${value}`);
  console.log('');
  for (const [name, passed] of checks) {
    console.log(`- ${passed ? 'ok' : 'FAIL'}: ${name}`);
  }
  process.exit(ok ? 0 : 1);
}
