import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { TestApp } from './support/test-app';

// Support blocks and unblocks accounts (US-42, velocity-spec VEL-02 rows
// #15, #20, #21, #22). Expected values come from the SPEC, never the code.

const t = new TestApp('support_e2e');
let phone = 9500;
const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function user(role: 'CUSTOMER' | 'SUPPORT') {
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
  return { id: u.id, token: body(res).token as string };
}

const status = async (id: string) => {
  const [u]: { status: string }[] = await t.ds.query(
    `SELECT status FROM user_accounts WHERE id = $1`,
    [id],
  );
  return u.status;
};

beforeAll(async () => {
  await t.start();
});

afterAll(async () => {
  await t.stop();
});

describe('US-42: support blocks and unblocks', () => {
  it('#15: block with a reason -> BLOCKED, with an audit record (who, why)', async () => {
    const [support, sara] = [await user('SUPPORT'), await user('CUSTOMER')];
    await api()
      .post(`/support/accounts/${sara.id}/block`)
      .set(auth(support.token))
      .send({ reason: 'Reported stolen phone' })
      .expect(200);
    expect(await status(sara.id)).toBe('BLOCKED');
    const [a]: { actor: string; reason: string }[] = await t.ds.query(
      `SELECT actor, reason FROM audit_records WHERE action = 'ACCOUNT_BLOCKED' AND entity_id = $1`,
      [sara.id],
    );
    expect(a).toEqual({ actor: support.id, reason: 'Reported stolen phone' });
  });

  it('#20: block with no reason -> REASON_REQUIRED, still ACTIVE', async () => {
    const [support, sara] = [await user('SUPPORT'), await user('CUSTOMER')];
    const res = await api()
      .post(`/support/accounts/${sara.id}/block`)
      .set(auth(support.token))
      .send({});
    expect(body(res)).toEqual({
      code: 'REASON_REQUIRED',
      message: 'Please enter a reason.',
    });
    expect(await status(sara.id)).toBe('ACTIVE');
  });

  it('#21: unblock -> ACTIVE again', async () => {
    const [support, sara] = [await user('SUPPORT'), await user('CUSTOMER')];
    await api()
      .post(`/support/accounts/${sara.id}/block`)
      .set(auth(support.token))
      .send({ reason: 'check' })
      .expect(200);
    await api()
      .post(`/support/accounts/${sara.id}/unblock`)
      .set(auth(support.token))
      .send({ reason: 'resolved' })
      .expect(200);
    expect(await status(sara.id)).toBe('ACTIVE');
  });

  it('#22: a customer calls the block endpoint -> 403 FORBIDDEN', async () => {
    const [sara, omar] = [await user('CUSTOMER'), await user('CUSTOMER')];
    expect(
      body(
        await api()
          .post(`/support/accounts/${omar.id}/block`)
          .set(auth(sara.token))
          .send({ reason: 'x' })
          .expect(403),
      ).code,
    ).toBe('FORBIDDEN');
  });
});
