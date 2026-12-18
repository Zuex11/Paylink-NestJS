import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { MockSmsProvider } from '../src/accounts/sms.provider';
import { TestApp } from './support/test-app';

// Accounts, sign-in, wallet views and top-ups through the real HTTP API on
// a real PostgreSQL 17. Expected values come from docs/requirements.md
// (US-xx acceptance criteria, decisions A2, C4, D3, D11) and
// idempotency-spec.md (IDEM-05, IDEM-08: #10, #11, #21), never from the code.

const t = new TestApp('accounts_e2e');
let phone = 1000;
const nextPhone = () => `01${String((phone += 1)).padStart(9, '0')}`;
const PASSWORD = 'Sara-pass-123';
/** D2: any card number ending in 0000 is declined. */
const DECLINED_CARD = '4111111111110000';
const GOOD_CARD = '4242424242424242';

beforeAll(async () => {
  await t.start();
});

afterAll(async () => {
  await t.stop();
});

const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;

function lastOtpFor(phoneNumber: string): string {
  const sms = t.app.get(MockSmsProvider);
  const message = [...sms.sent].reverse().find((s) => s.to === phoneNumber);
  return /(\d{6})/.exec(message?.text ?? '')?.[1] ?? '';
}

/** Registers, verifies the OTP and signs in; returns the session token. */
async function activeCustomer(): Promise<{
  phone: string;
  token: string;
  id: string;
}> {
  const phoneNumber = nextPhone();
  const reg = await api()
    .post('/auth/register')
    .send({ phoneNumber, password: PASSWORD })
    .expect(201);
  await api()
    .post('/auth/verify-otp')
    .send({ phoneNumber, otp: lastOtpFor(phoneNumber) })
    .expect(200);
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: PASSWORD })
    .expect(200);
  return {
    phone: phoneNumber,
    token: body(res).token as string,
    id: body(reg).id as string,
  };
}

/** An agent or support employee, created directly (no admin endpoints yet). */
async function staff(role: 'AGENT' | 'SUPPORT', float = '1000.00') {
  const phoneNumber = nextPhone();
  const [u]: { id: string }[] = await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id`,
    [phoneNumber, hashPassword(PASSWORD), role],
  );
  if (role === 'AGENT') {
    const [w]: { id: string }[] = await t.ds.query(
      `INSERT INTO wallets (kind, user_account_id) VALUES ('AGENT_FLOAT', $1) RETURNING id`,
      [u.id],
    );
    await t.ds.query(
      `INSERT INTO ledger_entries (wallet_id, transaction_ref, bucket, amount, type, reason, actor)
       VALUES ($1, 'SEED', 'AVAILABLE', $2, 'TOPUP', 'starting float', 'test')`,
      [w.id, float],
    );
  }
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: PASSWORD })
    .expect(200);
  return { id: u.id, phone: phoneNumber, token: body(res).token as string };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const wallet = async (token: string) =>
  body(await api().get('/wallet').set(auth(token)).expect(200));
const cardTopUp = (
  token: string,
  amount: string,
  key: string | null,
  card = GOOD_CARD,
) => {
  const req = api().post('/top-ups/card').set(auth(token));
  if (key !== null) req.set('Idempotency-Key', key);
  return req.send({ amount, cardNumber: card });
};

describe('US-01: register', () => {
  it('creates a basic, pending account with a 0.00 / 0.00 wallet', async () => {
    const phoneNumber = nextPhone();
    const res = await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD, email: 'sara@example.com' })
      .expect(201);
    expect(body(res)).toMatchObject({
      status: 'PENDING_VERIFICATION',
      verificationLevel: 'BASIC',
    });
    const [w]: { n: string }[] = await t.ds.query(
      `SELECT count(*) AS n FROM wallets WHERE user_account_id = $1 AND kind = 'CUSTOMER'`,
      [body(res).id],
    );
    expect(w.n).toBe('1');
  });

  it('stores a hash, never the plain password', async () => {
    const phoneNumber = nextPhone();
    await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD })
      .expect(201);
    const [u]: { password_hash: string }[] = await t.ds.query(
      `SELECT password_hash FROM user_accounts WHERE phone_number = $1`,
      [phoneNumber],
    );
    expect(u.password_hash).not.toContain(PASSWORD);
    expect(u.password_hash).toMatch(/^scrypt\$/);
  });

  it('a phone number already registered -> 409 PHONE_ALREADY_REGISTERED, nothing created', async () => {
    const phoneNumber = nextPhone();
    await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD })
      .expect(201);
    const res = await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD })
      .expect(409);
    expect(body(res).code).toBe('PHONE_ALREADY_REGISTERED');
    const [c]: { n: string }[] = await t.ds.query(
      `SELECT count(*) AS n FROM user_accounts WHERE phone_number = $1`,
      [phoneNumber],
    );
    expect(c.n).toBe('1');
  });

  it('an email in a wrong format -> 400 INVALID_INPUT', async () => {
    const res = await api()
      .post('/auth/register')
      .send({
        phoneNumber: nextPhone(),
        password: PASSWORD,
        email: 'not-an-email',
      })
      .expect(400);
    expect(body(res).code).toBe('INVALID_INPUT');
  });
});

describe('US-02: verify the phone with an OTP (D3: mock SMS provider)', () => {
  it('a wrong OTP -> 400 INVALID_OTP, still pending; the right one -> active', async () => {
    const phoneNumber = nextPhone();
    await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD })
      .expect(201);
    const otp = lastOtpFor(phoneNumber);
    expect(otp).toMatch(/^\d{6}$/);
    const wrong = otp === '000000' ? '111111' : '000000';
    expect(
      body(
        await api()
          .post('/auth/verify-otp')
          .send({ phoneNumber, otp: wrong })
          .expect(400),
      ).code,
    ).toBe('INVALID_OTP');
    const ok = await api()
      .post('/auth/verify-otp')
      .send({ phoneNumber, otp })
      .expect(200);
    expect(body(ok).status).toBe('ACTIVE');
  });
});

describe('US-50: sign in (D11)', () => {
  it('the right password gives a session; requests with it are that customer', async () => {
    const sara = await activeCustomer();
    expect(await wallet(sara.token)).toEqual({
      available: '0.00',
      held: '0.00',
    });
  });

  it('a wrong password and an unknown phone give the same INVALID_CREDENTIALS', async () => {
    const sara = await activeCustomer();
    const a = await api()
      .post('/auth/sign-in')
      .send({ phoneNumber: sara.phone, password: 'wrong-pass-1' })
      .expect(401);
    const b = await api()
      .post('/auth/sign-in')
      .send({ phoneNumber: '01999999999', password: PASSWORD })
      .expect(401);
    expect(body(a)).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Phone number or password is incorrect',
    });
    expect(body(b)).toEqual(body(a));
  });

  it('a pending account with the right password -> 403 ACCOUNT_NOT_VERIFIED', async () => {
    const phoneNumber = nextPhone();
    await api()
      .post('/auth/register')
      .send({ phoneNumber, password: PASSWORD })
      .expect(201);
    expect(
      body(
        await api()
          .post('/auth/sign-in')
          .send({ phoneNumber, password: PASSWORD })
          .expect(403),
      ).code,
    ).toBe('ACCOUNT_NOT_VERIFIED');
  });

  it('no token -> 401 UNAUTHENTICATED', async () => {
    expect(body(await api().get('/wallet').expect(401)).code).toBe(
      'UNAUTHENTICATED',
    );
  });

  it('a session older than 15 minutes -> 401 SESSION_EXPIRED', async () => {
    const sara = await activeCustomer();
    const now = Math.floor(Date.now() / 1000);
    const old = t.app.get(JwtService).sign({
      sub: sara.id,
      role: 'CUSTOMER',
      iat: now - 16 * 60,
    });
    expect(
      body(await api().get('/wallet').set(auth(old)).expect(401)).code,
    ).toBe('SESSION_EXPIRED');
  });

  it('5 wrong passwords, then the right one -> 403 ACCOUNT_LOCKED; after 15 minutes it works', async () => {
    const sara = await activeCustomer();
    for (let i = 0; i < 5; i += 1) {
      await api()
        .post('/auth/sign-in')
        .send({ phoneNumber: sara.phone, password: 'wrong-pass-1' })
        .expect(401);
    }
    const locked = await api()
      .post('/auth/sign-in')
      .send({ phoneNumber: sara.phone, password: PASSWORD })
      .expect(403);
    expect(body(locked)).toEqual({
      code: 'ACCOUNT_LOCKED',
      message: 'Too many attempts. Try again in 15 minutes',
    });
    await t.ds.query(
      `UPDATE user_accounts SET sign_in_locked_until = now() - interval '1 second' WHERE phone_number = $1`,
      [sara.phone],
    );
    await api()
      .post('/auth/sign-in')
      .send({ phoneNumber: sara.phone, password: PASSWORD })
      .expect(200);
  });
});

describe('US-05, US-06, US-09, US-10: card top-ups', () => {
  it('US-05 / IDEM #10: 500.00 with key K1 -> available 500.00, one TOPUP entry; K1 again -> applied once', async () => {
    const sara = await activeCustomer();
    const first = await cardTopUp(sara.token, '500.00', 'K1').expect(201);
    const again = await cardTopUp(sara.token, '500.00', 'K1').expect(201);
    expect(body(again).id).toBe(body(first).id);
    expect(await wallet(sara.token)).toEqual({
      available: '500.00',
      held: '0.00',
    });
    const { items } = (
      await api().get('/wallet/history').set(auth(sara.token)).expect(200)
    ).body as { items: { type: string; amount: string }[] };
    expect(items.map((i) => [i.type, i.amount])).toEqual([
      ['TOP_UP', '500.00'],
    ]);
  });

  it('IDEM #11: K1 again with 700.00 -> 409 IDEMPOTENCY_KEY_REUSED, still 500.00', async () => {
    const sara = await activeCustomer();
    await cardTopUp(sara.token, '500.00', 'K1').expect(201);
    expect(
      body(await cardTopUp(sara.token, '700.00', 'K1').expect(409)).code,
    ).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await wallet(sara.token)).available).toBe('500.00');
  });

  it('IDEM-08: no Idempotency-Key header -> 400 INVALID_INPUT, nothing credited', async () => {
    const sara = await activeCustomer();
    expect(
      body(await cardTopUp(sara.token, '500.00', null).expect(400)).code,
    ).toBe('INVALID_INPUT');
    expect((await wallet(sara.token)).available).toBe('0.00');
  });

  it('US-06: a declined card -> 422 CARD_DECLINED, no credit entry', async () => {
    const sara = await activeCustomer();
    await cardTopUp(sara.token, '100.00', 'K0').expect(201);
    expect(
      body(
        await cardTopUp(sara.token, '500.00', 'K1', DECLINED_CARD).expect(422),
      ).code,
    ).toBe('CARD_DECLINED');
    expect((await wallet(sara.token)).available).toBe('100.00');
  });

  it.each([
    ['4000000000000000', 422],
    ['5555555555550000', 422],
    ['4111111111110001', 201],
    ['4111111111100000', 422],
    ['4000000000000002', 201],
  ])(
    'D2: card %s -> %i (declined only when it ends in 0000)',
    async (card, status) => {
      const sara = await activeCustomer();
      await cardTopUp(sara.token, '500.00', 'D2', card).expect(status);
      expect((await wallet(sara.token)).available).toBe(
        status === 201 ? '500.00' : '0.00',
      );
    },
  );

  it('US-09: 4.99 and 70,000.01 refused with their messages; 5.00 and 70,000.00 accepted', async () => {
    const sara = await activeCustomer();
    expect(body(await cardTopUp(sara.token, '4.99', 'L1').expect(422))).toEqual(
      {
        code: 'AMOUNT_BELOW_MINIMUM',
        message: 'The minimum top-up is 5.00 EGP.',
      },
    );
    expect(
      body(await cardTopUp(sara.token, '70000.01', 'L2').expect(422)),
    ).toEqual({
      code: 'AMOUNT_ABOVE_MAXIMUM',
      message: 'The maximum top-up is 70,000.00 EGP.',
    });
    await cardTopUp(sara.token, '5.00', 'L3').expect(201);
    await cardTopUp(sara.token, '70000.00', 'L4').expect(201);
    expect((await wallet(sara.token)).available).toBe('70005.00');
  });
});

describe('US-07, US-08: agent cash top-ups (WAL-04, IDEM #21)', () => {
  const cash = (
    agentToken: string,
    customerPhone: string,
    amount: string,
    key: string,
  ) =>
    api()
      .post('/top-ups/cash')
      .set(auth(agentToken))
      .set('Idempotency-Key', key)
      .send({ customerPhone, amount });

  it('US-07 / #21: float 1,000.00, 300.00 for Sara with A1, then A1 again -> Sara 300.00, float 700.00 once', async () => {
    const [agent, sara] = [await staff('AGENT'), await activeCustomer()];
    await cash(agent.token, sara.phone, '300.00', 'A1').expect(201);
    await cash(agent.token, sara.phone, '300.00', 'A1').expect(201);
    expect((await wallet(sara.token)).available).toBe('300.00');
    expect((await wallet(agent.token)).available).toBe('700.00');
  });

  it('US-08: float 300.00, cash top-up 500.00 -> 422 INSUFFICIENT_AGENT_FLOAT, nothing changes', async () => {
    const [agent, sara] = [
      await staff('AGENT', '300.00'),
      await activeCustomer(),
    ];
    expect(
      body(await cash(agent.token, sara.phone, '500.00', 'A1').expect(422))
        .code,
    ).toBe('INSUFFICIENT_AGENT_FLOAT');
    expect((await wallet(sara.token)).available).toBe('0.00');
    expect((await wallet(agent.token)).available).toBe('300.00');
  });

  it('a customer calling the cash top-up -> 403 FORBIDDEN', async () => {
    const [sara, omar] = [await activeCustomer(), await activeCustomer()];
    expect(
      body(await cash(sara.token, omar.phone, '100.00', 'A1').expect(403)).code,
    ).toBe('FORBIDDEN');
  });
});

describe('US-39: account verification', () => {
  it('submit -> Pending; a second -> 409; support approves -> verified, with an audit record', async () => {
    const [sara, support] = [await activeCustomer(), await staff('SUPPORT')];
    const req = await api()
      .post('/verification-requests')
      .set(auth(sara.token))
      .send({ simulatedIdNumber: '29001010101010' })
      .expect(201);
    expect(body(req).status).toBe('PENDING');
    expect(
      body(
        await api()
          .post('/verification-requests')
          .set(auth(sara.token))
          .send({ simulatedIdNumber: '29001010101010' })
          .expect(409),
      ).code,
    ).toBe('VERIFICATION_ALREADY_PENDING');
    await api()
      .post(`/verification-requests/${String(body(req).id)}/approve`)
      .set(auth(support.token))
      .send({})
      .expect(200);
    const [u]: { verification_level: string }[] = await t.ds.query(
      `SELECT verification_level FROM user_accounts WHERE id = $1`,
      [sara.id],
    );
    expect(u.verification_level).toBe('VERIFIED');
    const audits: unknown[] = await t.ds.query(
      `SELECT 1 FROM audit_records WHERE action = 'VERIFICATION_APPROVED' AND entity_id = $1`,
      [String(body(req).id)],
    );
    expect(audits).toHaveLength(1);
  });

  it('support rejects with a reason -> still basic, the customer sees the reason', async () => {
    const [sara, support] = [await activeCustomer(), await staff('SUPPORT')];
    const req = await api()
      .post('/verification-requests')
      .set(auth(sara.token))
      .send({ simulatedIdNumber: '29001010101010' })
      .expect(201);
    await api()
      .post(`/verification-requests/${String(body(req).id)}/reject`)
      .set(auth(support.token))
      .send({ reason: 'ID unreadable' })
      .expect(200);
    const mine = (
      await api()
        .get('/verification-requests/mine')
        .set(auth(sara.token))
        .expect(200)
    ).body as { status: string; reason: string }[];
    expect(mine[0]).toMatchObject({
      status: 'REJECTED',
      reason: 'ID unreadable',
    });
  });

  it('a customer cannot approve -> 403 FORBIDDEN', async () => {
    const sara = await activeCustomer();
    const req = await api()
      .post('/verification-requests')
      .set(auth(sara.token))
      .send({ simulatedIdNumber: '29001010101010' })
      .expect(201);
    expect(
      body(
        await api()
          .post(`/verification-requests/${String(body(req).id)}/approve`)
          .set(auth(sara.token))
          .send({})
          .expect(403),
      ).code,
    ).toBe('FORBIDDEN');
  });
});

describe('C4: a blocked account can sign in and view, nothing else', () => {
  it('blocked Sara signs in and sees her balance; a top-up -> 403 ACCOUNT_BLOCKED', async () => {
    const sara = await activeCustomer();
    await t.ds.query(
      `UPDATE user_accounts SET status = 'BLOCKED' WHERE id = $1`,
      [sara.id],
    );
    const res = await api()
      .post('/auth/sign-in')
      .send({ phoneNumber: sara.phone, password: PASSWORD })
      .expect(200);
    const token = body(res).token as string;
    await api().get('/wallet').set(auth(token)).expect(200);
    expect(body(await cardTopUp(token, '100.00', 'B1').expect(403)).code).toBe(
      'ACCOUNT_BLOCKED',
    );
  });
});
