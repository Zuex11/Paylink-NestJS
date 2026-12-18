import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { NotificationsService } from '../src/notifications/notifications.service';
import { DomainEvents } from '../src/shared/events/domain-events';
import { TestApp } from './support/test-app';

// Must stories checked against their acceptance criteria in
// docs/requirements.md: US-04 (history), US-12 (corrections), US-41
// (support search) and US-46 / NFR-5 (audit). Expected values come from
// there, never from the code.

const t = new TestApp('stories_e2e');
const api = () => request(t.server);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
let phone = 8000;
let support: Person;
let admin: Person;
let electro: string;
let billerId: string;

interface Person {
  id: string;
  token: string;
  phone: string;
  wallet: string;
}

async function person(role: string, available = '0.00'): Promise<Person> {
  phone += 1;
  const phoneNumber = `01${String(phone).padStart(9, '0')}`;
  const [u]: { id: string }[] = await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING id`,
    [
      phoneNumber,
      hashPassword('pass-12345'),
      role,
      role === 'CUSTOMER' ? 'VERIFIED' : null,
    ],
  );
  let wallet = '';
  if (role === 'CUSTOMER') {
    const [w]: { id: string }[] = await t.ds.query(
      `INSERT INTO wallets (kind, user_account_id) VALUES ('CUSTOMER', $1) RETURNING id`,
      [u.id],
    );
    wallet = w.id;
  }
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: 'pass-12345' })
    .expect(200);
  const { token } = res.body as { token: string };
  const who = { id: u.id, token, phone: phoneNumber, wallet };
  if (available !== '0.00') await topUp(who, available);
  return who;
}

const topUp = (who: Person, amount: string) =>
  api()
    .post('/top-ups/card')
    .set(auth(who.token))
    .set('Idempotency-Key', randomUUID())
    .send({ amount, cardNumber: '4242424242424242' })
    .expect(201);

async function pay(who: Person, meter = '12345678901') {
  const res = await api()
    .post('/payments')
    .set(auth(who.token))
    .set('Idempotency-Key', randomUUID())
    .send({
      billerServiceId: electro,
      inputValues: { meter },
      amount: '350.00',
    })
    .expect(201);
  return res.body as { reference: string; state: string };
}

interface History {
  page: number;
  pages: number;
  totalItems: number;
  items: {
    type: string;
    biller: string | null;
    reference: string;
    amount: string;
    status: string;
    at: string;
  }[];
}
const history = async (who: Person, query = '') =>
  (await api().get(`/wallet/history${query}`).set(auth(who.token)).expect(200))
    .body as History;

beforeAll(async () => {
  await t.start();
  support = await person('SUPPORT');
  admin = await person('ADMIN');
  const res = await api()
    .post('/admin/billers')
    .set(auth(admin.token))
    .send({
      name: 'ElectroCo',
      category: 'ELECTRICITY',
      integrationType: 'REST_JSON',
      services: [
        {
          name: 'Electricity bill',
          minAmount: '5.00',
          maxAmount: '10000.00',
          allowsPartialPayment: false,
          amountSource: 'BILL_INQUIRY',
          inputFields: [
            {
              name: 'meter',
              type: 'text',
              required: true,
              validationRule: '^\\d{11}$',
            },
          ],
        },
      ],
    })
    .expect(201);
  const biller = res.body as { id: string; services: { id: string }[] };
  billerId = biller.id;
  electro = biller.services[0].id;
});
afterAll(() => t.stop());

describe('US-04: transaction history', () => {
  it('40 transactions: page 1 has the 15 newest, 40 items, 3 pages; page 3 has the last 10', async () => {
    const sara = await person('CUSTOMER');
    for (let i = 1; i <= 40; i += 1) await topUp(sara, `${i + 10}.00`);
    const first = await history(sara);
    expect([first.page, first.pages, first.totalItems]).toEqual([1, 3, 40]);
    expect(first.items).toHaveLength(15);
    expect(first.items[0].amount).toBe('50.00'); // the last one made
    expect(first.items[14].amount).toBe('36.00');
    const third = await history(sara, '?page=3');
    expect(third.items).toHaveLength(10);
    expect(third.items[9].amount).toBe('11.00'); // the first one made
  });

  it('a completed payment is one line with type, biller, amount, status and date', async () => {
    const sara = await person('CUSTOMER', '1000.00');
    const { reference } = await pay(sara);
    const { items, totalItems } = await history(sara);
    expect(totalItems).toBe(2);
    expect(items[0]).toEqual({
      type: 'PAYMENT',
      biller: 'ElectroCo',
      reference,
      amount: '-352.50',
      status: 'Completed',
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as string,
    });
    expect(items[1]).toMatchObject({ type: 'TOP_UP', amount: '1000.00' });
  });

  it('a refused payment shows Refunded; a customer sees only their own lines', async () => {
    const sara = await person('CUSTOMER', '1000.00');
    const omar = await person('CUSTOMER');
    await pay(sara, '12345678888');
    expect((await history(sara)).items[0]).toMatchObject({
      type: 'PAYMENT',
      status: 'Refunded',
    });
    expect(await history(omar)).toEqual({
      page: 1,
      pages: 0,
      totalItems: 0,
      items: [],
    });
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'page=%s -> 400 INVALID_INPUT',
    async (page) => {
      const sara = await person('CUSTOMER');
      const res = await api()
        .get(`/wallet/history?page=${page}`)
        .set(auth(sara.token))
        .expect(400);
      expect(res.body).toMatchObject({ code: 'INVALID_INPUT' });
    },
  );
});

describe('US-12, WAL-02, WAL-07: a correction is a new entry, made by support', () => {
  const correct = (
    who: Person,
    body: object,
    key: string | null = randomUUID(),
  ) => {
    const req = api().post('/support/corrections').set(auth(who.token));
    if (key) void req.set('Idempotency-Key', key);
    return req.send(body);
  };

  it('500.00 credited by mistake, 100.00 left: reversed 100.00, owed 400.00, with an audit record', async () => {
    const sara = await person('CUSTOMER', '100.00');
    const body = {
      customerPhone: sara.phone,
      amount: '500.00',
      reason: 'credited twice',
    };
    const key = randomUUID();
    const res = await correct(support, body, key).expect(201);
    expect(res.body).toEqual({ available: '0.00', owed: '400.00' });
    // The same request again: applied once.
    await correct(support, body, key).expect(201);
    const [a]: { actor: string; reason: string; n: string }[] =
      await t.ds.query(
        `SELECT min(actor) AS actor, min(reason) AS reason, count(*) AS n FROM audit_records
          WHERE action = 'WALLET_CORRECTION' AND entity_id = $1`,
        [sara.wallet],
      );
    expect(a).toEqual({ actor: support.id, reason: 'credited twice', n: '1' });
    expect((await history(sara)).items[0]).toMatchObject({
      type: 'CORRECTION',
      amount: '-500.00',
    });
  });

  it('no reason -> 422; no key -> 400; unknown customer -> 404; a customer or admin -> 403', async () => {
    const sara = await person('CUSTOMER', '100.00');
    const ok = { customerPhone: sara.phone, amount: '50.00', reason: 'x' };
    await correct(support, { ...ok, reason: ' ' }).expect(422);
    await correct(support, ok, null).expect(400);
    await correct(support, { ...ok, customerPhone: '01999999999' }).expect(404);
    await correct(sara, ok).expect(403);
    await correct(admin, ok).expect(403);
    const res = await api().get('/wallet').set(auth(sara.token)).expect(200);
    expect(res.body).toMatchObject({ available: '100.00' });
  });
});

it("US-41: support sees the payment's notifications", async () => {
  const sara = await person('CUSTOMER', '1000.00');
  const { reference } = await pay(sara);
  await t.app.get(DomainEvents).idle();
  await t.app.get(NotificationsService).idle();
  const res = await api()
    .get(`/support/payments/${reference}`)
    .set(auth(support.token))
    .expect(200);
  const { notifications } = res.body as {
    notifications: { channel: string; status: string; message: string }[];
  };
  expect(notifications.map((n) => [n.channel, n.status])).toEqual([
    ['PUSH', 'DELIVERED'],
    ['SMS', 'DELIVERED'],
  ]);
  expect(notifications[1].message).toContain(reference);
});

describe('US-46, NFR-5: 100% of money movements and admin actions are recorded', () => {
  it('100 payments and top-ups: every movement has its entries, each with who, when and why', async () => {
    const people = await Promise.all(
      Array.from({ length: 20 }, () => person('CUSTOMER')),
    );
    const since = new Date(Date.now() - 1);
    // Per customer: 2 top-ups, 2 completed payments, 1 refunded: 5 x 20.
    await Promise.all(
      people.map(async (p) => {
        await topUp(p, '1000.00');
        await topUp(p, '500.00');
        await pay(p);
        await pay(p);
        await pay(p, '12345678888');
      }),
    );
    const rows: { type: string; n: string }[] = await t.ds.query(
      `SELECT type, count(DISTINCT transaction_ref) AS n FROM ledger_entries
        WHERE created_at >= $1 GROUP BY type ORDER BY type`,
      [since],
    );
    expect(rows.map((r) => [r.type, Number(r.n)])).toEqual([
      ['CHARGE', 40],
      ['FEE', 40],
      ['HOLD', 60],
      ['RELEASE', 20],
      ['TOPUP', 40],
    ]);
    const [gaps]: { n: string }[] = await t.ds.query(
      `SELECT count(*) AS n FROM ledger_entries
        WHERE trim(actor) = '' OR trim(reason) = '' OR trim(transaction_ref) = ''`,
    );
    expect(Number(gaps.n)).toBe(0);
  });

  it('admin and support actions have an audit record with the old value, the new value and why', async () => {
    const sara = await person('CUSTOMER');
    const act = (path: string, who: Person) =>
      api()
        .post(path)
        .set(auth(who.token))
        .send({ reason: 'audit test' })
        .expect(200);
    await act(`/admin/billers/${billerId}/disable`, admin);
    await act(`/admin/billers/${billerId}/enable`, admin);
    await act(`/support/accounts/${sara.id}/block`, support);
    await act(`/support/accounts/${sara.id}/unblock`, support);
    const rows: object[] = await t.ds.query(
      `SELECT action, actor, old_value, new_value FROM audit_records
        WHERE reason = 'audit test' ORDER BY at`,
    );
    const row = (action: string, who: Person, from: string, to: string) => ({
      action,
      actor: who.id,
      old_value: from,
      new_value: to,
    });
    expect(rows).toEqual([
      row('BILLER_DISABLED', admin, 'ACTIVE', 'DISABLED'),
      row('BILLER_ENABLED', admin, 'DISABLED', 'ACTIVE'),
      row('ACCOUNT_BLOCKED', support, 'ACTIVE', 'BLOCKED'),
      row('ACCOUNT_UNBLOCKED', support, 'BLOCKED', 'ACTIVE'),
    ]);
  });

  it.each(['audit_records', 'ledger_entries'])(
    '%s: nobody can change or delete a row, not even with SQL',
    async (table) => {
      await expect(
        t.ds.query(`UPDATE ${table} SET reason = 'changed'`),
      ).rejects.toThrow(/APPEND_ONLY/);
      await expect(t.ds.query(`DELETE FROM ${table}`)).rejects.toThrow(
        /APPEND_ONLY/,
      );
    },
  );
});
