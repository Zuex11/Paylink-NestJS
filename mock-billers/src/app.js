// Mock billers for PayLink. Fake data only; nothing here is a real biller.
//
// Three billers with deliberately different formats, so PayLink's Biller
// Integration module has real differences to hide:
//   ElectroCo  REST/JSON API v2: amounts in piasters, every request
//              signed (HMAC-SHA256), answers at once
//   AquaCo     XML over HTTP, answers after 2 to 4 seconds
//   TopUpNet   asynchronous: answers 202 at once, then calls PayLink back
//              with a signed result (HMAC-SHA256 of the body)
//
// Failures are chosen by the fake data, so a test or a demo can ask for
// them on purpose:
//   meter / account / mobile ending in 0000  -> refused with a known code
//   ElectroCo meter ending in 8888           -> refused with unknown E999
//   ElectroCo meter ending in 9999           -> answers after the timeout
//                                              (the payment IS applied)
//   ElectroCo meter ending in 7777           -> refused after the timeout
//   ElectroCo meter ending in 6666           -> paid, but a re-query of it
//                                              answers after the timeout
//
// One biller can be taken down while the others work (NFR-3):
//   PUT /control/aquaco {"state": "down"}         nobody can reach it
//                       {"state": "no-payments"}  inquiries work; a payment
//                                                gets no answer, not recorded
//                       {"state": "up"}
//
//   TopUpNet mobile ending in 22             -> the callback is sent twice
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

const ELECTROCO_BILL_PIASTERS = '35000'; // 350.00 EGP (ECV2-02)
const FIVE_MINUTES = 5 * 60 * 1000;
const AQUACO_BILL = '120.00';

/** The calendar day in Cairo, "YYYY-MM-DD": settlement files use it (REC-01). */
export function cairoDate(at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(at);
}

/**
 * @param {object} options
 * @param {number} options.delayScale     1 = real delays, 0 = instant (tests)
 * @param {number} options.callbackDelayMs how long TopUpNet waits before calling back
 * @param {string} options.topUpNetSecret  the shared secret for callback signatures (CB-08)
 * @param {string} options.electroCoSecret the shared secret ElectroCo v2 checks request signatures with (ECV2-03)
 * @param {number} options.timeoutMs       how long the "slow" ElectroCo meter takes to answer
 */
export function createServer({ delayScale = 1, callbackDelayMs = 2000, topUpNetSecret, electroCoSecret, timeoutMs = 12000 }) {
  /** reference -> { amount, status: 'PAID' | 'REFUSED' | 'FAILED', date } per biller */
  const received = { electroco: new Map(), aquaco: new Map(), topupnet: new Map() };
  const record = (biller, reference, amount, status, account = '') =>
    received[biller].set(reference, { amount, status, date: cairoDate(), account });

  /** Which billers are down: 'up', 'down' or 'no-payments' (NFR-3). */
  const state = { electroco: 'up', aquaco: 'up', topupnet: 'up' };
  const PAYMENT_PATHS = ['/electroco/v2/payments', '/aquaco/pay', '/topupnet/topups'];

  const routes = [
    ['PUT', /^\/control\/(\w+)$/, async (req, res, [biller]) => {
      const wanted = (await readJson(req)).state;
      if (!Object.hasOwn(state, biller)) return sendJson(res, 404, { error: 'NO_SUCH_BILLER' });
      if (!['up', 'down', 'no-payments'].includes(wanted)) return sendJson(res, 400, { error: 'NO_SUCH_STATE' });
      state[biller] = wanted;
      return sendJson(res, 200, state);
    }],
    ['GET', /^\/health$/, (req, res) => sendJson(res, 200, { status: 'ok' })],

    // ---- ElectroCo API v2: REST/JSON, piasters, signed requests ----
    // v1 is retired (ECV2-01); every route checks the signature first.
    ['GET', /^\/electroco\/v2\/bills\/(\d+)$/, async (req, res, [meter]) => {
      if (!(await electroCoSigned(req))) return electroCoUnsigned(res);
      if (meter.endsWith('0000')) {
        return sendJson(res, 404, { result: 'DECLINED', error: { code: 'E404', message: 'No bill for this meter' } });
      }
      if (meter.endsWith('9999')) {
        await sleep(timeoutMs);
      }
      return sendJson(res, 200, { meter_id: meter, due_piasters: ELECTROCO_BILL_PIASTERS });
    }],
    ['POST', /^\/electroco\/v2\/payments$/, async (req, res) => {
      const raw = await readText(req);
      if (!(await electroCoSigned(req, raw))) return electroCoUnsigned(res);
      const { client_ref: reference, meter_id: meter = '', amount_piasters: amount } = JSON.parse(raw || '{}');
      const declined = (code, message) => sendJson(res, 422, { result: 'DECLINED', error: { code, message } });
      if (meter.endsWith('0000')) {
        record('electroco', reference, amount, 'REFUSED');
        return declined('E101', 'Account closed');
      }
      if (meter.endsWith('8888')) {
        record('electroco', reference, amount, 'REFUSED');
        return declined('E999', 'Unexpected error');
      }
      if (meter.endsWith('7777')) {
        record('electroco', reference, amount, 'REFUSED');
        await sleep(timeoutMs);
        return declined('E101', 'Account closed');
      }
      record('electroco', reference, amount, 'PAID', meter);
      if (meter.endsWith('9999')) {
        await sleep(timeoutMs);
      }
      return sendJson(res, 200, { result: 'ACCEPTED', receipt_no: `EC-${randomUUID().slice(0, 8)}` });
    }],
    ['GET', /^\/electroco\/v2\/payments\/([^/]+)$/, async (req, res, [reference]) => {
      if (!(await electroCoSigned(req))) return electroCoUnsigned(res);
      const payment = received.electroco.get(reference);
      if (payment?.account.endsWith('6666')) {
        await sleep(timeoutMs);
      }
      const state = { PAID: 'ACCEPTED', REFUSED: 'DECLINED' }[payment?.status] ?? 'UNKNOWN_REF';
      sendJson(res, 200, { client_ref: reference, state });
    }],
    ['GET', /^\/electroco\/v2\/settlement$/, async (req, res) => {
      if (!(await electroCoSigned(req))) return electroCoUnsigned(res);
      settlementCsv(res, 'electroco', req, 'client_ref,amount_piasters,date');
    }],

    // ---- AquaCo: XML over HTTP, 2 to 4 seconds ----
    ['POST', /^\/aquaco\/inquiry$/, async (req, res) => {
      const account = tag(await readText(req), 'Account') ?? '';
      await sleep((2000 + Math.random() * 2000) * delayScale);
      if (account.endsWith('0000')) {
        return sendXml(res, 200, '<InquiryResponse><Result>ERROR</Result><ErrorCode>AQ-01</ErrorCode><Message>Account not found</Message></InquiryResponse>');
      }
      sendXml(res, 200, `<InquiryResponse><Result>OK</Result><Account>${esc(account)}</Account><AmountDue>${AQUACO_BILL}</AmountDue></InquiryResponse>`);
    }],
    ['POST', /^\/aquaco\/pay$/, async (req, res) => {
      const body = await readText(req);
      const [reference, account, amount] = ['Reference', 'Account', 'Amount'].map((n) => tag(body, n) ?? '');
      await sleep((2000 + Math.random() * 2000) * delayScale);
      let error = null;
      if (account.endsWith('0000')) error = ['AQ-01', 'Account not found'];
      else if (Number(amount) > Number(AQUACO_BILL)) error = ['AQ-02', 'Amount above the bill'];
      record('aquaco', reference, amount, error ? 'REFUSED' : 'PAID');
      sendXml(res, 200, error
        ? `<PaymentResponse><Result>ERROR</Result><ErrorCode>${error[0]}</ErrorCode><Message>${error[1]}</Message></PaymentResponse>`
        : `<PaymentResponse><Result>OK</Result><Receipt>AQ-${randomUUID().slice(0, 8)}</Receipt></PaymentResponse>`);
    }],
    ['POST', /^\/aquaco\/status$/, async (req, res) => {
      const reference = tag(await readText(req), 'Reference') ?? '';
      const status = received.aquaco.get(reference)?.status ?? 'NOT_FOUND';
      sendXml(res, 200, `<StatusResponse><Reference>${esc(reference)}</Reference><Status>${status}</Status></StatusResponse>`);
    }],

    // ---- TopUpNet: accepted at once, result by signed callback ----
    ['POST', /^\/topupnet\/topups$/, async (req, res) => {
      const { reference, mobileNumber = '', amount, callbackUrl } = await readJson(req);
      const failed = mobileNumber.endsWith('0000');
      record('topupnet', reference, amount, failed ? 'FAILED' : 'PAID');
      sendJson(res, 202, { accepted: true, reference });
      const result = failed ? { reference, result: 'failed', errorCode: 'T05' } : { reference, result: 'success' };
      const times = mobileNumber.endsWith('22') ? 2 : 1;
      setTimeout(() => {
        for (let i = 0; i < times; i += 1) {
          void sendCallback(callbackUrl, result, topUpNetSecret);
        }
      }, callbackDelayMs);
    }],
    ['GET', /^\/topupnet\/topups\/([^/]+)$/, (req, res, [reference]) =>
      sendJson(res, 200, { reference, status: received.topupnet.get(reference)?.status ?? 'NOT_FOUND' })],

    // ---- Daily settlement file per biller (REC-01): what it received ----
    ['GET', /^\/(aquaco|topupnet)\/settlement$/, (req, res, [biller]) =>
      settlementCsv(res, biller, req, 'reference,amount,date')],
  ];

  /** The day's PAID payments as CSV, amounts as the biller received them. */
  function settlementCsv(res, biller, req, header) {
    const date = new URL(req.url, 'http://x').searchParams.get('date') ?? cairoDate();
    const lines = [...received[biller]]
      .filter(([, p]) => p.status === 'PAID' && p.date === date)
      .map(([reference, p]) => `${reference},${p.amount},${p.date}`);
    res.writeHead(200, { 'content-type': 'text/csv' }).end([header, ...lines].join('\n'));
  }

  /**
   * ECV2-03/04: the signature is the hex HMAC-SHA256 of
   * METHOD \n PATH_AND_QUERY \n TIMESTAMP \n BODY with the shared secret,
   * and the timestamp must be within 5 minutes of this server's clock.
   */
  async function electroCoSigned(req, body = '') {
    const timestamp = req.headers['x-electroco-timestamp'] ?? '';
    const signature = String(req.headers['x-electroco-signature'] ?? '');
    if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > FIVE_MINUTES) {
      return false;
    }
    const expected = createHmac('sha256', electroCoSecret)
      .update(`${req.method}\n${req.url}\n${timestamp}\n${body}`)
      .digest('hex');
    return signature.length === expected.length
      && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  }

  return http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const down = state[path.split('/')[1]];
    if (down === 'down') return req.socket.destroy();
    if (down === 'no-payments' && req.method === 'POST' && PAYMENT_PATHS.includes(path)) return; // never answers
    for (const [method, pattern, handler] of routes) {
      const match = req.method === method && pattern.exec(path);
      if (match) {
        try {
          await handler(req, res, match.slice(1));
        } catch (error) {
          sendJson(res, 400, { error: String(error) });
        }
        return;
      }
    }
    sendJson(res, 404, { error: 'NOT_FOUND' });
  });
}

/** CB-08: the body is signed with HMAC-SHA256 and the shared secret. */
async function sendCallback(url, result, secret) {
  const raw = JSON.stringify(result);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  try {
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-topupnet-signature': signature }, body: raw });
  } catch (error) {
    console.error(`callback to ${url} failed: ${error}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = (xml, name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
const esc = (s = '') => s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
const readText = (req) => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => resolve(raw));
  req.on('error', reject);
});
const readJson = async (req) => JSON.parse((await readText(req)) || '{}');
const sendJson = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const electroCoUnsigned = (res) =>
  sendJson(res, 401, { result: 'DECLINED', error: { code: 'E401', message: 'Signature check failed' } });
const sendXml = (res, status, body) => res.writeHead(status, { 'content-type': 'application/xml' }).end(body);
