import { DataSource } from 'typeorm';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// WalletService on a real PostgreSQL 17. Expected values come from
// docs/spec/wallet-concurrency-spec.md ("#n" = its chosen-values row,
// WAL-xx = its rules), never from the code. "At the same moment" means
// the requests are started together with Promise.allSettled, each in its
// own transaction, exactly like simultaneous API calls.

const m = (raw: string) => Money.of(raw);
const db = new TestDatabase('wallet_service');
let ds: DataSource;
let wallets: WalletService;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  // Test-only trigger: saving any entry with reference FAIL-ME fails, to
  // simulate the database failing in the middle of an operation (#4, #16).
  await ds.query(`
    CREATE FUNCTION fail_me() RETURNS trigger AS $$
    BEGIN
      IF NEW.transaction_ref = 'FAIL-ME' AND NEW.wallet_id::text = current_setting('test.fail_wallet', true) THEN
        RAISE EXCEPTION 'SIMULATED_DATABASE_FAILURE';
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await ds.query(`
    CREATE TRIGGER fail_me BEFORE INSERT ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION fail_me()`);
  // Test-only trigger: saving an entry whose reference starts with RACE-
  // takes 0.2 s. This keeps the gap between "read the balance" and "save
  // the entry" open, so requests sent at the same moment really overlap.
  // Without it they can finish one after the other by luck and the tests
  // would pass even with no lock (checked: only #15 failed then).
  await ds.query(`
    CREATE FUNCTION slow_race() RETURNS trigger AS $$
    BEGIN
      IF NEW.transaction_ref LIKE 'RACE-%' THEN
        PERFORM pg_sleep(0.2);
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await ds.query(`
    CREATE TRIGGER slow_race BEFORE INSERT ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION slow_race()`);
});

afterAll(async () => {
  await db.stop();
});

async function failSavesFor(walletId: string) {
  await ds.query(
    `ALTER DATABASE wallet_service SET test.fail_wallet = '${walletId}'`,
  );
  // New connections pick the setting up; drop the pooled ones.
  await ds.destroy();
  await ds.initialize();
}

/** Sara: a customer wallet with the given available balance. */
async function sara(available = '1000.00'): Promise<string> {
  const id = await wallets.openWallet('CUSTOMER');
  if (available !== '0.00') {
    await wallets.topUp({
      walletId: id,
      amount: m(available),
      ref: 'SEED',
      reason: 'starting balance',
      actor: 'test',
    });
  }
  return id;
}

async function agentFloat(available = '1000.00'): Promise<string> {
  const id = await wallets.openWallet('AGENT_FLOAT');
  await wallets.topUp({
    walletId: id,
    amount: m(available),
    ref: 'SEED',
    reason: 'starting float',
    actor: 'test',
  });
  return id;
}

async function balances(walletId: string) {
  const b = await wallets.balance(walletId);
  return {
    available: b.available.toString(),
    held: b.held.toString(),
    owed: b.owed.toString(),
  };
}

function outcomes(results: PromiseSettledResult<unknown>[]) {
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const errors = results
    .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    .map((r) => (r.reason as Error).message);
  return { ok, errors };
}

describe('WAL-01 / WAL-02: balances and entries in the database', () => {
  it('#1: a new wallet has 0.00 available and 0.00 held, as Money', async () => {
    const id = await wallets.openWallet('CUSTOMER');
    const b = await wallets.balance(id);
    expect(b.available).toBeInstanceOf(Money);
    expect(await balances(id)).toEqual({
      available: '0.00',
      held: '0.00',
      owed: '0.00',
    });
  });

  it('#3: a 500.00 card top-up saves one TOPUP entry with its reference and actor', async () => {
    const id = await sara('1000.00');
    await wallets.topUp({
      walletId: id,
      amount: m('500.00'),
      ref: 'TU-3',
      reason: 'card top-up',
      actor: 'sara',
    });
    const saved = (await wallets.entries(id)).filter(
      (e) => e.transactionRef === 'TU-3',
    );
    expect(
      saved.map((e) => [e.bucket, e.amount.toString(), e.type, e.actor]),
    ).toEqual([['AVAILABLE', '500.00', 'TOPUP', 'sara']]);
    expect((await balances(id)).available).toBe('1500.00');
  });

  it('#4: the database fails while saving the top-up entry -> error, nothing changed', async () => {
    const id = await sara('1000.00');
    await failSavesFor(id);
    await expect(
      wallets.topUp({
        walletId: id,
        amount: m('500.00'),
        ref: 'FAIL-ME',
        reason: 'card top-up',
        actor: 'sara',
      }),
    ).rejects.toThrow('SIMULATED_DATABASE_FAILURE');
    expect((await balances(id)).available).toBe('1000.00');
    expect(await wallets.entries(id)).toHaveLength(1); // only the seed
  });

  it('#8: available exactly 352.50 covers a 352.50 hold -> 0.00 available', async () => {
    const id = await sara('352.50');
    await wallets.hold({
      walletId: id,
      total: m('352.50'),
      ref: 'PL-8',
      actor: 'sara',
    });
    expect(await balances(id)).toEqual({
      available: '0.00',
      held: '352.50',
      owed: '0.00',
    });
  });
});

describe('WAL-03: holds at the same moment (hard case 4)', () => {
  it('#9: 400.00 available, two 352.50 holds at the same moment -> exactly one held', async () => {
    const id = await sara('400.00');
    const results = await Promise.allSettled(
      ['RACE-9a', 'RACE-9b'].map((ref) =>
        wallets.hold({ walletId: id, total: m('352.50'), ref, actor: 'sara' }),
      ),
    );
    expect(outcomes(results)).toEqual({
      ok: 1,
      errors: ['INSUFFICIENT_FUNDS'],
    });
    expect(await balances(id)).toEqual({
      available: '47.50',
      held: '352.50',
      owed: '0.00',
    });
  });

  it('#10: 800.00 available, two 352.50 holds at the same moment -> both held', async () => {
    const id = await sara('800.00');
    const results = await Promise.allSettled(
      ['RACE-10a', 'RACE-10b'].map((ref) =>
        wallets.hold({ walletId: id, total: m('352.50'), ref, actor: 'sara' }),
      ),
    );
    expect(outcomes(results)).toEqual({ ok: 2, errors: [] });
    expect(await balances(id)).toEqual({
      available: '95.00',
      held: '705.00',
      owed: '0.00',
    });
  });

  it('#11: 50 holds of 100.00 at the same moment on 1,000.00 -> exactly 10 held, 40 refused', async () => {
    const id = await sara('1000.00');
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) =>
        wallets.hold({
          walletId: id,
          total: m('100.00'),
          ref: `RACE-11-${i}`,
          actor: 'sara',
        }),
      ),
    );
    const { ok, errors } = outcomes(results);
    expect(ok).toBe(10);
    expect(errors).toHaveLength(40);
    expect(new Set(errors)).toEqual(new Set(['INSUFFICIENT_FUNDS']));
    expect(await balances(id)).toEqual({
      available: '0.00',
      held: '1000.00',
      owed: '0.00',
    });
  });

  it('#18: a release and a new hold at the same moment are both applied', async () => {
    const id = await sara('1000.00');
    await wallets.hold({
      walletId: id,
      total: m('122.50'),
      ref: 'PL-18a',
      actor: 'sara',
    });
    const results = await Promise.allSettled([
      wallets.release({
        walletId: id,
        total: m('122.50'),
        ref: 'PL-18a',
        actor: 'system',
      }),
      wallets.hold({
        walletId: id,
        total: m('352.50'),
        ref: 'RACE-18b',
        actor: 'sara',
      }),
    ]);
    expect(outcomes(results)).toEqual({ ok: 2, errors: [] });
    expect(await balances(id)).toEqual({
      available: '647.50',
      held: '352.50',
      owed: '0.00',
    });
  });
});

describe('WAL-05 / WAL-06: no lost updates, exact decimals', () => {
  it('#17: 10 top-ups of 100.00 at the same moment -> 2,000.00 and 10 entries', async () => {
    const id = await sara('1000.00');
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        wallets.topUp({
          walletId: id,
          amount: m('100.00'),
          ref: `RACE-17-${i}`,
          reason: 'card top-up',
          actor: 'sara',
        }),
      ),
    );
    expect(outcomes(results)).toEqual({ ok: 10, errors: [] });
    expect((await balances(id)).available).toBe('2000.00');
    expect(await wallets.entries(id)).toHaveLength(11);
  });

  it('#19: top-ups of 5.10 and 5.20 -> 1,010.30 exactly', async () => {
    const id = await sara('1000.00');
    for (const [amount, ref] of [
      ['5.10', 'TU-19a'],
      ['5.20', 'TU-19b'],
    ]) {
      await wallets.topUp({
        walletId: id,
        amount: m(amount),
        ref,
        reason: 'card',
        actor: 'sara',
      });
    }
    expect((await balances(id)).available).toBe('1010.30');
  });

  it('PAY-03: a hold then a charge -> held back to 0.00, available stays down', async () => {
    const id = await sara('1000.00');
    await wallets.hold({
      walletId: id,
      total: m('352.50'),
      ref: 'PL-C',
      actor: 'sara',
    });
    await wallets.charge({
      walletId: id,
      total: m('352.50'),
      ref: 'PL-C',
      actor: 'system',
    });
    expect(await balances(id)).toEqual({
      available: '647.50',
      held: '0.00',
      owed: '0.00',
    });
  });

  it('PAY-03: fee income is credited', async () => {
    const id = await wallets.openWallet('FEE_INCOME');
    await wallets.credit({
      walletId: id,
      amount: m('2.50'),
      type: 'FEE',
      ref: 'PL-F',
      reason: 'fee for PL-F',
      actor: 'system',
    });
    expect((await balances(id)).available).toBe('2.50');
  });
});

describe('WAL-04: agent cash top-ups and the float', () => {
  it('#12: cash top-up of 500.00 -> float 500.00, Sara 1,500.00, 2 entries with one reference', async () => {
    const float = await agentFloat('1000.00');
    const customer = await sara('1000.00');
    await wallets.cashTopUp({
      floatWalletId: float,
      customerWalletId: customer,
      amount: m('500.00'),
      ref: 'TU-12',
      actor: 'agent-1',
    });
    expect((await balances(float)).available).toBe('500.00');
    expect((await balances(customer)).available).toBe('1500.00');
    const both = [
      ...(await wallets.entries(float)),
      ...(await wallets.entries(customer)),
    ].filter((e) => e.transactionRef === 'TU-12');
    expect(both.map((e) => e.amount.toString()).sort()).toEqual([
      '-500.00',
      '500.00',
    ]);
  });

  it('#14: float 500.00, cash top-up 500.01 -> INSUFFICIENT_AGENT_FLOAT, nothing changes', async () => {
    const float = await agentFloat('500.00');
    const customer = await sara('1000.00');
    await expect(
      wallets.cashTopUp({
        floatWalletId: float,
        customerWalletId: customer,
        amount: m('500.01'),
        ref: 'TU-14',
        actor: 'agent-1',
      }),
    ).rejects.toThrow('INSUFFICIENT_AGENT_FLOAT');
    expect((await balances(float)).available).toBe('500.00');
    expect((await balances(customer)).available).toBe('1000.00');
  });

  it('#15: float 1,000.00, two 600.00 cash top-ups at the same moment -> exactly one passes', async () => {
    const float = await agentFloat('1000.00');
    const [s, o] = [await sara('1000.00'), await sara('1000.00')];
    const results = await Promise.allSettled(
      [s, o].map((customer, i) =>
        wallets.cashTopUp({
          floatWalletId: float,
          customerWalletId: customer,
          amount: m('600.00'),
          ref: `RACE-15-${i}`,
          actor: 'agent-1',
        }),
      ),
    );
    expect(outcomes(results)).toEqual({
      ok: 1,
      errors: ['INSUFFICIENT_AGENT_FLOAT'],
    });
    expect((await balances(float)).available).toBe('400.00');
  });

  it('#16: the customer side of a cash top-up fails -> both sides rolled back', async () => {
    const float = await agentFloat('1000.00');
    const customer = await sara('1000.00');
    await failSavesFor(customer);
    await expect(
      wallets.cashTopUp({
        floatWalletId: float,
        customerWalletId: customer,
        amount: m('500.00'),
        ref: 'FAIL-ME',
        actor: 'agent-1',
      }),
    ).rejects.toThrow('SIMULATED_DATABASE_FAILURE');
    expect((await balances(float)).available).toBe('1000.00');
    expect((await balances(customer)).available).toBe('1000.00');
  });

  it('#21: float 400.00, a 352.50 payment hold and a 300.00 cash top-up at the same moment -> exactly one', async () => {
    const float = await agentFloat('400.00');
    const omar = await sara('0.00');
    const results = await Promise.allSettled([
      wallets.hold({
        walletId: float,
        total: m('352.50'),
        ref: 'RACE-21a',
        actor: 'agent-1',
      }),
      wallets.cashTopUp({
        floatWalletId: float,
        customerWalletId: omar,
        amount: m('300.00'),
        ref: 'RACE-21b',
        actor: 'agent-1',
      }),
    ]);
    const { ok, errors } = outcomes(results);
    expect(ok).toBe(1);
    expect(errors).toHaveLength(1);
    expect(['INSUFFICIENT_FUNDS', 'INSUFFICIENT_AGENT_FLOAT']).toContain(
      errors[0],
    );
    expect(['47.50', '100.00']).toContain((await balances(float)).available);
  });
});

describe('WAL-02 / WAL-07: support corrections', () => {
  const support = { id: 'support-1', role: 'SUPPORT' as const };

  it('#22: support reverses 50.00 with a reason -> entry, audit record, 950.00', async () => {
    const id = await sara('1000.00');
    await wallets.correct({
      walletId: id,
      amount: m('50.00'),
      ref: 'CR-22',
      reason: 'duplicate top-up',
      actor: support,
    });
    expect((await balances(id)).available).toBe('950.00');
    const audits: { actor: string; reason: string; entity_id: string }[] =
      await ds.query(
        `SELECT actor, reason, entity_id FROM audit_records WHERE action = 'WALLET_CORRECTION' AND entity_id = $1`,
        [id],
      );
    expect(audits).toEqual([
      { actor: 'support-1', reason: 'duplicate top-up', entity_id: id },
    ]);
  });

  it('#23: a customer or an agent calling the correction -> FORBIDDEN, nothing saved', async () => {
    const id = await sara('1000.00');
    for (const role of ['CUSTOMER', 'AGENT'] as const) {
      await expect(
        wallets.correct({
          walletId: id,
          amount: m('50.00'),
          ref: 'CR-23',
          reason: 'trying',
          actor: { id: 'someone', role },
        }),
      ).rejects.toThrow('FORBIDDEN');
    }
    expect((await balances(id)).available).toBe('1000.00');
  });

  it('#24: a correction with no reason -> REASON_REQUIRED, no entry and no audit record', async () => {
    const id = await sara('1000.00');
    await expect(
      wallets.correct({
        walletId: id,
        amount: m('50.00'),
        ref: 'CR-24',
        reason: ' ',
        actor: support,
      }),
    ).rejects.toThrow('REASON_REQUIRED');
    expect(await wallets.entries(id)).toHaveLength(1);
    const audits: unknown[] = await ds.query(
      `SELECT 1 FROM audit_records WHERE entity_id = $1`,
      [id],
    );
    expect(audits).toHaveLength(0);
  });

  it('#25 / #28: reversing 500.00 with 100.00 left -> owed 400.00; a 400.01 top-up clears it', async () => {
    const id = await sara('100.00');
    await wallets.correct({
      walletId: id,
      amount: m('500.00'),
      ref: 'CR-25',
      reason: 'credited by mistake',
      actor: support,
    });
    expect(await balances(id)).toEqual({
      available: '0.00',
      held: '0.00',
      owed: '400.00',
    });
    await wallets.topUp({
      walletId: id,
      amount: m('400.01'),
      ref: 'TU-28',
      reason: 'card',
      actor: 'sara',
    });
    expect(await balances(id)).toEqual({
      available: '0.01',
      held: '0.00',
      owed: '0.00',
    });
  });
});

describe('joining a transaction that Payments starts (LIM-08)', () => {
  it('a hold made inside an outer transaction disappears if that transaction rolls back', async () => {
    const id = await sara('1000.00');
    await expect(
      ds.transaction(async (manager) => {
        await wallets.hold(
          { walletId: id, total: m('352.50'), ref: 'PL-T', actor: 'sara' },
          manager,
        );
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect((await balances(id)).available).toBe('1000.00');
  });

  it('WAL-03 guard: a manager outside a transaction -> TRANSACTION_REQUIRED, nothing saved', async () => {
    const id = await sara('400.00');
    // ds.manager is not inside a transaction, so a FOR UPDATE lock taken
    // through it would end with its own statement and two holds could
    // both pass (checked: available ended at -305.00).
    await expect(
      wallets.hold(
        { walletId: id, total: m('352.50'), ref: 'PL-G', actor: 'sara' },
        ds.manager,
      ),
    ).rejects.toThrow('TRANSACTION_REQUIRED');
    expect(await balances(id)).toEqual({
      available: '400.00',
      held: '0.00',
      owed: '0.00',
    });
  });
});

describe('WAL-04 / US-07: a cash top-up credits a customer wallet only', () => {
  it('cash top-up into the FEE_INCOME wallet -> NOT_A_CUSTOMER_WALLET, nothing changes', async () => {
    const float = await agentFloat('1000.00');
    const feeIncome = await wallets.openWallet('FEE_INCOME');
    await expect(
      wallets.cashTopUp({
        floatWalletId: float,
        customerWalletId: feeIncome,
        amount: m('100.00'),
        ref: 'TU-FEE',
        actor: 'agent-1',
      }),
    ).rejects.toThrow('NOT_A_CUSTOMER_WALLET');
    expect((await balances(float)).available).toBe('1000.00');
    expect((await balances(feeIncome)).available).toBe('0.00');
  });

  it('cash top-up into the float itself -> NOT_A_CUSTOMER_WALLET, no entries', async () => {
    const float = await agentFloat('1000.00');
    await expect(
      wallets.cashTopUp({
        floatWalletId: float,
        customerWalletId: float,
        amount: m('100.00'),
        ref: 'TU-SELF',
        actor: 'agent-1',
      }),
    ).rejects.toThrow('NOT_A_CUSTOMER_WALLET');
    expect(await wallets.entries(float)).toHaveLength(1); // only the seed
  });
});

describe('PayLink\'s own wallets do not make payments queue (NFR-2, WAL-05)', () => {
  it.each(['FEE_INCOME', 'BILLER_PAYABLE'] as const)(
    'a %s credit does not wait for another payment that is still saving',
    async (kind) => {
      const id = await systemWallet(kind);
      const credit = (ref: string) => ({
        walletId: id,
        amount: m('2.50'),
        type: kind === 'FEE_INCOME' ? ('FEE' as const) : ('CHARGE' as const),
        ref,
        reason: 'fee',
        actor: 'system',
      });
      const before = (await wallets.balance(id)).available;
      let second: string | undefined;
      await ds.transaction(async (em) => {
        await wallets.credit(credit('QUEUE-1'), em); // not committed yet
        const other = wallets.credit(credit('QUEUE-2')).then(() => 'saved');
        second = await Promise.race([
          other,
          new Promise<string>((r) => setTimeout(() => r('WAITED'), 1000)),
        ]);
      });
      expect(second).toBe('saved');
      expect((await wallets.balance(id)).available.toString()).toBe(
        before.add(m('5.00')).toString(),
      );
    },
  );

  it('40 fees at the same moment -> every one is in the balance, 100.00 more', async () => {
    const id = await systemWallet('FEE_INCOME');
    const before = (await wallets.balance(id)).available;
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        wallets.credit({
          walletId: id,
          amount: m('2.50'),
          type: 'FEE',
          ref: `MANY-${i}`,
          reason: 'fee',
          actor: 'system',
        }),
      ),
    );
    expect((await wallets.balance(id)).available.toString()).toBe(
      before.add(m('100.00')).toString(),
    );
  });

  it('a credit to a wallet that does not exist -> WALLET_NOT_FOUND', async () => {
    await expect(
      wallets.credit({
        walletId: '00000000-0000-4000-8000-000000000000',
        amount: m('2.50'),
        type: 'FEE',
        ref: 'NONE',
        reason: 'fee',
        actor: 'system',
      }),
    ).rejects.toThrow('WALLET_NOT_FOUND');
  });

  it('20 first payments to a new biller at the same moment -> one payable wallet', async () => {
    const [b]: { id: string }[] = await ds.query(
      `INSERT INTO billers (name, category, integration_type, status)
       VALUES ('NewCo', 'WATER', 'SOAP_XML', 'ACTIVE') RETURNING id`,
    );
    const ids = await Promise.all(
      Array.from({ length: 20 }, () =>
        ds.transaction((em) => wallets.billerWallet(b.id, em)),
      ),
    );
    expect(new Set(ids).size).toBe(1);
  });
});

async function systemWallet(
  kind: 'FEE_INCOME' | 'BILLER_PAYABLE',
): Promise<string> {
  if (kind === 'FEE_INCOME') return wallets.feeIncomeWallet();
  const [b]: { id: string }[] = await ds.query(
    `INSERT INTO billers (name, category, integration_type, status)
     VALUES ('PayableCo', 'WATER', 'SOAP_XML', 'ACTIVE') RETURNING id`,
  );
  return wallets.billerWallet(b.id);
}
