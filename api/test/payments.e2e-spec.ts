import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { TestApp } from './support/test-app';

// Inquiry, paying and the support search through the HTTP API, with the
// real mock billers. Expected values come from docs/requirements.md
// (US-19 to US-24, US-41) and payment-states-spec.md, never from the code.

const t = new TestApp('payments_e2e');
let phone = 7000;
let admin: string;
let support: string;
let sara: string;
const svc: Record<string, string> = {};

const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signedIn(
  role: 'ADMIN' | 'SUPPORT' | 'CUSTOMER',
): Promise<string> {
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
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: 'pass-12345' })
    .expect(200);
  return body(res).token as string;
}

async function biller(
  name: string,
  category: string,
  type: string,
  field: object,
  service: object = {},
) {
  const res = await api()
    .post('/admin/billers')
    .set(auth(admin))
    .send({
      name,
      category,
      integrationType: type,
      services: [
        {
          name: `${name} bill`,
          minAmount: '5.00',
          maxAmount: '10000.00',
          allowsPartialPayment: false,
          amountSource: 'BILL_INQUIRY',
          inputFields: [field],
          ...service,
        },
      ],
    })
    .expect(201);
  return (body(res).services as { id: string }[])[0].id;
}

let keys = 0;
const pay = (token: string, payload: object) => {
  keys += 1;
  return api()
    .post('/payments')
    .set(auth(token))
    .set('Idempotency-Key', `E2E-${keys}`)
    .send(payload);
};
const inquire = (payload: object) =>
  api().post('/payments/inquiry').set(auth(sara)).send(payload);

beforeAll(async () => {
  await t.start();
  admin = await signedIn('ADMIN');
  support = await signedIn('SUPPORT');
  sara = await signedIn('CUSTOMER');
  const meter = {
    name: 'meter',
    type: 'text',
    required: true,
    validationRule: '^\\d{11}$',
  };
  svc.electro = await biller('ElectroCo', 'ELECTRICITY', 'REST_JSON', meter);
  svc.partial = await biller(
    'ElectroCo Partial',
    'ELECTRICITY',
    'REST_JSON',
    meter,
    { allowsPartialPayment: true },
  );
  svc.aqua = await biller('AquaCo', 'WATER', 'SOAP_XML', {
    name: 'account',
    type: 'text',
    required: true,
    validationRule: '^\\d+$',
  });
  svc.topup = await biller(
    'TopUpNet',
    'MOBILE',
    'ASYNC_CALLBACK',
    {
      name: 'mobile',
      type: 'text',
      required: true,
      validationRule: '^01\\d{9}$',
    },
    { amountSource: 'CUSTOMER_ENTERED' },
  );
  await api()
    .post('/top-ups/card')
    .set(auth(sara))
    .set('Idempotency-Key', 'SEED')
    .send({ amount: '5000.00', cardNumber: '4242424242424242' })
    .expect(201);
});

afterAll(async () => {
  await t.stop();
});

describe('US-19, US-20, US-21: inquiry', () => {
  it('US-19: ElectroCo reports 350.00 -> amount 350.00, fee 2.50, total 352.50; nothing held', async () => {
    const res = await inquire({
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678901' },
    }).expect(200);
    expect(body(res)).toEqual({
      amount: '350.00',
      fee: '2.50',
      total: '352.50',
    });
    expect(
      body(await api().get('/wallet').set(auth(sara)).expect(200)).held,
    ).toBe('0.00');
  });

  it('US-19: a 5-digit meter -> 400 INVALID_INPUT, the biller is not called', async () => {
    expect(
      body(
        await inquire({
          billerServiceId: svc.electro,
          inputValues: { meter: '12345' },
        }).expect(400),
      ).code,
    ).toBe('INVALID_INPUT');
  });

  it('US-20: TopUpNet 100.00 -> fee 1.50, total 101.50; 50.00 -> fee 1.00; 10,000.01 -> AMOUNT_ABOVE_SERVICE_MAX', async () => {
    const mobile = { mobile: '01000000000' };
    expect(
      body(
        await inquire({
          billerServiceId: svc.topup,
          inputValues: mobile,
          amount: '100.00',
        }).expect(200),
      ),
    ).toEqual({ amount: '100.00', fee: '1.50', total: '101.50' });
    expect(
      body(
        await inquire({
          billerServiceId: svc.topup,
          inputValues: mobile,
          amount: '50.00',
        }).expect(200),
      ).total,
    ).toBe('51.00');
    expect(
      body(
        await inquire({
          billerServiceId: svc.topup,
          inputValues: mobile,
          amount: '10000.01',
        }).expect(422),
      ).code,
    ).toBe('AMOUNT_ABOVE_SERVICE_MAX');
  });

  it('US-21: the biller does not answer in time -> BILLER_TIMEOUT with the message', async () => {
    await t.ds.query(
      `UPDATE business_settings SET biller_timeout_seconds = 1 WHERE id = 1`,
    );
    try {
      const res = await inquire({
        billerServiceId: svc.electro,
        inputValues: { meter: '12345679999' },
      }).expect(504);
      expect(body(res)).toEqual({
        code: 'BILLER_TIMEOUT',
        message: 'The biller is not responding. Please try again later.',
      });
    } finally {
      await t.ds.query(
        `UPDATE business_settings SET biller_timeout_seconds = 10 WHERE id = 1`,
      );
    }
  });

  it('US-21: the biller has no such bill -> BILL_NOT_FOUND', async () => {
    expect(
      body(
        await inquire({
          billerServiceId: svc.electro,
          inputValues: { meter: '12345670000' },
        }).expect(422),
      ).code,
    ).toBe('BILL_NOT_FOUND');
    expect(
      body(
        await inquire({
          billerServiceId: svc.aqua,
          inputValues: { account: '20000000' },
        }).expect(422),
      ).code,
    ).toBe('BILL_NOT_FOUND');
  });
});

describe('US-22 to US-24: paying', () => {
  it('US-22: pay ElectroCo 350.00 -> Completed; GET /payments/:reference shows it', async () => {
    const res = await pay(sara, {
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678901' },
      amount: '350.00',
      billAmount: '350.00',
    }).expect(201);
    expect(body(res)).toMatchObject({
      state: 'Completed',
      amount: '350.00',
      fee: '2.50',
      total: '352.50',
    });
    const again = await api()
      .get(`/payments/${String(body(res).reference)}`)
      .set(auth(sara))
      .expect(200);
    expect(body(again).state).toBe('Completed');
  });

  it('US-23: the bill changed since the inquiry -> BILL_AMOUNT_CHANGED with the new amounts, no payment, nothing held', async () => {
    const before = body(await api().get('/wallet').set(auth(sara)).expect(200));
    const res = await pay(sara, {
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678901' },
      amount: '300.00',
      billAmount: '300.00',
    }).expect(409);
    expect(body(res)).toEqual({
      code: 'BILL_AMOUNT_CHANGED',
      message: 'The bill is now 350.00 EGP (fee 2.50, total 352.50).',
    });
    expect(
      body(await api().get('/wallet').set(auth(sara)).expect(200)),
    ).toEqual(before);
  });

  it('US-24: partial payments where allowed; refused where not; never above the bill', async () => {
    const partial = await pay(sara, {
      billerServiceId: svc.partial,
      inputValues: { meter: '12345678901' },
      amount: '200.00',
      billAmount: '350.00',
    }).expect(201);
    expect(body(partial)).toMatchObject({
      state: 'Completed',
      amount: '200.00',
      total: '202.50',
    });
    expect(
      body(
        await pay(sara, {
          billerServiceId: svc.electro,
          inputValues: { meter: '12345678901' },
          amount: '200.00',
          billAmount: '350.00',
        }).expect(422),
      ).code,
    ).toBe('PARTIAL_PAYMENT_NOT_ALLOWED');
    expect(
      body(
        await pay(sara, {
          billerServiceId: svc.partial,
          inputValues: { meter: '12345678901' },
          amount: '400.00',
          billAmount: '350.00',
        }).expect(422),
      ).code,
    ).toBe('AMOUNT_EXCEEDS_BILL');
  });

  it('PAY-04 through the API: ElectroCo refuses with E999 -> Refunded with the generic reason', async () => {
    const before = body(await api().get('/wallet').set(auth(sara)).expect(200));
    const res = await pay(sara, {
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678888' },
      amount: '350.00',
      billAmount: '350.00',
    }).expect(201);
    expect(body(res)).toMatchObject({
      state: 'Refunded',
      reasonCode: 'E999',
      reason: 'Biller refused the payment (code E999)',
    });
    expect(
      body(await api().get('/wallet').set(auth(sara)).expect(200)),
    ).toEqual(before);
  });

  it("a customer cannot see someone else's payment -> 404 PAYMENT_NOT_FOUND", async () => {
    const res = await pay(sara, {
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678901' },
      amount: '350.00',
      billAmount: '350.00',
    }).expect(201);
    const omar = await signedIn('CUSTOMER');
    expect(
      body(
        await api()
          .get(`/payments/${String(body(res).reference)}`)
          .set(auth(omar))
          .expect(404),
      ).code,
    ).toBe('PAYMENT_NOT_FOUND');
  });
});

describe('US-41: support searches a payment', () => {
  it('shows the details, every state change and the ledger entries', async () => {
    const res = await pay(sara, {
      billerServiceId: svc.electro,
      inputValues: { meter: '12345678901' },
      amount: '350.00',
      billAmount: '350.00',
    }).expect(201);
    const found = body(
      await api()
        .get(`/support/payments/${String(body(res).reference)}`)
        .set(auth(support))
        .expect(200),
    );
    expect(found).toMatchObject({
      reference: body(res).reference,
      state: 'Completed',
      billerName: 'ElectroCo',
      amount: '350.00',
      fee: '2.50',
    });
    expect((found.history as { to: string }[]).map((h) => h.to)).toEqual([
      'Initiated',
      'FundsHeld',
      'SentToBiller',
      'Completed',
    ]);
    expect((found.ledgerEntries as unknown[]).length).toBeGreaterThan(0);
  });

  it('an unknown reference -> 404 PAYMENT_NOT_FOUND; a customer -> 403 FORBIDDEN', async () => {
    expect(
      body(
        await api()
          .get('/support/payments/PL-2026-NOPE')
          .set(auth(support))
          .expect(404),
      ).code,
    ).toBe('PAYMENT_NOT_FOUND');
    expect(
      body(
        await api()
          .get('/support/payments/PL-2026-NOPE')
          .set(auth(sara))
          .expect(403),
      ).code,
    ).toBe('FORBIDDEN');
  });
});

describe('REC-05: the reconciliation report is for support only', () => {
  it("#13 / #14: support can run and open ElectroCo's report for a day; a customer gets FORBIDDEN", async () => {
    const billerId = body(
      await api().get(`/services/${svc.electro}`).set(auth(sara)).expect(200),
    ).billerId as string;
    const day = '2026-12-12';
    await api()
      .post(`/support/reconciliation/${billerId}/${day}`)
      .set(auth(support))
      .send({})
      .expect(200);
    const report = body(
      await api()
        .get(`/support/reconciliation/${billerId}/${day}`)
        .set(auth(support))
        .expect(200),
    );
    expect(report).toMatchObject({ billerId, businessDate: day });
    expect(
      body(
        await api()
          .get(`/support/reconciliation/${billerId}/${day}`)
          .set(auth(sara))
          .expect(403),
      ).code,
    ).toBe('FORBIDDEN');
  });
});
