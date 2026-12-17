import { createHmac } from 'node:crypto';
import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { TestApp } from './support/test-app';

// TopUpNet callbacks through the HTTP API (US-32, hard case 6). Expected
// values come from docs/spec/topupnet-callbacks-spec.md ("#n" = its
// chosen-values rows), never from the code. Each test pays a 100.00
// TopUpNet top-up (fee 1.50, total 101.50) from 1,000.00, so it starts
// SentToBiller with 101.50 held.

const t = new TestApp('callbacks_e2e');
const SECRET = () => process.env.TOPUPNET_SECRET ?? '';
let phone = 8000;
let admin: string;
let topUpNet: string;

const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signedIn(role: 'ADMIN' | 'CUSTOMER'): Promise<string> {
  phone += 1;
  const phoneNumber = `01${String(phone).padStart(9, '0')}`;
  const [u]: { id: string }[] = await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING id`,
    [
      phoneNumber,
      hashPassword('pass-12345'),
      role,
      role === 'CUSTOMER' ? 'BASIC' : null,
    ],
  );
  if (role === 'CUSTOMER') {
    await t.ds.query(
      `INSERT INTO wallets (kind, user_account_id) VALUES ('CUSTOMER', $1)`,
      [u.id],
    );
  }
  return body(
    await api()
      .post('/auth/sign-in')
      .send({ phoneNumber, password: 'pass-12345' })
      .expect(200),
  ).token as string;
}

/** Sara with 1,000.00 and a TopUpNet top-up of 100.00 waiting for its callback. */
async function sentTopUp() {
  const sara = await signedIn('CUSTOMER');
  await api()
    .post('/top-ups/card')
    .set(auth(sara))
    .set('Idempotency-Key', 'SEED')
    .send({ amount: '1000.00', cardNumber: '4242424242424242' })
    .expect(201);
  const res = await api()
    .post('/payments')
    .set(auth(sara))
    .set('Idempotency-Key', 'TOPUP-1')
    .send({
      billerServiceId: topUpNet,
      inputValues: { mobile: '01000000000' },
      amount: '100.00',
    })
    .expect(201);
  expect(body(res).state).toBe('SentToBiller');
  return {
    sara,
    reference: body(res).reference as string,
    id: body(res).id as string,
  };
}

function callback(
  payload: object,
  sign: 'right' | 'none' | 'wrong' = 'right',
  raw = JSON.stringify(payload),
) {
  const req = api()
    .post('/callbacks/topupnet')
    .set('content-type', 'application/json');
  if (sign !== 'none') {
    const signature = createHmac(
      'sha256',
      sign === 'right' ? SECRET() : 'not-the-secret',
    )
      .update(raw)
      .digest('hex');
    req.set('x-topupnet-signature', signature);
  }
  return req.send(raw);
}

const wallet = async (token: string) =>
  body(await api().get('/wallet').set(auth(token)).expect(200));
const payment = async (token: string, reference: string) =>
  body(await api().get(`/payments/${reference}`).set(auth(token)).expect(200));
const feeIncome = async () => {
  const [r]: { total: string }[] = await t.ds.query(
    `SELECT COALESCE(SUM(e.amount), 0)::text AS total FROM ledger_entries e JOIN wallets w ON w.id = e.wallet_id WHERE w.kind = 'FEE_INCOME'`,
  );
  return Number(r.total);
};

beforeAll(async () => {
  await t.start();
  admin = await signedIn('ADMIN');
  const res = await api()
    .post('/admin/billers')
    .set(auth(admin))
    .send({
      name: 'TopUpNet',
      category: 'MOBILE',
      integrationType: 'ASYNC_CALLBACK',
      services: [
        {
          name: 'Prepaid credit',
          minAmount: '5.00',
          maxAmount: '10000.00',
          allowsPartialPayment: false,
          amountSource: 'CUSTOMER_ENTERED',
          inputFields: [
            {
              name: 'mobile',
              type: 'text',
              required: true,
              validationRule: '^01\\d{9}$',
            },
          ],
        },
      ],
    })
    .expect(201);
  topUpNet = (body(res).services as { id: string }[])[0].id;
});

afterAll(async () => {
  await t.stop();
});

describe('CB-01, CB-07: the first callback decides', () => {
  it('#1 / #19: "success" -> 200, Completed; held 0.00, available 898.50; fee income +1.50', async () => {
    const { sara, reference } = await sentTopUp();
    const fee = await feeIncome();
    await callback({ reference, result: 'success' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Completed');
    expect(await wallet(sara)).toEqual({ available: '898.50', held: '0.00' });
    expect((await feeIncome()) - fee).toBeCloseTo(1.5);
  });

  it('#2: "failed" -> Failed -> Refunded; available 1,000.00; no fee income', async () => {
    const { sara, reference } = await sentTopUp();
    const fee = await feeIncome();
    await callback({ reference, result: 'failed', errorCode: 'T05' }).expect(
      200,
    );
    expect((await payment(sara, reference)).state).toBe('Refunded');
    expect(await wallet(sara)).toEqual({ available: '1000.00', held: '0.00' });
    expect(await feeIncome()).toBe(fee);
  });
});

describe('CB-02, CB-03: duplicates (hard case 6)', () => {
  it('#3 / #4 / #18: after "success", more "success" callbacks -> 200, nothing changes, one fee', async () => {
    const { sara, reference } = await sentTopUp();
    const fee = await feeIncome();
    for (let i = 0; i < 5; i += 1) {
      await callback({ reference, result: 'success' }).expect(200);
    }
    expect(await wallet(sara)).toEqual({ available: '898.50', held: '0.00' });
    expect((await feeIncome()) - fee).toBeCloseTo(1.5);
  });

  it('#5: after "failed", a 2nd "failed" -> still Refunded, refunded once', async () => {
    const { sara, reference } = await sentTopUp();
    await callback({ reference, result: 'failed' }).expect(200);
    await callback({ reference, result: 'failed' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Refunded');
    expect((await wallet(sara)).available).toBe('1000.00');
  });

  it('#6 / #7: 10 "success" callbacks at the same moment -> one charge, one fee', async () => {
    const { sara, reference } = await sentTopUp();
    const fee = await feeIncome();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        callback({ reference, result: 'success' }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(await wallet(sara)).toEqual({ available: '898.50', held: '0.00' });
    expect((await feeIncome()) - fee).toBeCloseTo(1.5);
  });
});

describe('CB-04, CB-05: unknown references and conflicts', () => {
  it('#8: a callback for PL-2026-999999 -> 404 PAYMENT_NOT_FOUND', async () => {
    expect(
      body(
        await callback({
          reference: 'PL-2026-999999',
          result: 'success',
        }).expect(404),
      ).code,
    ).toBe('PAYMENT_NOT_FOUND');
  });

  it('#9: an empty reference -> 404 PAYMENT_NOT_FOUND', async () => {
    expect(
      body(await callback({ reference: '', result: 'success' }).expect(404))
        .code,
    ).toBe('PAYMENT_NOT_FOUND');
  });

  it('#10: "failed" after Completed -> 200, still Completed, flagged for reconciliation', async () => {
    const { sara, reference, id } = await sentTopUp();
    await callback({ reference, result: 'success' }).expect(200);
    await callback({ reference, result: 'failed' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Completed');
    expect((await wallet(sara)).available).toBe('898.50');
    // The conflict travels as an event to Reconciliation (event-driven),
    // so its row appears just after the HTTP answer.
    let flags: unknown[] = [];
    for (let i = 0; i < 40 && flags.length === 0; i += 1) {
      flags = await t.ds.query(
        `SELECT 1 FROM reconciliation_differences WHERE payment_id = $1 AND type = 'CONFLICTING_CALLBACK'`,
        [id],
      );
      if (flags.length === 0) await new Promise((r) => setTimeout(r, 50));
    }
    expect(flags).toHaveLength(1);
  });

  it('#11: "success" after Refunded -> still Refunded, no charge', async () => {
    const { sara, reference } = await sentTopUp();
    await callback({ reference, result: 'failed' }).expect(200);
    await callback({ reference, result: 'success' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Refunded');
    expect((await wallet(sara)).available).toBe('1000.00');
  });
});

describe('CB-06: a callback resolves an Unknown payment (US-31)', () => {
  it('#14: Unknown, then "success" -> Completed, held 0.00', async () => {
    const { sara, reference, id } = await sentTopUp();
    await t.app.get(PaymentProcessor).toUnknown(id);
    await callback({ reference, result: 'success' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Completed');
    expect((await wallet(sara)).held).toBe('0.00');
  });

  it('#15: Unknown, then "failed" -> Refunded, available 1,000.00', async () => {
    const { sara, reference, id } = await sentTopUp();
    await t.app.get(PaymentProcessor).toUnknown(id);
    await callback({ reference, result: 'failed' }).expect(200);
    expect((await payment(sara, reference)).state).toBe('Refunded');
    expect((await wallet(sara)).available).toBe('1000.00');
  });
});

describe('CB-08: the signature is checked first', () => {
  it('#20: no signature -> 401, still SentToBiller, held 101.50', async () => {
    const { sara, reference } = await sentTopUp();
    expect(
      body(await callback({ reference, result: 'success' }, 'none').expect(401))
        .code,
    ).toBe('INVALID_SIGNATURE');
    expect((await payment(sara, reference)).state).toBe('SentToBiller');
    expect((await wallet(sara)).held).toBe('101.50');
  });

  it('#21: signed with a wrong secret -> 401', async () => {
    const { sara, reference } = await sentTopUp();
    await callback({ reference, result: 'success' }, 'wrong').expect(401);
    expect((await payment(sara, reference)).state).toBe('SentToBiller');
  });

  it('#22: the body changed after signing -> 401', async () => {
    const { sara, reference } = await sentTopUp();
    const signed = JSON.stringify({ reference, result: 'success' });
    const signature = createHmac('sha256', SECRET())
      .update(signed)
      .digest('hex');
    await api()
      .post('/callbacks/topupnet')
      .set('content-type', 'application/json')
      .set('x-topupnet-signature', signature)
      .send(JSON.stringify({ reference, result: 'failed' }))
      .expect(401);
    expect((await payment(sara, reference)).state).toBe('SentToBiller');
  });

  it('#23: an unsigned callback for an unknown reference -> 401, not 404', async () => {
    await callback(
      { reference: 'PL-2026-999999', result: 'success' },
      'none',
    ).expect(401);
  });
});
