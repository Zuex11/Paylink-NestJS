import { createHmac } from 'node:crypto';
import { Money } from '../shared/money/money';
import {
  ElectroCoGateway,
  fromPiasters,
  toPiasters,
} from './electroco.gateway';

// Expected values come from docs/spec/electroco-v2-spec.md (ECV2-xx),
// never from the code. fetch is replaced, so these tests check exactly
// what the adapter puts on the wire and how it reads the answers.

const SECRET = 'unit-test-electroco-secret';
const NOW = 1797600000000;
const BASE = 'http://billers.test';

type Call = { url: string; method: string; headers: Headers; body: string };

function answer(status: number, body: unknown, type = 'application/json') {
  const calls: Call[] = [];
  recorded = calls;
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    calls.push({
      url: input as string, // the adapter always passes a string URL
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : '',
    });
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(
      new Response(text, { status, headers: { 'content-type': type } }),
    );
  });
  return calls;
}

/** The requests the current fetch mock saw; then the mock is removed. */
function firstCalls(): Call[] {
  const seen = recorded;
  jest.restoreAllMocks();
  return seen;
}
let recorded: Call[] = [];

const gateway = () => new ElectroCoGateway(BASE, SECRET, () => NOW);

/** ECV2-03: what ElectroCo computes to check a request. */
const expectedSignature = (call: Call) => {
  const url = new URL(call.url);
  return createHmac('sha256', SECRET)
    .update(
      `${call.method}\n${url.pathname}${url.search}\n${NOW}\n${call.body}`,
    )
    .digest('hex');
};

afterEach(() => jest.restoreAllMocks());

describe('ECV2-02 pounds <-> piasters, exact', () => {
  it.each([
    ['350.00', '35000'],
    ['0.05', '5'],
    ['1.00', '100'],
    ['10000.00', '1000000'],
    ['0.00', '0'],
  ])('#1 %s EGP -> "%s" piasters', (pounds, piasters) => {
    expect(toPiasters(Money.of(pounds))).toBe(piasters);
  });

  it.each([
    ['35000', '350.00'],
    ['5', '0.05'],
    ['0', '0.00'],
    ['1000000', '10000.00'],
  ])('#2 "%s" piasters -> %s EGP', (piasters, pounds) => {
    expect(fromPiasters(piasters).toString()).toBe(pounds);
  });

  it.each(['35000.5', '-100', '', '3.5e4', ' 100', 35000, null, undefined])(
    '#3 %p from ElectroCo is not a piaster amount -> error',
    (bad) => {
      expect(() => fromPiasters(bad)).toThrow(/ELECTROCO_BAD_ANSWER/);
    },
  );
});

describe('ECV2-01/03 what the adapter sends', () => {
  it('#4 a payment: v2 path, v2 field names, piasters, signed', async () => {
    const calls = answer(200, { result: 'ACCEPTED', receipt_no: 'EC-1' });
    await gateway().pay({
      reference: 'PL-2026-000001',
      account: '12345678901',
      amount: Money.of('350.00'),
    });
    const [call] = calls;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`${BASE}/electroco/v2/payments`);
    expect(JSON.parse(call.body)).toEqual({
      client_ref: 'PL-2026-000001',
      meter_id: '12345678901',
      amount_piasters: '35000',
    });
    expect(call.headers.get('x-electroco-timestamp')).toBe(String(NOW));
    expect(call.headers.get('x-electroco-signature')).toBe(
      expectedSignature(call),
    );
  });

  it('#5 inquiry, re-query and settlement are signed GETs with an empty body', async () => {
    const calls: Call[] = [];
    answer(200, { meter_id: '12345678901', due_piasters: '35000' });
    await gateway().inquire('12345678901');
    calls.push(...firstCalls());
    answer(200, { client_ref: 'PL-1', state: 'ACCEPTED' });
    await gateway().status('PL-1');
    calls.push(...firstCalls());
    answer(200, 'client_ref,amount_piasters,date\n', 'text/csv');
    await gateway().settlement('2026-12-18');
    calls.push(...firstCalls());

    expect(calls.map((c) => c.url)).toEqual([
      `${BASE}/electroco/v2/bills/12345678901`,
      `${BASE}/electroco/v2/payments/PL-1`,
      `${BASE}/electroco/v2/settlement?date=2026-12-18`,
    ]);
    for (const call of calls) {
      expect(call.method).toBe('GET');
      expect(call.body).toBe('');
      expect(call.headers.get('x-electroco-signature')).toBe(
        expectedSignature(call),
      );
    }
  });
});

describe('ECV2-01/02/05 how the adapter reads the answers', () => {
  it('inquiry: due_piasters "35000" -> 350.00 EGP', async () => {
    answer(200, { meter_id: '12345678901', due_piasters: '35000' });
    expect((await gateway().inquire('12345678901')).toString()).toBe('350.00');
  });

  it('inquiry: 404 -> BILL_NOT_FOUND', async () => {
    answer(404, { result: 'DECLINED', error: { code: 'E404' } });
    await expect(gateway().inquire('12345670000')).rejects.toThrow(
      /BILL_NOT_FOUND/,
    );
  });

  it('#6 ACCEPTED -> confirmed', async () => {
    answer(200, { result: 'ACCEPTED', receipt_no: 'EC-1' });
    expect(
      await gateway().pay({
        reference: 'PL-1',
        account: '12345678901',
        amount: Money.of('350.00'),
      }),
    ).toEqual({ kind: 'confirmed' });
  });

  it('#6 DECLINED E101 -> the known reason', async () => {
    answer(422, {
      result: 'DECLINED',
      error: { code: 'E101', message: 'Account closed' },
    });
    expect(
      await gateway().pay({
        reference: 'PL-1',
        account: '12345670000',
        amount: Money.of('350.00'),
      }),
    ).toEqual({
      kind: 'refused',
      code: 'E101',
      reason: 'The electricity account is closed.',
    });
  });

  it('#6 DECLINED E999 -> refused with code E999 and the generic reason', async () => {
    answer(422, {
      result: 'DECLINED',
      error: { code: 'E999', message: 'Unexpected error' },
    });
    const result = await gateway().pay({
      reference: 'PL-1',
      account: '12345678888',
      amount: Money.of('350.00'),
    });
    expect(result).toMatchObject({ kind: 'refused', code: 'E999' });
    expect(result).not.toMatchObject({
      reason: 'The electricity account is closed.',
    });
  });

  it('#7 401 E401 on a payment -> refused: ElectroCo could not verify the request', async () => {
    answer(401, {
      result: 'DECLINED',
      error: { code: 'E401', message: 'Signature check failed' },
    });
    expect(
      await gateway().pay({
        reference: 'PL-1',
        account: '12345678901',
        amount: Money.of('350.00'),
      }),
    ).toEqual({
      kind: 'refused',
      code: 'E401',
      reason: "ElectroCo could not verify PayLink's request.",
    });
  });

  it.each([
    ['ACCEPTED', 'PAID'],
    ['DECLINED', 'REFUSED'],
    ['UNKNOWN_REF', 'NOT_FOUND'],
  ])('#8 re-query state %s -> %s', async (state, expected) => {
    answer(200, { client_ref: 'PL-1', state });
    expect(await gateway().status('PL-1')).toBe(expected);
  });

  it('settlement: amount_piasters -> Money', async () => {
    answer(
      200,
      'client_ref,amount_piasters,date\nPL-1,35000,2026-12-18\nPL-2,5,2026-12-18\n',
      'text/csv',
    );
    const lines = await gateway().settlement('2026-12-18');
    expect(lines.map((l) => [l.reference, l.amount.toString()])).toEqual([
      ['PL-1', '350.00'],
      ['PL-2', '0.05'],
    ]);
  });
});

describe('ECV2 configuration', () => {
  it('refuses to be built without the shared secret', () => {
    expect(() => new ElectroCoGateway(BASE, '')).toThrow(/ELECTROCO_SECRET/);
  });
});
