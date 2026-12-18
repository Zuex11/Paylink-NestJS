import { DataSource } from 'typeorm';
import { AccountAccess } from '../src/accounts/account-access';
import { CatalogService } from '../src/catalog/catalog.service';
import { FeesService } from '../src/fees/fees.service';
import { PaymentsService } from '../src/payments/payments.service';
import { PaymentEntity } from '../src/payments/entities/payment.entity';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Creating a payment on a real PostgreSQL 17. Expected values come from
// docs/spec/payment-states-spec.md (PAY-xx), limits-spec.md (LIM-xx) and
// idempotency-spec.md (IDEM-xx); "#n" is the chosen-values row of the
// SPEC named in the describe block. Never from the code.

const m = (raw: string) => Money.of(raw);
const cairo = (local: string) => new Date(`${local}+02:00`); // December
const NOON = cairo('2026-12-10T12:00:00');
const METER = { meter: '12345678' };

const db = new TestDatabase('payments_create');
let ds: DataSource;
let wallets: WalletService;
let payments: PaymentsService;
let electroCo: string; // ElectroCo electricity service (fee 2.50)
let aquaCo: string; // AquaCo water service (fee 2.50)
let disabled: string; // a service of a DISABLED biller
let deleted: string; // a service of a DELETED biller
let metered: string; // a service with a required 8-digit meter field
let phone = 1000;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  payments = new PaymentsService(
    ds,
    wallets,
    new FeesService(ds),
    new CatalogService(ds),
    new AccountAccess(),
  );
  electroCo = await service('ElectroCo', 'ELECTRICITY', 'ACTIVE');
  aquaCo = await service('AquaCo', 'WATER', 'ACTIVE');
  disabled = await service('OldPower', 'ELECTRICITY', 'DISABLED');
  deleted = await service('GoneCo', 'ELECTRICITY', 'DELETED');
  metered = await service('MeterCo', 'ELECTRICITY', 'ACTIVE');
  await ds.query(
    `INSERT INTO input_fields (biller_service_id, name, type, required, validation_rule)
     VALUES ($1, 'meter', 'text', true, '^\\d{8}$')`,
    [metered],
  );
  // Test-only trigger: for payments whose key starts with RACE-, recording
  // the move to FundsHeld takes 0.3 s. That is just after the limit check
  // and the hold, so the first request is still uncommitted while the
  // others check: requests sent at the same moment really overlap. (A
  // first version slowed the payment insert, which comes before the
  // check; the second request's new connection took ~0.15 s, so it
  // checked after the first had committed and the race never happened.)
  await ds.query(`
    CREATE FUNCTION slow_race_payment() RETURNS trigger AS $$
    BEGIN
      IF NEW.to_state = 'FundsHeld' AND EXISTS (
        SELECT 1 FROM payments WHERE id = NEW.payment_id AND idempotency_key LIKE 'RACE-%'
      ) THEN
        PERFORM pg_sleep(0.3);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await ds.query(`
    CREATE TRIGGER slow_race_payment BEFORE INSERT ON payment_state_changes
    FOR EACH ROW EXECUTE FUNCTION slow_race_payment()`);
});

afterAll(async () => {
  await db.stop();
});

async function service(name: string, category: string, status: string) {
  const [b]: { id: string }[] = await ds.query(
    `INSERT INTO billers (name, category, integration_type, status)
     VALUES ($1, $2, 'REST_JSON', $3) RETURNING id`,
    [name, category, status],
  );
  const [s]: { id: string }[] = await ds.query(
    `INSERT INTO biller_services (biller_id, name, min_amount, max_amount, allows_partial_payment, amount_source, status)
     VALUES ($1, 'Bill', 5.00, 10000.00, false, 'BILL_INQUIRY', $2) RETURNING id`,
    [b.id, status],
  );
  return s.id;
}

interface Person {
  id: string;
  wallet: string;
}

/** A customer (basic or verified) with a wallet and the given balance. */
async function customer(
  tier: 'BASIC' | 'VERIFIED' = 'BASIC',
  available = '1000.00',
): Promise<Person> {
  phone += 1;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'hash', 'CUSTOMER', 'ACTIVE', $2) RETURNING id`,
    [`0100${phone}`, tier],
  );
  const wallet = await wallets.openWallet('CUSTOMER', { userAccountId: u.id });
  if (available !== '0.00') {
    await wallets.topUp({
      walletId: wallet,
      amount: m(available),
      ref: 'SEED',
      reason: 'seed',
      actor: 'test',
    });
  }
  return { id: u.id, wallet };
}

async function agent(float = '1000.00'): Promise<Person> {
  phone += 1;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status)
     VALUES ($1, 'hash', 'AGENT', 'ACTIVE') RETURNING id`,
    [`0100${phone}`],
  );
  const wallet = await wallets.openWallet('AGENT_FLOAT', {
    userAccountId: u.id,
  });
  await wallets.topUp({
    walletId: wallet,
    amount: m(float),
    ref: 'SEED',
    reason: 'seed',
    actor: 'test',
  });
  return { id: u.id, wallet };
}

/** Payments the customer already made today (they only count for limits). */
async function paidToday(
  who: Person,
  amount: string,
  state = 'Completed',
  at = NOON,
) {
  await ds.query(
    `INSERT INTO payments (reference, idempotency_key, sender_id, customer_id, biller_service_id, wallet_id,
                           input_values, amount, fee, total, state, requery_count, created_at)
     VALUES ($1, $2, $3, $3, $4, $5, '{}', $6, 0, $6, $7, 0, $8)`,
    [
      `OLD-${phone}-${Math.random()}`,
      `OLD-${Math.random()}`,
      who.id,
      electroCo,
      who.wallet,
      amount,
      state,
      at,
    ],
  );
}

function pay(
  who: Person,
  amount: string,
  key: string | undefined,
  options: {
    at?: Date;
    service?: string;
    input?: Record<string, string>;
    customer?: Person;
  } = {},
): Promise<PaymentEntity> {
  return payments.create({
    idempotencyKey: key,
    senderId: who.id,
    customerId: (options.customer ?? who).id,
    billerServiceId: options.service ?? electroCo,
    inputValues: options.input ?? METER,
    amount: m(amount),
    at: options.at ?? NOON,
  });
}

async function balances(wallet: string) {
  const b = await wallets.balance(wallet);
  return { available: b.available.toString(), held: b.held.toString() };
}

async function countPayments(who: Person): Promise<number> {
  const [r]: { n: string }[] = await ds.query(
    `SELECT count(*) AS n FROM payments WHERE sender_id = $1`,
    [who.id],
  );
  return Number(r.n);
}

const outcome = (p: PaymentEntity) => [p.state, p.reasonCode, p.reason];

describe('PAY-01 / PAY-02: holding the money', () => {
  it('available 1,000.00, total 352.50 -> FundsHeld; fee 2.50 stored with the payment', async () => {
    const sara = await customer();
    const p = await pay(sara, '350.00', 'P1');
    expect(p.state).toBe('FundsHeld');
    expect([p.amount.toString(), p.fee.toString(), p.total.toString()]).toEqual(
      ['350.00', '2.50', '352.50'],
    );
    expect(await balances(sara.wallet)).toEqual({
      available: '647.50',
      held: '352.50',
    });
  });

  it('every state change is recorded: (none) -> Initiated -> FundsHeld', async () => {
    const sara = await customer();
    const p = await pay(sara, '350.00', 'P1');
    const rows: { from_state: string | null; to_state: string }[] =
      await ds.query(
        `SELECT from_state, to_state FROM payment_state_changes WHERE payment_id = $1 ORDER BY at, to_state = 'FundsHeld'`,
        [p.id],
      );
    expect(rows).toEqual([
      { from_state: null, to_state: 'Initiated' },
      { from_state: 'Initiated', to_state: 'FundsHeld' },
    ]);
  });

  it('#1: available exactly 352.50 -> FundsHeld, available 0.00', async () => {
    const sara = await customer('BASIC', '352.50');
    expect((await pay(sara, '350.00', 'P1')).state).toBe('FundsHeld');
    expect(await balances(sara.wallet)).toEqual({
      available: '0.00',
      held: '352.50',
    });
  });

  it('#2: available 352.49 -> Rejected, INSUFFICIENT_FUNDS, no ledger entry', async () => {
    const sara = await customer('BASIC', '352.49');
    const p = await pay(sara, '350.00', 'P1');
    expect([p.state, p.reasonCode]).toEqual(['Rejected', 'INSUFFICIENT_FUNDS']);
    expect(await balances(sara.wallet)).toEqual({
      available: '352.49',
      held: '0.00',
    });
    const entries: unknown[] = await ds.query(
      `SELECT 1 FROM ledger_entries WHERE transaction_ref = $1`,
      [p.reference],
    );
    expect(entries).toHaveLength(0);
  });

  it('#4: two payments get different references', async () => {
    const sara = await customer();
    const a = await pay(sara, '100.00', 'P1');
    const b = await pay(sara, '100.00', 'P2');
    expect(a.reference).toMatch(/^PL-2026-/);
    expect(a.reference).not.toBe(b.reference);
  });

  it("US-40: an agent pays Sara's bill from the float", async () => {
    const [ag, sara] = [await agent('1000.00'), await customer()];
    const p = await pay(ag, '350.00', 'A1', { customer: sara });
    expect([p.state, p.agentId, p.customerId]).toEqual([
      'FundsHeld',
      ag.id,
      sara.id,
    ]);
    expect((await balances(ag.wallet)).available).toBe('647.50');
    expect((await balances(sara.wallet)).available).toBe('1000.00');
  });

  it('US-16: a disabled biller -> BILLER_UNAVAILABLE, no payment', async () => {
    const sara = await customer();
    await expect(
      pay(sara, '350.00', 'P1', { service: disabled }),
    ).rejects.toThrow('BILLER_UNAVAILABLE');
    expect(await countPayments(sara)).toBe(0);
  });

  it('US-17: a deleted biller -> BILLER_NOT_FOUND, no payment', async () => {
    const sara = await customer();
    await expect(
      pay(sara, '350.00', 'P1', { service: deleted }),
    ).rejects.toThrow('BILLER_NOT_FOUND');
    expect(await countPayments(sara)).toBe(0);
  });

  it('US-18: a required field that breaks its rule -> INVALID_INPUT, no payment', async () => {
    const sara = await customer();
    await expect(
      pay(sara, '350.00', 'P1', { service: metered, input: { meter: '123' } }),
    ).rejects.toThrow('INVALID_INPUT');
    await expect(
      pay(sara, '350.00', 'P2', { service: metered, input: {} }),
    ).rejects.toThrow('INVALID_INPUT');
    expect(await countPayments(sara)).toBe(0);
    expect(
      (
        await pay(sara, '350.00', 'P3', {
          service: metered,
          input: { meter: '12345678' },
        })
      ).state,
    ).toBe('FundsHeld');
  });
});

describe('limits-spec: LIM-01 single payment', () => {
  it('#1: 4.99 -> Rejected, BELOW_MIN_PAYMENT, "The minimum payment is 5.00 EGP", nothing held', async () => {
    const sara = await customer();
    expect(outcome(await pay(sara, '4.99', 'P1'))).toEqual([
      'Rejected',
      'BELOW_MIN_PAYMENT',
      'The minimum payment is 5.00 EGP',
    ]);
    expect((await balances(sara.wallet)).held).toBe('0.00');
  });

  it('#2: 5.00 passes', async () => {
    expect((await pay(await customer(), '5.00', 'P1')).state).toBe('FundsHeld');
  });

  it('#3: 10,000.00 passes (verified, nothing today)', async () => {
    expect(
      (await pay(await customer('VERIFIED', '20000.00'), '10000.00', 'P1'))
        .state,
    ).toBe('FundsHeld');
  });

  it('#4: 10,000.01 -> Rejected, ABOVE_MAX_PAYMENT, "The maximum payment is 10,000.00 EGP"', async () => {
    const p = await pay(
      await customer('VERIFIED', '20000.00'),
      '10000.01',
      'P1',
    );
    expect(outcome(p)).toEqual([
      'Rejected',
      'ABOVE_MAX_PAYMENT',
      'The maximum payment is 10,000.00 EGP',
    ]);
  });
});

describe('limits-spec: LIM-02 to LIM-07 daily limit', () => {
  it('#5: basic, 4,800.00 today, pays 200.00 (fee 2.50) -> passes (the fee is not counted)', async () => {
    const sara = await customer();
    await paidToday(sara, '4800.00');
    expect((await pay(sara, '200.00', 'P1')).state).toBe('FundsHeld');
  });

  it('#6: basic, 4,800.00 today, pays 200.01 -> "You can pay 200.00 EGP more today"', async () => {
    const sara = await customer();
    await paidToday(sara, '4800.00');
    expect(outcome(await pay(sara, '200.01', 'P1'))).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      'You can pay 200.00 EGP more today',
    ]);
  });

  it('#7 / #8: verified, 29,000.00 today: 1,000.00 passes, 1,000.01 -> "You can pay 1,000.00 EGP more today"', async () => {
    const omar = await customer('VERIFIED', '5000.00');
    await paidToday(omar, '29000.00');
    expect(outcome(await pay(omar, '1000.01', 'P1'))).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      'You can pay 1,000.00 EGP more today',
    ]);
    expect((await pay(omar, '1000.00', 'P2')).state).toBe('FundsHeld');
  });

  it('#9: 4,000.00 Completed + 1,000.00 Failed today, pays 1,000.00 -> passes', async () => {
    const sara = await customer('BASIC', '2000.00');
    await paidToday(sara, '4000.00', 'Completed');
    await paidToday(sara, '1000.00', 'Failed');
    expect((await pay(sara, '1000.00', 'P1')).state).toBe('FundsHeld');
  });

  it('#10: 4,000.00 Completed + 1,000.00 Unknown, pays 5.00 -> "You have reached today\'s limit. Try again tomorrow."', async () => {
    const sara = await customer();
    await paidToday(sara, '4000.00', 'Completed');
    await paidToday(sara, '1000.00', 'Unknown');
    expect(outcome(await pay(sara, '5.00', 'P1'))).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      "You have reached today's limit. Try again tomorrow.",
    ]);
  });

  it('#11 / #12: 5,000.00 on 2026-12-02; 23:59 Cairo -> rejected; 00:00 Cairo (22:00 UTC) -> passes', async () => {
    const sara = await customer();
    await paidToday(sara, '5000.00', 'Completed', cairo('2026-12-02T09:00:00'));
    expect(
      (await pay(sara, '100.00', 'P1', { at: cairo('2026-12-02T23:59:00') }))
        .reasonCode,
    ).toBe('DAILY_LIMIT_EXCEEDED');
    expect(
      (await pay(sara, '100.00', 'P2', { at: cairo('2026-12-03T00:00:00') }))
        .state,
    ).toBe('FundsHeld');
  });

  it('LIM-04: 5,000.00 paid at 00:30 Cairo (22:30 UTC the day before), pays 100.00 at 10:00 -> same Cairo day, rejected', async () => {
    const sara = await customer();
    await paidToday(sara, '5000.00', 'Completed', cairo('2026-12-03T00:30:00'));
    expect(
      (await pay(sara, '100.00', 'P1', { at: cairo('2026-12-03T10:00:00') }))
        .reasonCode,
    ).toBe('DAILY_LIMIT_EXCEEDED');
  });

  it('#13: agent pays 4,000.00 for basic Sara with 1,500.00 today -> "You can pay 3,500.00 EGP more today"', async () => {
    const [ag, sara] = [await agent('10000.00'), await customer()];
    await paidToday(sara, '1500.00');
    const p = await pay(ag, '4000.00', 'A1', { customer: sara });
    expect(outcome(p)).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      'You can pay 3,500.00 EGP more today',
    ]);
    expect((await balances(ag.wallet)).available).toBe('10000.00');
  });

  it('#14: an agent who paid 50,000.00 today for others still pays 300.00 for a new customer', async () => {
    const ag = await agent('1000.00');
    for (let i = 0; i < 10; i += 1) {
      const other = await customer();
      await ds.query(
        `INSERT INTO payments (reference, idempotency_key, sender_id, customer_id, agent_id, biller_service_id, wallet_id,
                               input_values, amount, fee, total, state, requery_count, created_at)
         VALUES ($1, $2, $3, $4, $3, $5, $6, '{}', 5000.00, 0, 5000.00, 'Completed', 0, $7)`,
        [
          `AG-${i}-${phone}`,
          `AG-${i}-${phone}`,
          ag.id,
          other.id,
          electroCo,
          ag.wallet,
          NOON,
        ],
      );
    }
    expect(
      (await pay(ag, '300.00', 'A1', { customer: await customer() })).state,
    ).toBe('FundsHeld');
  });

  it('#15: basic, 4,999.99 today, pays 5.00 -> "You can pay 0.01 EGP more today"', async () => {
    const sara = await customer();
    await paidToday(sara, '4999.99');
    expect(outcome(await pay(sara, '5.00', 'P1'))).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      'You can pay 0.01 EGP more today',
    ]);
  });

  it('#16: basic, 4,000.00 today, pays 12,000.00 -> ABOVE_MAX_PAYMENT (LIM-01 runs first)', async () => {
    const sara = await customer('BASIC', '20000.00');
    await paidToday(sara, '4000.00');
    expect((await pay(sara, '12000.00', 'P1')).reasonCode).toBe(
      'ABOVE_MAX_PAYMENT',
    );
  });

  it('#17: 4,500.00 today as basic, then verified -> 3,000.00 passes (LIM-07)', async () => {
    const sara = await customer('BASIC', '5000.00');
    await paidToday(sara, '4500.00');
    await ds.query(
      `UPDATE user_accounts SET verification_level = 'VERIFIED' WHERE id = $1`,
      [sara.id],
    );
    expect((await pay(sara, '3000.00', 'P1')).state).toBe('FundsHeld');
  });

  it("#21: agent pays 6,000.00 for verified Omar -> passes (the customer's tier is used)", async () => {
    const [ag, omar] = [await agent('10000.00'), await customer('VERIFIED')];
    expect((await pay(ag, '6000.00', 'A1', { customer: omar })).state).toBe(
      'FundsHeld',
    );
  });
});

describe('limits-spec: LIM-08 and LIM-09', () => {
  it('#18: 4,800.00 today, two 200.00 payments at the same moment -> exactly one passes', async () => {
    const sara = await customer();
    await paidToday(sara, '4800.00');
    const results = await Promise.all([
      pay(sara, '200.00', 'RACE-18a'),
      pay(sara, '200.00', 'RACE-18b'),
    ]);
    expect(results.map((p) => p.state).sort()).toEqual([
      'FundsHeld',
      'Rejected',
    ]);
    expect(outcome(results.find((p) => p.state === 'Rejected')!)).toEqual([
      'Rejected',
      'DAILY_LIMIT_EXCEEDED',
      "You have reached today's limit. Try again tomorrow.",
    ]);
  });

  it('LIM-05 + LIM-08: an agent pays for Sara while Sara pays herself, 4,800.00 today -> exactly one passes', async () => {
    // Different wallets (the float and Sara's), one daily limit (Sara's).
    // Only the lock on the customer keeps these two apart; Sara's own two
    // payments (#18) are also kept apart by her wallet.
    const [ag, sara] = [await agent('1000.00'), await customer()];
    await paidToday(sara, '4800.00');
    const results = await Promise.all([
      pay(ag, '200.00', 'RACE-A', { customer: sara }),
      pay(sara, '200.00', 'RACE-S'),
    ]);
    expect(results.map((p) => p.state).sort()).toEqual([
      'FundsHeld',
      'Rejected',
    ]);
  });

  it('#19 / #20: admin raises the basic limit to 6,000.00; the next payment uses it, no restart', async () => {
    const sara = await customer();
    await paidToday(sara, '5000.00');
    expect((await pay(sara, '500.00', 'P1')).reasonCode).toBe(
      'DAILY_LIMIT_EXCEEDED',
    );
    await ds.query(
      `UPDATE business_settings SET daily_limit_basic = 6000.00 WHERE id = 1`,
    );
    try {
      expect((await pay(sara, '500.00', 'P2')).state).toBe('FundsHeld');
    } finally {
      await ds.query(
        `UPDATE business_settings SET daily_limit_basic = 5000.00 WHERE id = 1`,
      );
    }
  });
});

describe('idempotency-spec: IDEM-01 to IDEM-08', () => {
  it('#1 / #2: P1 then P1 again with the same content -> the same payment, held once', async () => {
    const sara = await customer();
    const first = await pay(sara, '350.00', 'P1');
    const again = await pay(sara, '350.00', 'P1');
    expect([again.id, again.reference, again.state]).toEqual([
      first.id,
      first.reference,
      'FundsHeld',
    ]);
    expect(await countPayments(sara)).toBe(1);
    expect((await balances(sara.wallet)).available).toBe('647.50');
  });

  it('#4: same content with a new key P2 -> a second payment, available 295.00', async () => {
    const sara = await customer();
    await pay(sara, '350.00', 'P1');
    await pay(sara, '350.00', 'P2');
    expect((await balances(sara.wallet)).available).toBe('295.00');
  });

  it('#5: P1 was Rejected (INSUFFICIENT_FUNDS); after a top-up the repeat returns the same Rejected payment', async () => {
    const sara = await customer('BASIC', '100.00');
    const first = await pay(sara, '350.00', 'P1');
    await wallets.topUp({
      walletId: sara.wallet,
      amount: m('500.00'),
      ref: 'TU',
      reason: 'card',
      actor: 'sara',
    });
    const again = await pay(sara, '350.00', 'P1');
    expect([again.id, again.state, again.reasonCode]).toEqual([
      first.id,
      'Rejected',
      'INSUFFICIENT_FUNDS',
    ]);
    expect((await balances(sara.wallet)).available).toBe('600.00');
  });

  it('#6 / #7 / #12: P1 with 350.01, another biller or another meter -> IDEMPOTENCY_KEY_REUSED, nothing changes', async () => {
    const sara = await customer();
    await pay(sara, '350.00', 'P1');
    await expect(pay(sara, '350.01', 'P1')).rejects.toThrow(
      'IDEMPOTENCY_KEY_REUSED',
    );
    await expect(
      pay(sara, '350.00', 'P1', { service: aquaCo }),
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED');
    await expect(
      pay(sara, '350.00', 'P1', { input: { meter: '87654321' } }),
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED');
    expect(await countPayments(sara)).toBe(1);
    expect((await balances(sara.wallet)).available).toBe('647.50');
  });

  it('#8: 2 copies of P1 at the same moment -> 1 payment, both get the same reference', async () => {
    const sara = await customer();
    const [a, b] = await Promise.all([
      pay(sara, '350.00', 'RACE-P1'),
      pay(sara, '350.00', 'RACE-P1'),
    ]);
    expect(a.reference).toBe(b.reference);
    expect(await countPayments(sara)).toBe(1);
    expect((await balances(sara.wallet)).available).toBe('647.50');
  });

  it('#9: 20 copies of P1 at the same moment -> 1 payment, 1 hold', async () => {
    const sara = await customer();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => pay(sara, '350.00', 'RACE-P9')),
    );
    expect(new Set(results.map((p) => p.id)).size).toBe(1);
    expect(await countPayments(sara)).toBe(1);
    expect(await balances(sara.wallet)).toEqual({
      available: '647.50',
      held: '352.50',
    });
  });

  it('#13: Omar also sends P1 for his own bill -> a new payment for Omar', async () => {
    const [sara, omar] = [await customer(), await customer()];
    const saras = await pay(sara, '350.00', 'P1');
    const omars = await pay(omar, '350.00', 'P1');
    expect(omars.id).not.toBe(saras.id);
    expect(omars.customerId).toBe(omar.id);
  });

  it('#14 / #15: P1 repeated 23:59:59 later -> the original; 24:00:00 later -> a new payment', async () => {
    const sara = await customer();
    const first = await pay(sara, '350.00', 'P1', {
      at: cairo('2026-12-03T10:00:00'),
    });
    const within = await pay(sara, '350.00', 'P1', {
      at: cairo('2026-12-04T09:59:59'),
    });
    expect(within.id).toBe(first.id);
    expect((await balances(sara.wallet)).available).toBe('647.50');
    const after = await pay(sara, '350.00', 'P1', {
      at: cairo('2026-12-04T10:00:00'),
    });
    expect(after.id).not.toBe(first.id);
    expect((await balances(sara.wallet)).available).toBe('295.00');
  });

  it('#16: no key -> INVALID_INPUT, no payment at all (not even Rejected)', async () => {
    const sara = await customer();
    await expect(pay(sara, '350.00', undefined)).rejects.toThrow(
      'INVALID_INPUT',
    );
    await expect(pay(sara, '350.00', '  ')).rejects.toThrow('INVALID_INPUT');
    expect(await countPayments(sara)).toBe(0);
    expect((await balances(sara.wallet)).available).toBe('1000.00');
  });

  it("#20: an agent sends P1 for Sara, then P1 for Omar's meter 55554444 -> IDEMPOTENCY_KEY_REUSED", async () => {
    const [ag, sara, omar] = [
      await agent(),
      await customer(),
      await customer(),
    ];
    await pay(ag, '350.00', 'P1', { customer: sara });
    await expect(
      pay(ag, '350.00', 'P1', { customer: omar, input: { meter: '55554444' } }),
    ).rejects.toThrow('IDEMPOTENCY_KEY_REUSED');
    expect((await balances(ag.wallet)).available).toBe('647.50');
  });
});
