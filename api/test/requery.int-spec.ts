import { DataSource } from 'typeorm';
import { BillerGatewayFactory } from '../src/billers/biller-gateway.factory';
import { AccountAccess } from '../src/accounts/account-access';
import { CatalogService } from '../src/catalog/catalog.service';
import { FeesService } from '../src/fees/fees.service';
import { PaymentEntity } from '../src/payments/entities/payment.entity';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { PaymentsService } from '../src/payments/payments.service';
import { RequeryScheduler } from '../src/payments/requery.scheduler';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Re-queries of Unknown payments and the TopUpNet callback wait, against
// the real mock billers. The scheduler is given the time, so a test can
// jump 1, 5, 15 or 30 minutes ahead. Expected values come from
// payment-states-spec.md (PAY-05 to PAY-07, "#n" its rows) and
// topupnet-callbacks-spec.md (CB-06, "CB #n"), never from the code.

const m = (raw: string) => Money.of(raw);
const MIN = 60_000;
const db = new TestDatabase('requery');
let ds: DataSource;
let wallets: WalletService;
let payments: PaymentsService;
let processor: PaymentProcessor;
let scheduler: RequeryScheduler;
let electroCo: string;
let topUpNet: string;
let phone = 9000;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  const fees = new FeesService(ds);
  const gateways = new BillerGatewayFactory();
  payments = new PaymentsService(
    ds,
    wallets,
    fees,
    new CatalogService(ds),
    new AccountAccess(),
  );
  processor = new PaymentProcessor(ds, wallets, fees, gateways);
  scheduler = new RequeryScheduler(ds, processor, gateways);
  electroCo = await service('ElectroCo', 'ELECTRICITY', 'REST_JSON');
  topUpNet = await service('TopUpNet', 'MOBILE', 'ASYNC_CALLBACK');
});

afterAll(async () => {
  await db.stop();
});

async function service(
  name: string,
  category: string,
  type: string,
): Promise<string> {
  const [b]: { id: string }[] = await ds.query(
    `INSERT INTO billers (name, category, integration_type, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id`,
    [name, category, type],
  );
  const [s]: { id: string }[] = await ds.query(
    `INSERT INTO biller_services (biller_id, name, min_amount, max_amount, allows_partial_payment, amount_source, status)
     VALUES ($1, 'Bill', 5.00, 10000.00, false, 'BILL_INQUIRY', 'ACTIVE') RETURNING id`,
    [b.id],
  );
  return s.id;
}

async function sara(): Promise<{ id: string; wallet: string }> {
  phone += 1;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'hash', 'CUSTOMER', 'ACTIVE', 'BASIC') RETURNING id`,
    [`0100${phone}`],
  );
  const wallet = await wallets.openWallet('CUSTOMER', { userAccountId: u.id });
  await wallets.topUp({
    walletId: wallet,
    amount: m('1000.00'),
    ref: 'SEED',
    reason: 'seed',
    actor: 'test',
  });
  return { id: u.id, wallet };
}

/**
 * An ElectroCo payment that became Unknown at `at` (#11). What the biller
 * later says to a re-query depends on what it received:
 *   'paid'      it received and applied the payment
 *   'not-found' it never received it
 *   'silent'    it received it, but re-queries get no answer in time
 */
async function unknownPayment(
  biller: 'paid' | 'not-found' | 'silent',
  at: Date,
) {
  const who = await sara();
  const p = await payments.create({
    idempotencyKey: `K-${phone}`,
    senderId: who.id,
    customerId: who.id,
    billerServiceId: electroCo,
    inputValues: { meter: '12345678901' },
    amount: m('350.00'),
  });
  await ds.query(
    `UPDATE payments SET state = 'SentToBiller', requery_delays_minutes = '{1,5,15}' WHERE id = $1`,
    [p.id],
  );
  if (biller !== 'not-found') {
    // The biller receives the payment through Biller Integration's own
    // interface, so this test does not depend on ElectroCo's wire format.
    await new BillerGatewayFactory().create('REST_JSON', 5000).pay({
      reference: p.reference,
      account: biller === 'silent' ? '12345676666' : '12345678901',
      amount: m('350.00'),
    });
  }
  await processor.toUnknown(p.id, at);
  return { payment: p, wallet: who.wallet };
}

const reload = (id: string) =>
  ds.manager.findOneByOrFail(PaymentEntity, { id });
const held = async (wallet: string) =>
  (await wallets.balance(wallet)).held.toString();
const available = async (wallet: string) =>
  (await wallets.balance(wallet)).available.toString();

describe('PAY-05: re-queries at +1, +5 and +15 minutes (hard case 2)', () => {
  beforeAll(async () => {
    await ds.query(
      `UPDATE business_settings SET biller_timeout_seconds = 1 WHERE id = 1`,
    );
  });

  it('#12: the re-query at +1 minute returns "paid" -> Completed; held 0.00; no more re-queries', async () => {
    const t0 = new Date('2026-12-10T08:00:00Z');
    const { payment, wallet } = await unknownPayment('paid', t0);
    await scheduler.runDue(new Date(t0.getTime() + MIN));
    const p = await reload(payment.id);
    expect([p.state, p.nextRequeryAt]).toEqual(['Completed', null]);
    expect([await available(wallet), await held(wallet)]).toEqual([
      '647.50',
      '0.00',
    ]);
  });

  it('#13: the re-query returns "no such payment" -> Failed -> Refunded; available 1,000.00', async () => {
    const t0 = new Date('2026-12-10T09:00:00Z');
    const { payment, wallet } = await unknownPayment('not-found', t0);
    await scheduler.runDue(new Date(t0.getTime() + MIN));
    expect((await reload(payment.id)).state).toBe('Refunded');
    expect([await available(wallet), await held(wallet)]).toEqual([
      '1000.00',
      '0.00',
    ]);
  });

  it('nothing is re-queried before it is due', async () => {
    const t0 = new Date('2026-12-10T10:00:00Z');
    const { payment } = await unknownPayment('paid', t0);
    await scheduler.runDue(new Date(t0.getTime() + 30_000));
    const p = await reload(payment.id);
    expect([p.state, p.requeryCount]).toEqual(['Unknown', 0]);
  });

  it('#14 / #15: 3 re-queries with no answer -> exactly 3, still Unknown and held; still Unknown 30 days later', async () => {
    const t0 = new Date('2026-12-10T11:00:00Z');
    const { payment, wallet } = await unknownPayment('silent', t0);
    for (const minutes of [1, 5, 15, 20, 60]) {
      await scheduler.runDue(new Date(t0.getTime() + minutes * MIN));
    }
    let p = await reload(payment.id);
    expect([p.state, p.requeryCount, p.nextRequeryAt]).toEqual([
      'Unknown',
      3,
      null,
    ]);
    await scheduler.runDue(new Date(t0.getTime() + 30 * 24 * 60 * MIN));
    p = await reload(payment.id);
    expect([p.state, p.requeryCount]).toEqual(['Unknown', 3]);
    expect(await held(wallet)).toBe('352.50');
  });

  it('#30: the re-query times changed after it was sent -> it keeps +1, +5, +15', async () => {
    const t0 = new Date('2026-12-10T12:00:00Z');
    const { payment } = await unknownPayment('silent', t0);
    await ds.query(
      `UPDATE business_settings SET requery_delays_minutes = '{2,10,30}' WHERE id = 1`,
    );
    try {
      await scheduler.runDue(new Date(t0.getTime() + MIN));
      const p = await reload(payment.id);
      expect(p.requeryCount).toBe(1);
      expect(p.nextRequeryAt?.getTime()).toBe(t0.getTime() + 5 * MIN);
    } finally {
      await ds.query(
        `UPDATE business_settings SET requery_delays_minutes = '{1,5,15}' WHERE id = 1`,
      );
    }
  });
});

describe('CB-06: the TopUpNet callback wait (30 minutes)', () => {
  async function sentTopUp() {
    const who = await sara();
    const p = await payments.create({
      idempotencyKey: `T-${phone}`,
      senderId: who.id,
      customerId: who.id,
      billerServiceId: topUpNet,
      inputValues: { mobile: '01011111111' },
      amount: m('100.00'),
    });
    const sent = Date.now();
    const result = await processor.process(p.id);
    expect(result.state).toBe('SentToBiller');
    return { payment: p, wallet: who.wallet, sent };
  }

  it('CB #13: no callback by 30 minutes -> Unknown, held 101.50, re-queries from then', async () => {
    const { payment, wallet, sent } = await sentTopUp();
    await scheduler.runDue(new Date(sent + 29 * MIN));
    expect((await reload(payment.id)).state).toBe('SentToBiller');
    await scheduler.runDue(new Date(sent + 30 * MIN + 1000));
    const p = await reload(payment.id);
    expect(p.state).toBe('Unknown');
    expect(await held(wallet)).toBe('101.50');
    expect(p.nextRequeryAt!.getTime()).toBeGreaterThanOrEqual(sent + 31 * MIN);
  });

  it('CB #16: the wait changed to 45 minutes after sending -> Unknown at 30 minutes (kept)', async () => {
    const { payment, sent } = await sentTopUp();
    await ds.query(
      `UPDATE business_settings SET callback_timeout_minutes = 45 WHERE id = 1`,
    );
    try {
      await scheduler.runDue(new Date(sent + 30 * MIN + 1000));
      expect((await reload(payment.id)).state).toBe('Unknown');
    } finally {
      await ds.query(
        `UPDATE business_settings SET callback_timeout_minutes = 30 WHERE id = 1`,
      );
    }
  });

  it('CB #17: a top-up sent after the change to 45 minutes waits 45 minutes', async () => {
    await ds.query(
      `UPDATE business_settings SET callback_timeout_minutes = 45 WHERE id = 1`,
    );
    try {
      const { payment, sent } = await sentTopUp();
      await scheduler.runDue(new Date(sent + 31 * MIN));
      expect((await reload(payment.id)).state).toBe('SentToBiller');
      await scheduler.runDue(new Date(sent + 45 * MIN + 1000));
      expect((await reload(payment.id)).state).toBe('Unknown');
    } finally {
      await ds.query(
        `UPDATE business_settings SET callback_timeout_minutes = 30 WHERE id = 1`,
      );
    }
  });
});

describe('the API stops in the middle of a payment: the money is not stuck', () => {
  const pay = async () => {
    const who = await sara();
    const payment = await payments.create({
      idempotencyKey: `STOP-${phone}`,
      senderId: who.id,
      customerId: who.id,
      billerServiceId: electroCo,
      inputValues: { meter: '12345678901' },
      amount: m('350.00'),
    });
    return { payment, wallet: who.wallet };
  };

  it('stopped before the payment was sent -> sent a minute later, Completed, paid once', async () => {
    const { payment, wallet } = await pay(); // FundsHeld, then nothing
    await scheduler.runDue(new Date(Date.now() + 30_000));
    expect((await reload(payment.id)).state).toBe('FundsHeld');
    await scheduler.runDue(new Date(Date.now() + 2 * MIN));
    expect((await reload(payment.id)).state).toBe('Completed');
    expect([await available(wallet), await held(wallet)]).toEqual([
      '647.50',
      '0.00',
    ]);
  });

  it('stopped while waiting for the answer -> Unknown, then the re-query decides (never sent again)', async () => {
    const { payment, wallet } = await pay();
    let sends = 0;
    const silent = {
      create: () => ({
        pay: () => {
          sends += 1;
          return new Promise(() => undefined); // the API "stops" here
        },
      }),
    } as unknown as BillerGatewayFactory;
    void new PaymentProcessor(ds, wallets, new FeesService(ds), silent).process(
      payment.id,
    );
    while (sends === 0) await new Promise((r) => setTimeout(r, 10));
    expect((await reload(payment.id)).state).toBe('SentToBiller');

    const later = Date.now() + 5 * MIN;
    await scheduler.runDue(new Date(later));
    expect((await reload(payment.id)).state).toBe('Unknown');
    expect(await held(wallet)).toBe('352.50');
    // The biller never received it, so the first re-query returns the money.
    await scheduler.runDue(new Date(later + MIN));
    expect((await reload(payment.id)).state).toBe('Refunded');
    expect(await available(wallet)).toBe('1000.00');
  });

  it('stopped after taking a due re-query -> it comes due again', async () => {
    const t0 = new Date('2026-12-11T08:00:00Z');
    const { payment } = await unknownPayment('paid', t0);
    const due = new Date(t0.getTime() + MIN);
    const taken = await scheduler['claimDue'](due); // and the API "stops"
    expect(taken.map((p) => p.id)).toContain(payment.id);
    await scheduler.runDue(new Date(due.getTime() + MIN)); // not twice at once
    expect((await reload(payment.id)).state).toBe('Unknown');
    await scheduler.runDue(new Date(due.getTime() + 15 * MIN));
    expect((await reload(payment.id)).state).toBe('Completed');
  });
});
