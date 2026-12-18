import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { TestApp } from './support/test-app';

// The simple web page (brief section 3.4, "UI"). These tests cover how it
// is served and the billers its button adds; the flows themselves are
// checked in a browser. Expected values come from the brief and the SPECs.

const t = new TestApp('web_page_e2e');
const api = () => request(t.server);
const file = (name: string) =>
  readFileSync(join(__dirname, '..', 'public', name), 'utf8');

beforeAll(async () => {
  await t.start();
});
afterAll(() => t.stop());

async function signedIn(role: 'ADMIN' | 'CUSTOMER', phone: string) {
  const [u]: { id: string }[] = await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING id`,
    [
      phone,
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
    .send({ phoneNumber: phone, password: 'pass-12345' })
    .expect(200);
  return `Bearer ${(res.body as { token: string }).token}`;
}

describe('serving the page', () => {
  it.each([
    ['/', /html/, 'PayLink'],
    ['/app.js', /javascript/, 'Idempotency-Key'],
    ['/style.css', /css/, 'body'],
  ])('GET %s without signing in -> 200', async (path, type, text) => {
    const res = await api().get(path).expect(200).expect('content-type', type);
    expect(res.text).toContain(text);
  });

  it('only its own files may run: a strict Content-Security-Policy', async () => {
    const res = await api().get('/').expect(200);
    expect(res.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    // So the page must not rely on inline scripts or styles.
    expect(res.text).not.toMatch(
      /<script(?![^>]*\bsrc=)|<style|\son\w+=|style=/i,
    );
  });

  it('the API is unchanged: JSON routes, sign-in still required, JSON 404', async () => {
    await api().get('/health').expect(200).expect('content-type', /json/);
    expect((await api().get('/wallet').expect(401)).body).toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    await api().get('/no-such-page').expect(404).expect('content-type', /json/);
  });

  it('files outside the folder are not served', async () => {
    await api()
      .get('/..%2fpackage.json')
      .expect((r) => {
        expect(r.status).toBeGreaterThanOrEqual(400);
      });
    await api().get('/package.json').expect(404);
  });
});

describe('the page keeps the money rules', () => {
  it('no arithmetic on money, and no server text inserted as HTML', () => {
    const code = file('app.js');
    expect(code).not.toMatch(/parseFloat|parseInt|Number\(|toFixed/);
    expect(code).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});

describe('the "add the demo billers" button', () => {
  it('its 3 billers are accepted, and each one can be asked for a bill', async () => {
    const admin = await signedIn('ADMIN', '01000008001');
    const sara = await signedIn('CUSTOMER', '01000008002');
    const billers = (await api().get('/demo-billers.json').expect(200))
      .body as { name: string }[];
    expect(billers.map((b) => b.name)).toEqual([
      'ElectroCo',
      'AquaCo',
      'TopUpNet',
    ]);
    for (const b of billers) {
      await api()
        .post('/admin/billers')
        .set('Authorization', admin)
        .send(b)
        .expect(201);
    }
    const listed = (
      await api().get('/billers').set('Authorization', sara).expect(200)
    ).body as { name: string; services: { id: string }[] }[];
    const ask = (name: string, inputValues: object, amount?: string) =>
      api()
        .post('/payments/inquiry')
        .set('Authorization', sara)
        .send({
          billerServiceId: listed.find((b) => b.name === name)!.services[0].id,
          inputValues,
          amount,
        })
        .expect(200);
    // Fees: 2.50 electricity and water, 1.5% of 100.00 = 1.50 mobile.
    expect(
      (await ask('ElectroCo', { 'Meter number': '12345678901' })).body,
    ).toMatchObject({ fee: '2.50', total: '352.50' });
    expect(
      (await ask('AquaCo', { 'Account number': '20001' })).body,
    ).toMatchObject({ fee: '2.50', total: '122.50' });
    expect(
      (await ask('TopUpNet', { 'Mobile number': '01012345678' }, '100.00'))
        .body,
    ).toMatchObject({ fee: '1.50', total: '101.50' });
  });
});
