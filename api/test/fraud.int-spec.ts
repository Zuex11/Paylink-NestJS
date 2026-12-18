import { DataSource } from 'typeorm';
import { AccountAccess } from '../src/accounts/account-access';
import { CatalogService } from '../src/catalog/catalog.service';
import { FeesService } from '../src/fees/fees.service';
import { PaymentEntity } from '../src/payments/entities/payment.entity';
import { PaymentsService } from '../src/payments/payments.service';
import { Money } from '../src/shared/money/money';
import { TopUpsService } from '../src/wallet/top-ups.service';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Fraud checks on a real PostgreSQL 17. Expected values come from
// docs/spec/velocity-spec.md (VEL-xx, "#n" = its chosen-values rows),
// never from the code. Every payment is ElectroCo, bill 10.00, fee 2.50.

const m = (raw: string) => Money.of(raw);
const at = (time: string) => new Date(`2026-12-10T${time}+02:00`);
const db = new TestDatabase('fraud');
let ds: DataSource;
let wallets: WalletService;
let payments: PaymentsService;
let topUps: TopUpsService;
let electroCo: string;
let phone = 2000;
let keys = 0;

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
  topUps = new TopUpsService(ds, wallets);
  const [b]: { id: string }[] = await ds.query(
    `INSERT INTO billers (name, category, integration_type, status) VALUES ('ElectroCo', 'ELECTRICITY', 'REST_JSON', 'ACTIVE') RETURNING id`,
  );
  const [s]: { id: string }[] = await ds.query(
    `INSERT INTO biller_services (biller_id, name, min_amount, max_amount, allows_partial_payment, amount_source, status)
     VALUES ($1, 'Bill', 5.00, 10000.00, false, 'BILL_INQUIRY', 'ACTIVE') RETURNING id`,
    [b.id],
  );
  electroCo = s.id;
});

afterAll(async () => {
  await db.stop();
});

interface Person {
  id: string;
  phone: string;
  wallet: string;
}

async function person(
  role: 'CUSTOMER' | 'AGENT' = 'CUSTOMER',
  available = '10000.00',
): Promise<Person> {
  phone += 1;
  const phoneNumber = `0100${phone}`;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'hash', $2, 'ACTIVE', $3) RETURNING id`,
    [phoneNumber, role, role === 'CUSTOMER' ? 'BASIC' : null],
  );
  const wallet = await wallets.openWallet(
    role === 'AGENT' ? 'AGENT_FLOAT' : 'CUSTOMER',
    { userAccountId: u.id },
  );
  await wallets.topUp({
    walletId: wallet,
    amount: m(available),
    ref: 'SEED',
    reason: 'seed',
    actor: 'test',
  });
  return { id: u.id, phone: phoneNumber, wallet };
}

function pay(
  who: Person,
  time: string,
  options: { key?: string; customer?: Person; amount?: string } = {},
): Promise<PaymentEntity> {
  keys += 1;
  return payments.create({
    idempotencyKey: options.key ?? `F-${keys}`,
    senderId: who.id,
    customerId: (options.customer ?? who).id,
    billerServiceId: electroCo,
    inputValues: { meter: '12345678901' },
    amount: m(options.amount ?? '10.00'),
    at: at(time),
  });
}

async function fiveBy(who: Person, from = 0) {
  for (let i = 0; i < 5; i += 1) {
    expect(
      (await pay(who, `10:00:${String(from + i * 10).padStart(2, '0')}`)).state,
    ).toBe('FundsHeld');
  }
}

const blockedUntil = async (who: Person) => {
  const [u]: { payments_blocked_until: Date | null }[] = await ds.query(
    `SELECT payments_blocked_until FROM user_accounts WHERE id = $1`,
    [who.id],
  );
  return u.payments_blocked_until;
};
const countPayments = async (who: Person) => {
  const [r]: { n: string }[] = await ds.query(
    `SELECT count(*) AS n FROM payments WHERE customer_id = $1`,
    [who.id],
  );
  return Number(r.n);
};

describe('VEL-04: the 6th attempt in 60 seconds', () => {
  it('#1 / #2: 5 attempts pass; the 6th at 10:00:50 -> VELOCITY_LIMIT, nothing held, blocked until 10:10:50', async () => {
    const sara = await person();
    await fiveBy(sara);
    const p = await pay(sara, '10:00:50');
    expect([p.state, p.reasonCode, p.reason]).toEqual([
      'Rejected',
      'VELOCITY_LIMIT',
      'Too many payments. Try again in 10 minutes.',
    ]);
    expect((await wallets.balance(sara.wallet)).held.toString()).toBe('62.50');
    expect((await blockedUntil(sara))?.getTime()).toBe(
      at('10:10:50').getTime(),
    );
  });

  it('#3: the 6th at 10:01:00, when the first is exactly 60 s old -> FundsHeld, not blocked', async () => {
    const sara = await person();
    await fiveBy(sara);
    expect((await pay(sara, '10:01:00')).state).toBe('FundsHeld');
    expect(await blockedUntil(sara)).toBeNull();
  });
});

describe('VEL-03: what counts as an attempt', () => {
  it('#4: rejected payments count: 3 held + 2 rejected (funds), then a 6th -> VELOCITY_LIMIT', async () => {
    const sara = await person('CUSTOMER', '40.00');
    const states: string[] = [];
    for (const time of [
      '10:00:00',
      '10:00:10',
      '10:00:20',
      '10:00:30',
      '10:00:40',
    ]) {
      states.push((await pay(sara, time)).state);
    }
    expect(states).toEqual([
      'FundsHeld',
      'FundsHeld',
      'FundsHeld',
      'Rejected',
      'Rejected',
    ]);
    expect((await pay(sara, '10:00:45')).reasonCode).toBe('VELOCITY_LIMIT');
  });

  it('#5: P1 and 5 repeats, then 4 new payments -> 5 attempts, not blocked (IDEM-09)', async () => {
    const sara = await person();
    await pay(sara, '10:00:00', { key: 'P1' });
    for (let i = 1; i <= 5; i += 1) {
      await pay(sara, `10:00:0${i}`, { key: 'P1' });
    }
    for (const time of ['10:00:10', '10:00:20', '10:00:30', '10:00:40']) {
      expect((await pay(sara, time)).state).toBe('FundsHeld');
    }
    expect(await blockedUntil(sara)).toBeNull();
  });

  it('#11: 5 card top-ups in 60 s, then a payment -> FundsHeld (top-ups are not attempts)', async () => {
    const sara = await person();
    for (let i = 0; i < 5; i += 1) {
      await topUps.card({
        customerId: sara.id,
        amount: m('100.00'),
        cardNumber: '4242424242424242',
        key: `T-${i}`,
        at: at(`10:00:0${i}`),
      });
    }
    expect((await pay(sara, '10:00:30')).state).toBe('FundsHeld');
  });
});

describe('VEL-05: during the 10-minute block', () => {
  async function blocked(): Promise<Person> {
    const sara = await person();
    await fiveBy(sara);
    expect((await pay(sara, '10:00:50')).reasonCode).toBe('VELOCITY_LIMIT');
    return sara;
  }

  it('#6: a payment at 10:05:50 -> ACCOUNT_TEMPORARILY_BLOCKED "Try again in 5 minutes.", no payment created', async () => {
    const sara = await blocked();
    const before = await countPayments(sara);
    await expect(pay(sara, '10:05:50')).rejects.toThrow(
      'ACCOUNT_TEMPORARILY_BLOCKED: Try again in 5 minutes.',
    );
    expect(await countPayments(sara)).toBe(before);
  });

  it('#7: a card top-up during the block -> ACCOUNT_TEMPORARILY_BLOCKED, not credited', async () => {
    const sara = await blocked();
    await expect(
      topUps.card({
        customerId: sara.id,
        amount: m('100.00'),
        cardNumber: '4242424242424242',
        key: 'T1',
        at: at('10:05:50'),
      }),
    ).rejects.toThrow('ACCOUNT_TEMPORARILY_BLOCKED');
    expect((await wallets.balance(sara.wallet)).available.toString()).toBe(
      '9937.50',
    );
  });

  it('#8 / #9: 1 second left -> "Try again in 1 minute."; at 10:10:50 -> FundsHeld', async () => {
    const sara = await blocked();
    await expect(pay(sara, '10:10:49')).rejects.toThrow(
      'ACCOUNT_TEMPORARILY_BLOCKED: Try again in 1 minute.',
    );
    expect((await pay(sara, '10:10:50')).state).toBe('FundsHeld');
  });

  it('#10: 10 refused payments during the block do not extend it', async () => {
    const sara = await blocked();
    for (let i = 1; i <= 9; i += 1) {
      await expect(pay(sara, `10:0${i}:00`)).rejects.toThrow(
        'ACCOUNT_TEMPORARILY_BLOCKED',
      );
    }
    await expect(pay(sara, '10:10:00')).rejects.toThrow(
      'ACCOUNT_TEMPORARILY_BLOCKED',
    );
    expect((await blockedUntil(sara))?.getTime()).toBe(
      at('10:10:50').getTime(),
    );
    expect((await pay(sara, '10:10:50')).state).toBe('FundsHeld');
  });
});

describe('VEL-06: agents', () => {
  it('#12: an agent pays 20 bills in 60 s for 20 customers -> all FundsHeld, the agent not blocked', async () => {
    const agent = await person('AGENT', '1000.00');
    for (let i = 0; i < 20; i += 1) {
      const p = await pay(agent, `10:00:${String(i * 2).padStart(2, '0')}`, {
        customer: await person(),
      });
      expect(p.state).toBe('FundsHeld');
    }
    expect(await blockedUntil(agent)).toBeNull();
  });

  it('#13: Sara made 5 payments; an agent pays a 6th for her -> VELOCITY_LIMIT, Sara blocked', async () => {
    const [agent, sara] = [await person('AGENT', '1000.00'), await person()];
    await fiveBy(sara);
    expect((await pay(agent, '10:00:50', { customer: sara })).reasonCode).toBe(
      'VELOCITY_LIMIT',
    );
    expect(await blockedUntil(sara)).not.toBeNull();
    expect(await blockedUntil(agent)).toBeNull();
  });

  it('#14: Sara is temporarily blocked; an agent pays for her -> refused, nothing held from the float', async () => {
    const [agent, sara] = [await person('AGENT', '1000.00'), await person()];
    await fiveBy(sara);
    await pay(sara, '10:00:50');
    await expect(pay(agent, '10:02:00', { customer: sara })).rejects.toThrow(
      'ACCOUNT_TEMPORARILY_BLOCKED',
    );
    expect((await wallets.balance(agent.wallet)).held.toString()).toBe('0.00');
  });
});

describe('VEL-01, VEL-02: blocked by support', () => {
  const block = (who: Person) =>
    ds.query(`UPDATE user_accounts SET status = 'BLOCKED' WHERE id = $1`, [
      who.id,
    ]);

  it('#16: a blocked account pays -> ACCOUNT_BLOCKED with the message, no payment', async () => {
    const sara = await person();
    await block(sara);
    await expect(pay(sara, '10:00:00')).rejects.toThrow(
      'ACCOUNT_BLOCKED: Your account is blocked. Please contact support.',
    );
    expect(await countPayments(sara)).toBe(0);
  });

  it('#17: an agent cash top-up for a blocked account -> ACCOUNT_BLOCKED, the float unchanged', async () => {
    const [agent, sara] = [await person('AGENT', '1000.00'), await person()];
    await block(sara);
    await expect(
      topUps.cash({
        agentId: agent.id,
        customerPhone: sara.phone,
        amount: m('100.00'),
        key: 'C1',
        at: at('10:00:00'),
      }),
    ).rejects.toThrow('ACCOUNT_BLOCKED');
    expect((await wallets.balance(agent.wallet)).available.toString()).toBe(
      '1000.00',
    );
  });

  it('#18: blocked by support AND over velocity -> ACCOUNT_BLOCKED (support block checked first)', async () => {
    const sara = await person();
    await fiveBy(sara);
    await block(sara);
    await expect(pay(sara, '10:00:50')).rejects.toThrow('ACCOUNT_BLOCKED');
  });

  it('#19: temporarily blocked AND over the daily limit -> ACCOUNT_TEMPORARILY_BLOCKED', async () => {
    const sara = await person();
    await fiveBy(sara);
    await pay(sara, '10:00:50');
    await expect(pay(sara, '10:05:00', { amount: '6000.00' })).rejects.toThrow(
      'ACCOUNT_TEMPORARILY_BLOCKED',
    );
  });

  it('#21: unblocked again -> FundsHeld', async () => {
    const sara = await person();
    await block(sara);
    await ds.query(`UPDATE user_accounts SET status = 'ACTIVE' WHERE id = $1`, [
      sara.id,
    ]);
    expect((await pay(sara, '10:00:00')).state).toBe('FundsHeld');
  });
});

describe('VEL-07: configuration read at the moment of the attempt', () => {
  it('#23: the limit raised to 10 attempts -> the 6th in 60 s passes', async () => {
    await ds.query(
      `UPDATE business_settings SET velocity_max_attempts = 10 WHERE id = 1`,
    );
    try {
      const sara = await person();
      await fiveBy(sara);
      expect((await pay(sara, '10:00:50')).state).toBe('FundsHeld');
    } finally {
      await ds.query(
        `UPDATE business_settings SET velocity_max_attempts = 5 WHERE id = 1`,
      );
    }
  });
});
