// Tests for the mock billers, with Node's built-in test runner (no
// packages). DELAY_SCALE=0 makes AquaCo's 2 to 4 second delay instant.
// Expected behaviour comes from CLAUDE.md "Billers", PAY-04, PAY-05,
// CB-02, CB-08 and REC-01.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { cairoDate, createServer } from '../src/app.js';

const SECRET = 'test-secret';
let server;
let base;
const callbacks = [];
let callbackServer;
let callbackUrl;

before(async () => {
  server = createServer({ delayScale: 0, callbackDelayMs: 10, topUpNetSecret: SECRET, timeoutMs: 200 });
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

test('ElectroCo: inquiry returns the bill as JSON with a string amount', async () => {
  const r = await json('/electroco/bills/12345678901');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { meterNumber: '12345678901', amountDue: '350.00' });
});

test('ElectroCo: pay -> PAID with a receipt, then status (re-query) says PAID', async () => {
  const r = await json('/electroco/payments', { reference: 'PL-E1', meterNumber: '12345678901', amount: '350.00' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'PAID');
  assert.ok(r.body.receipt);
  assert.deepEqual((await json('/electroco/payments/PL-E1')).body, { reference: 'PL-E1', status: 'PAID' });
});

test('ElectroCo: a meter ending in 0000 is refused with known code E101 (PAY-04)', async () => {
  const r = await json('/electroco/payments', { reference: 'PL-E2', meterNumber: '12345670000', amount: '350.00' });
  assert.equal(r.status, 422);
  assert.deepEqual(r.body, { status: 'REFUSED', errorCode: 'E101', message: 'Account closed' });
});

test('ElectroCo: a meter ending in 8888 is refused with an unknown code E999 (PAY-04 #7)', async () => {
  const r = await json('/electroco/payments', { reference: 'PL-E3', meterNumber: '12345678888', amount: '350.00' });
  assert.equal(r.body.errorCode, 'E999');
});

test('ElectroCo: a meter ending in 9999 answers only after the timeout (PAY-05), but the payment is applied', async () => {
  const started = Date.now();
  const r = await json('/electroco/payments', { reference: 'PL-E4', meterNumber: '12345679999', amount: '350.00' });
  assert.ok(Date.now() - started >= 200, 'answered too early');
  assert.equal(r.body.status, 'PAID');
  assert.equal((await json('/electroco/payments/PL-E4')).body.status, 'PAID');
});

test('ElectroCo: status for a reference it never received -> NOT_FOUND', async () => {
  assert.deepEqual((await json('/electroco/payments/PL-NEVER')).body, { reference: 'PL-NEVER', status: 'NOT_FOUND' });
});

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

test('settlement file: one CSV per biller per day with what it received (REC-01)', async () => {
  const day = cairoDate(); // REC-01: Cairo days, not UTC days
  const res = await fetch(`${base}/electroco/settlement?date=${day}`);
  const csv = await res.text();
  assert.equal(csv.split('\n')[0], 'reference,amount,date');
  assert.ok(csv.includes(`PL-E1,350.00,${day}`));
  assert.ok(!csv.includes('PL-E2'), 'a refused payment is not in the file');
});

test('health answers 200', async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('ElectroCo: inquiry for a meter ending in 0000 -> 404 BILL_NOT_FOUND (US-21)', async () => {
  const r = await json('/electroco/bills/12345670000');
  assert.equal(r.status, 404);
  assert.equal(r.body.errorCode, 'E404');
});

test('ElectroCo: inquiry for a meter ending in 9999 answers only after the timeout (US-21)', async () => {
  const started = Date.now();
  await json('/electroco/bills/12345679999');
  assert.ok(Date.now() - started >= 200);
});

test('ElectroCo: a meter ending in 7777 is refused after the timeout (PAY-05 #28, a late refusal)', async () => {
  const started = Date.now();
  const r = await json('/electroco/payments', { reference: 'PL-E5', meterNumber: '12345677777', amount: '350.00' });
  assert.ok(Date.now() - started >= 200);
  assert.equal(r.body.errorCode, 'E101');
  assert.equal((await json('/electroco/payments/PL-E5')).body.status, 'REFUSED');
});

test('AquaCo: inquiry for an account ending in 0000 -> ERROR AQ-01', async () => {
  const inq = await xml('/aquaco/inquiry', '<InquiryRequest><Account>20000000</Account></InquiryRequest>');
  assert.equal(tag(inq.text, 'Result'), 'ERROR');
  assert.equal(tag(inq.text, 'ErrorCode'), 'AQ-01');
});

test('ElectroCo: re-query of a payment for a meter ending in 6666 answers only after the timeout (PAY-05 #14)', async () => {
  await json('/electroco/payments', { reference: 'PL-E6', meterNumber: '12345676666', amount: '350.00' });
  const started = Date.now();
  const r = await json('/electroco/payments/PL-E6');
  assert.ok(Date.now() - started >= 200, 'answered too early');
  assert.equal(r.body.status, 'PAID');
});
