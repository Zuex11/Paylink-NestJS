import request from 'supertest';
import { TestApp } from './support/test-app';

// Decision B3 through the real app: with INITIAL_ADMIN_* configured, the
// admin exists as soon as the app has started and can sign in and use an
// admin endpoint. Fake data only.

const PHONE = '01000000001';
const PASSWORD = 'admin-pass-123';
let t: TestApp;

beforeAll(async () => {
  process.env.INITIAL_ADMIN_PHONE = PHONE;
  process.env.INITIAL_ADMIN_PASSWORD = PASSWORD;
  t = await new TestApp('initial_admin_e2e').start();
});

afterAll(async () => {
  delete process.env.INITIAL_ADMIN_PHONE;
  delete process.env.INITIAL_ADMIN_PASSWORD;
  await t.stop();
});

it('B3: the initial admin signs in after start-up and can add a biller', async () => {
  const signIn = await request(t.server)
    .post('/auth/sign-in')
    .send({ phoneNumber: PHONE, password: PASSWORD })
    .expect(200);
  const token = (signIn.body as { token: string }).token;
  expect(token).toBeTruthy();

  await request(t.server)
    .post('/admin/billers')
    .set('Authorization', `Bearer ${token}`)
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
              name: 'Meter number',
              type: 'text',
              required: true,
              validationRule: '^\\d{11}$',
            },
          ],
        },
      ],
    })
    .expect(201);
});
