// Tests for the mock billers, with Node's built-in test runner (no
// packages). DELAY_SCALE=0 makes AquaCo's 2 to 4 second delay instant.
// Expected behaviour comes from CLAUDE.md "Billers", PAY-04, PAY-05,
// CB-02, CB-08, REC-01 and ECV2-01 to ECV2-06 (docs/spec/electroco-v2-spec.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { cairoDate, createServer } from '../src/app.js';

const SECRET = 'test-secret';
const EC_SECRET = 'test-electroco-secret';
let server;
let base;
const callbacks = [];
let callbackServer;
let callbackUrl;

before(async () => {
  server = createServer({ delayScale: 0, callbackDelayMs: 10, topUpNetSecret: SECRET, electroCoSecret: EC_SECRET, timeoutMs: 200 });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  callbackServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      callbacks.push({ raw, signature: req.headers['x-topupnet-signature'] });
      res.writeHead(200).end();
    });
  });
  await new Promise((r) => callbackServer.listen(0, r));
  callbackUrl = `http://localhost:${callbackServer.address().port}/callbacks/topupnet`;
});

after(() => {
  server.close();
  callbackServer.close();
});

const json = async (path, body, method = body ? 'POST' : 'GET') => {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};
const xml = async (path, body) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/xml' }, body });
  return { status: res.status, text: await res.text() };
};
const tag = (text, name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1];
const waitFor = async (check, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out waiting');
};

test('AquaCo: inquiry and pay in XML', async () => {
  const inq = await xml('/aquaco/inquiry', '<InquiryRequest><Account>20001</Account></InquiryRequest>');
  assert.equal(tag(inq.text, 'AmountDue'), '120.00');
  const pay = await xml('/aquaco/pay', '<PaymentRequest><Reference>PL-A1</Reference><Account>20001</Account><Amount>120.00</Amount></PaymentRequest>');
  assert.equal(tag(pay.text, 'Result'), 'OK');
  const status = await xml('/aquaco/status', '<StatusRequest><Reference>PL-A1</Reference></StatusRequest>');
  assert.equal(tag(status.text, 'Status'), 'PAID');
});

test('AquaCo: an amount above the bill is refused with AQ-02', async () => {
  const pay = await xml('/aquaco/pay', '<PaymentRequest><Reference>PL-A2</Reference><Account>20001</Account><Amount>150.00</Amount></PaymentRequest>');
  assert.equal(tag(pay.text, 'Result'), 'ERROR');
  assert.equal(tag(pay.text, 'ErrorCode'), 'AQ-02');
});

test('TopUpNet: accepts at once (202), then sends a signed callback (CB-08)', async () => {
  callbacks.length = 0;
  const r = await json('/topupnet/topups', { reference: 'PL-T1', mobileNumber: '01011111111', amount: '100.00', callbackUrl });
  assert.equal(r.status, 202);
  await waitFor(() => callbacks.length === 1);
  const { raw, signature } = callbacks[0];
  assert.deepEqual(JSON.parse(raw), { reference: 'PL-T1', result: 'success' });
  assert.equal(signature, createHmac('sha256', SECRET).update(raw).digest('hex'));
});

test('TopUpNet: a number ending in 22 gets the same callback twice (CB-02)', async () => {
  callbacks.length = 0;
  await json('/topupnet/topups', { reference: 'PL-T2', mobileNumber: '01011111122', amount: '100.00', callbackUrl });
  await waitFor(() => callbacks.length === 2);
  assert.equal(callbacks[0].raw, callbacks[1].raw);
});

test('TopUpNet: a number ending in 0000 gets a "failed" callback', async () => {
  callbacks.length = 0;
  await json('/topupnet/topups', { reference: 'PL-T3', mobileNumber: '01011110000', amount: '100.00', callbackUrl });
  await waitFor(() => callbacks.length === 1);
  assert.deepEqual(JSON.parse(callbacks[0].raw), { reference: 'PL-T3', result: 'failed', errorCode: 'T05' });
});

test('health answers 200', async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('AquaCo: inquiry for an account ending in 0000 -> ERROR AQ-01', async () => {
  const inq = await xml('/aquaco/inquiry', '<InquiryRequest><Account>20000000</Account></InquiryRequest>');
  assert.equal(tag(inq.text, 'Result'), 'ERROR');
  assert.equal(tag(inq.text, 'ErrorCode'), 'AQ-01');
});

// ---- ElectroCo v2: renamed fields, piasters, signed requests ----

/** ECV2-03: hex HMAC-SHA256 of METHOD \n PATH_AND_QUERY \n TIMESTAMP \n BODY. */
const ecSign = (method, path, timestamp, body, secret = EC_SECRET) =>
  createHmac('sha256', secret).update(`${method}\n${path}\n${timestamp}\n${body}`).digest('hex');

/** A signed ElectroCo v2 request; `sign` lets a test break the signature on purpose. */
const ec = async (path, body, { at = Date.now(), secret = EC_SECRET, sign = true, tamper } = {}) => {
  const method = body ? 'POST' : 'GET';
  const raw = body ? JSON.stringify(body) : '';
  const headers = body ? { 'content-type': 'application/json' } : {};
  if (sign) {
    headers['x-electroco-timestamp'] = String(at);
    headers['x-electroco-signature'] = ecSign(method, path, at, raw, secret);
  }
  const res = await fetch(base + path, { method, headers, body: tamper ? tamper(raw) : raw || undefined });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : undefined };
};
const pay = (client_ref, meter_id, amount_piasters = '35000', options) =>
  ec('/electroco/v2/payments', { client_ref, meter_id, amount_piasters }, options);

test('ECV2-01/02: inquiry answers meter_id and due_piasters as a string of digits', async () => {
  const r = await ec('/electroco/v2/bills/12345678901');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { meter_id: '12345678901', due_piasters: '35000' });
});

test('ECV2-01/05: pay -> ACCEPTED with receipt_no, then the re-query state is ACCEPTED', async () => {
  const r = await pay('PL-E1', '12345678901');
  assert.equal(r.status, 200);
  assert.equal(r.body.result, 'ACCEPTED');
  assert.ok(r.body.receipt_no);
  assert.deepEqual((await ec('/electroco/v2/payments/PL-E1')).body, { client_ref: 'PL-E1', state: 'ACCEPTED' });
});

test('ECV2-05: re-query for a reference it never received -> UNKNOWN_REF', async () => {
  assert.deepEqual((await ec('/electroco/v2/payments/PL-NEVER')).body, { client_ref: 'PL-NEVER', state: 'UNKNOWN_REF' });
});

test('ECV2-06: a meter ending in 0000 is DECLINED with known code E101, and has no bill', async () => {
  const r = await pay('PL-E2', '12345670000');
  assert.equal(r.status, 422);
  assert.deepEqual(r.body, { result: 'DECLINED', error: { code: 'E101', message: 'Account closed' } });
  const inq = await ec('/electroco/v2/bills/12345670000');
  assert.equal(inq.status, 404);
  assert.equal(inq.body.error.code, 'E404');
});

test('ECV2-06: a meter ending in 8888 is DECLINED with unknown code E999', async () => {
  assert.equal((await pay('PL-E3', '12345678888')).body.error.code, 'E999');
});

test('ECV2-06: a meter ending in 9999 answers after the timeout, but the payment is applied', async () => {
  const started = Date.now();
  const r = await pay('PL-E4', '12345679999');
  assert.ok(Date.now() - started >= 200, 'answered too early');
  assert.equal(r.body.result, 'ACCEPTED');
  assert.equal((await ec('/electroco/v2/payments/PL-E4')).body.state, 'ACCEPTED');
  const inqStarted = Date.now();
  await ec('/electroco/v2/bills/12345679999');
  assert.ok(Date.now() - inqStarted >= 200, 'inquiry answered too early');
});

test('ECV2-06: a meter ending in 7777 is DECLINED after the timeout (a late refusal)', async () => {
  const started = Date.now();
  const r = await pay('PL-E5', '12345677777');
  assert.ok(Date.now() - started >= 200);
  assert.equal(r.body.error.code, 'E101');
  assert.equal((await ec('/electroco/v2/payments/PL-E5')).body.state, 'DECLINED');
});

test('ECV2-06: the re-query of a payment for a meter ending in 6666 answers after the timeout', async () => {
  await pay('PL-E6', '12345676666');
  const started = Date.now();
  const r = await ec('/electroco/v2/payments/PL-E6');
  assert.ok(Date.now() - started >= 200, 'answered too early');
  assert.equal(r.body.state, 'ACCEPTED');
});

test('ECV2-03/04: a request without a signature -> 401 E401, and nothing is recorded', async () => {
  const r = await pay('PL-S1', '12345678901', '35000', { sign: false });
  assert.equal(r.status, 401);
  assert.deepEqual(r.body, { result: 'DECLINED', error: { code: 'E401', message: 'Signature check failed' } });
  assert.equal((await ec('/electroco/v2/payments/PL-S1')).body.state, 'UNKNOWN_REF');
});

test('ECV2-03/04: signed with the wrong secret -> 401', async () => {
  assert.equal((await pay('PL-S2', '12345678901', '35000', { secret: 'not-the-secret' })).status, 401);
  assert.equal((await ec('/electroco/v2/bills/12345678901', undefined, { secret: 'not-the-secret' })).status, 401);
});

test('ECV2-03/04: the amount changed after signing -> 401', async () => {
  const r = await pay('PL-S3', '12345678901', '35000', { tamper: (raw) => raw.replace('35000', '100') });
  assert.equal(r.status, 401);
});

test('ECV2-04: a timestamp exactly 5 minutes old is accepted; 5 minutes and 1 second -> 401', async () => {
  // A little slack (50 ms) so the time spent on the request itself does not count.
  const fiveMin = 5 * 60 * 1000;
  assert.equal((await ec('/electroco/v2/bills/12345678901', undefined, { at: Date.now() - fiveMin + 50 })).status, 200);
  assert.equal((await ec('/electroco/v2/bills/12345678901', undefined, { at: Date.now() - fiveMin - 1000 })).status, 401);
  assert.equal((await ec('/electroco/v2/bills/12345678901', undefined, { at: Date.now() + fiveMin + 1000 })).status, 401);
});

test('ECV2-01: v1 is retired: the old paths answer 404', async () => {
  assert.equal((await json('/electroco/bills/12345678901')).status, 404);
  assert.equal((await json('/electroco/payments', { reference: 'PL-V1', meterNumber: '12345678901', amount: '350.00' })).status, 404);
});

test('ECV2-01/02: settlement CSV is client_ref,amount_piasters,date in Cairo days (REC-01), signed', async () => {
  const day = cairoDate();
  const r = await ec(`/electroco/v2/settlement?date=${day}`);
  assert.equal(r.status, 200);
  assert.equal(r.text.split('\n')[0], 'client_ref,amount_piasters,date');
  assert.ok(r.text.includes(`PL-E1,35000,${day}`));
  assert.ok(!r.text.includes('PL-E2'), 'a declined payment is not in the file');
  assert.equal((await fetch(`${base}/electroco/v2/settlement?date=${day}`)).status, 401);
});

// ---- Taking one biller down (NFR-3) ----

const control = (biller, state) =>
  fetch(`${base}/control/${biller}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state }),
  });

test('NFR-3: AquaCo down -> it cannot be reached; ElectroCo still answers; up again -> it answers', async () => {
  assert.equal((await control('aquaco', 'down')).status, 200);
  await assert.rejects(xml('/aquaco/inquiry', '<InquiryRequest><Account>20001</Account></InquiryRequest>'));
  assert.equal((await ec('/electroco/v2/bills/12345678901')).status, 200);
  await control('aquaco', 'up');
  const inq = await xml('/aquaco/inquiry', '<InquiryRequest><Account>20001</Account></InquiryRequest>');
  assert.equal(tag(inq.text, 'AmountDue'), '120.00');
});

test('NFR-3: AquaCo takes no payments -> inquiry works, a payment gets no answer and was never received', async () => {
  await control('aquaco', 'no-payments');
  const inq = await xml('/aquaco/inquiry', '<InquiryRequest><Account>20001</Account></InquiryRequest>');
  assert.equal(tag(inq.text, 'Result'), 'OK');
  const pay = '<PaymentRequest><Reference>PL-DOWN</Reference><Account>20001</Account><Amount>120.00</Amount></PaymentRequest>';
  const answer = await Promise.race([
    fetch(`${base}/aquaco/pay`, { method: 'POST', body: pay, signal: AbortSignal.timeout(300) }).then(() => 'answered', () => 'silent'),
  ]);
  assert.equal(answer, 'silent');
  await control('aquaco', 'up');
  const status = await xml('/aquaco/status', '<StatusRequest><Reference>PL-DOWN</Reference></StatusRequest>');
  assert.equal(tag(status.text, 'Status'), 'NOT_FOUND');
});

test('control: an unknown biller or state is refused', async () => {
  assert.equal((await control('nobody', 'down')).status, 404);
  assert.equal((await control('aquaco', 'sideways')).status, 400);
});
