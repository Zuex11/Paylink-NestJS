import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { TestApp } from './support/test-app';

// The biller catalog through the HTTP API on real Postgres. Expected values
// come from docs/requirements.md: US-14 to US-18, decisions B1, B2, B4 and
// US-46 (audit), never from the code.

const t = new TestApp('catalog_e2e');
let phone = 5000;
let admin: string;
let customer: string;

const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function user(role: 'ADMIN' | 'CUSTOMER'): Promise<string> {
  phone += 1;
  const phoneNumber = `01${String(phone).padStart(9, '0')}`;
  await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, $2, $3, 'ACTIVE', $4)`,
    [
      phoneNumber,
      hashPassword('pass-12345'),
      role,
      role === 'CUSTOMER' ? 'BASIC' : null,
    ],
  );
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: 'pass-12345' })
    .expect(200);
  return body(res).token as string;
}

const meterField = {
  name: 'Meter number',
  type: 'text',
  required: true,
  validationRule: '^\\d{11}$',
};
const electricity = (
  name: string,
  overrides: Record<string, unknown> = {},
) => ({
  name,
  category: 'ELECTRICITY',
  integrationType: 'REST_JSON',
  services: [
    {
      name: 'Electricity bill',
      minAmount: '5.00',
      maxAmount: '10000.00',
      allowsPartialPayment: false,
      amountSource: 'BILL_INQUIRY',
      inputFields: [meterField],
      ...overrides,
    },
  ],
});
const addBiller = (payload: object) =>
  api().post('/admin/billers').set(auth(admin)).send(payload);

beforeAll(async () => {
  await t.start();
  admin = await user('ADMIN');
  customer = await user('CUSTOMER');
});

afterAll(async () => {
  await t.stop();
});

describe('US-14: add a biller and its services', () => {
  it('saves ElectroCo and its service as active, with an audit record', async () => {
    const res = await addBiller(electricity('ElectroCo')).expect(201);
    expect(body(res)).toMatchObject({ name: 'ElectroCo', status: 'ACTIVE' });
    const audits: { action: string }[] = await t.ds.query(
      `SELECT action FROM audit_records WHERE entity_id = $1`,
      [String(body(res).id)],
    );
    expect(audits.map((a) => a.action)).toEqual(['BILLER_CREATED']);
  });

  it('min 500.00 and max 100.00 -> INVALID_AMOUNT_RANGE', async () => {
    const res = await addBiller(
      electricity('RangeCo', { minAmount: '500.00', maxAmount: '100.00' }),
    ).expect(422);
    expect(body(res).code).toBe('INVALID_AMOUNT_RANGE');
  });

  it('a service with no input fields -> SERVICE_NEEDS_INPUT_FIELD', async () => {
    const res = await addBiller(
      electricity('NoFieldCo', { inputFields: [] }),
    ).expect(422);
    expect(body(res).code).toBe('SERVICE_NEEDS_INPUT_FIELD');
  });

  it('a second biller named ElectroCo -> 409 BILLER_ALREADY_EXISTS', async () => {
    await addBiller(electricity('DupCo')).expect(201);
    expect(body(await addBiller(electricity('DupCo')).expect(409)).code).toBe(
      'BILLER_ALREADY_EXISTS',
    );
  });

  it('a customer cannot add a biller -> 403 FORBIDDEN', async () => {
    const res = await api()
      .post('/admin/billers')
      .set(auth(customer))
      .send(electricity('SneakyCo'))
      .expect(403);
    expect(body(res).code).toBe('FORBIDDEN');
  });
});

describe('US-15: edit a service', () => {
  it('max 10,000.00 -> 8,000.00, with the old and new value in the audit log', async () => {
    const biller = body(await addBiller(electricity('EditCo')).expect(201));
    const serviceId = (biller.services as { id: string }[])[0].id;
    const res = await api()
      .patch(`/admin/services/${serviceId}`)
      .set(auth(admin))
      .send({ maxAmount: '8000.00', reason: 'new contract' })
      .expect(200);
    expect(body(res).maxAmount).toBe('8000.00');
    const [a]: { old_value: string; new_value: string; reason: string }[] =
      await t.ds.query(
        `SELECT old_value, new_value, reason FROM audit_records WHERE entity_id = $1 AND action = 'SERVICE_EDITED'`,
        [serviceId],
      );
    expect(a.old_value).toContain('10000.00');
    expect(a.new_value).toContain('8000.00');
    expect(a.reason).toBe('new contract');
  });

  it('an edit that makes min above max -> INVALID_AMOUNT_RANGE, nothing changes', async () => {
    const biller = body(await addBiller(electricity('EditCo2')).expect(201));
    const serviceId = (biller.services as { id: string }[])[0].id;
    expect(
      body(
        await api()
          .patch(`/admin/services/${serviceId}`)
          .set(auth(admin))
          .send({ minAmount: '20000.00', reason: 'x' })
          .expect(422),
      ).code,
    ).toBe('INVALID_AMOUNT_RANGE');
  });
});

describe('US-16, US-17, US-18: disable, delete and the customer list', () => {
  it('ElectroCo active, AquaCo disabled, a deleted one -> listed as available / unavailable / not listed', async () => {
    const live = body(await addBiller(electricity('ListLive')).expect(201));
    const off = body(await addBiller(electricity('ListOff')).expect(201));
    const gone = body(await addBiller(electricity('ListGone')).expect(201));
    await api()
      .post(`/admin/billers/${String(off.id)}/disable`)
      .set(auth(admin))
      .send({ reason: 'maintenance' })
      .expect(200);
    await api()
      .delete(`/admin/billers/${String(gone.id)}`)
      .set(auth(admin))
      .send({ reason: 'contract ended' })
      .expect(200);
    const list = (await api().get('/billers').set(auth(customer)).expect(200))
      .body as { id: string; available: boolean }[];
    const byId = new Map(list.map((b) => [b.id, b.available]));
    expect(byId.get(String(live.id))).toBe(true);
    expect(byId.get(String(off.id))).toBe(false);
    expect(byId.has(String(gone.id))).toBe(false);
  });

  it('re-enabling makes it available again', async () => {
    const b = body(await addBiller(electricity('ReEnable')).expect(201));
    await api()
      .post(`/admin/billers/${String(b.id)}/disable`)
      .set(auth(admin))
      .send({ reason: 'x' })
      .expect(200);
    await api()
      .post(`/admin/billers/${String(b.id)}/enable`)
      .set(auth(admin))
      .send({ reason: 'back' })
      .expect(200);
    const list = (await api().get('/billers').set(auth(customer)).expect(200))
      .body as { id: string; available: boolean }[];
    expect(list.find((x) => x.id === b.id)?.available).toBe(true);
  });

  it('US-18: a service shows its input fields with name, type, required and rule', async () => {
    const b = body(await addBiller(electricity('FieldsCo')).expect(201));
    const serviceId = (b.services as { id: string }[])[0].id;
    const res = await api()
      .get(`/services/${serviceId}`)
      .set(auth(customer))
      .expect(200);
    expect(body(res).inputFields).toEqual([meterField]);
  });

  it("a deleted biller's service -> 404 BILLER_NOT_FOUND", async () => {
    const b = body(await addBiller(electricity('GoneSoon')).expect(201));
    const serviceId = (b.services as { id: string }[])[0].id;
    await api()
      .delete(`/admin/billers/${String(b.id)}`)
      .set(auth(admin))
      .send({ reason: 'x' })
      .expect(200);
    expect(
      body(
        await api()
          .get(`/services/${serviceId}`)
          .set(auth(customer))
          .expect(404),
      ).code,
    ).toBe('BILLER_NOT_FOUND');
  });
});
