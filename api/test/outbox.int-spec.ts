import { DataSource } from 'typeorm';
import {
  DomainEvent,
  DomainEvents,
  EventTransport,
} from '../src/shared/events/domain-events';
import { InProcessTransport } from '../src/shared/events/in-process.transport';
import { Money } from '../src/shared/money/money';
import { TopUpsService } from '../src/wallet/top-ups.service';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// The outbox (ADR 0002): an event is saved in the same transaction as the
// change it reports, then sent. Expectations: NOT-03 (never changes the
// payment), NOT-05 (no event lost, none invented), not the code.

const db = new TestDatabase('outbox_test');
let ds: DataSource;

beforeAll(async () => {
  process.env.OUTBOX_POLL_MS = '0';
  ds = await db.start();
});
afterAll(() => db.stop());
beforeEach(() => ds.query(`DELETE FROM outbox_events`));

/** A broker that can be down. */
class Broker implements EventTransport {
  down = false;
  delayMs = 0;
  readonly got: DomainEvent[] = [];
  start = () => undefined;
  subscribe = () => Promise.resolve();
  close = () => Promise.resolve();
  async publish(event: DomainEvent): Promise<void> {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.down) throw new Error('broker down');
    this.got.push(event);
  }
}

const bus = (transport: EventTransport = new InProcessTransport()) =>
  new DomainEvents(ds, transport);
const paid = (paymentId: string): DomainEvent => ({
  type: 'PAYMENT_COMPLETED',
  paymentId,
});
const waiting = async () => {
  const [row]: { n: string }[] = await ds.query(
    `SELECT count(*) AS n FROM outbox_events WHERE published_at IS NULL`,
  );
  return Number(row.n);
};

describe('delivery', () => {
  it('every queue gets the event once, with the same id', async () => {
    const events = bus();
    const a: DomainEvent[] = [];
    const b: DomainEvent[] = [];
    events.subscribe('notifications', { on: (e) => void a.push(e) });
    events.subscribe('reconciliation', { on: (e) => void b.push(e) });
    await events.record(ds.manager, paid('p1'));
    events.flush();
    await events.idle();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject(paid('p1'));
    expect(a[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.map((e) => e.id)).toEqual([a[0].id]);
    expect(await waiting()).toBe(0);
  });

  it('a consumer that fails does not stop the others', async () => {
    const events = bus();
    const seen: string[] = [];
    events.subscribe('broken', { on: () => Promise.reject(new Error('boom')) });
    events.subscribe('notifications', { on: (e) => void seen.push(e.type) });
    await events.record(ds.manager, { type: 'TOP_UP', topUpId: 't1' });
    events.flush();
    await events.idle();
    expect(seen).toEqual(['TOP_UP']);
  });
});

describe('nothing is lost, nothing is invented', () => {
  it('the change rolls back -> the event never existed', async () => {
    const broker = new Broker();
    const events = bus(broker);
    await ds
      .transaction(async (em) => {
        await events.record(em, paid('rolled-back'));
        throw new Error('undo');
      })
      .catch(() => undefined);
    events.flush();
    await events.idle();
    expect(broker.got).toEqual([]);
  });

  it('the API dies after the commit, before sending -> the next start sends it', async () => {
    await ds.transaction((em) => bus().record(em, paid('crashed')));
    expect(await waiting()).toBe(1); // nobody called flush()
    const broker = new Broker();
    const restarted = bus(broker);
    restarted.onApplicationBootstrap();
    await restarted.idle();
    await restarted.onModuleDestroy();
    expect(broker.got).toEqual([expect.objectContaining(paid('crashed'))]);
    expect(await waiting()).toBe(0);
  });

  it('the broker is down for 3 events -> they wait, then arrive once each, in order', async () => {
    const broker = new Broker();
    const events = bus(broker);
    broker.down = true;
    for (const p of ['p1', 'p2', 'p3']) {
      await events.record(ds.manager, paid(p));
      events.flush();
      await events.idle();
    }
    expect(broker.got).toEqual([]);
    expect(await waiting()).toBe(3);
    broker.down = false;
    events.flush();
    await events.idle();
    expect(broker.got.map((e) => 'paymentId' in e && e.paymentId)).toEqual([
      'p1',
      'p2',
      'p3',
    ]);
    expect(await waiting()).toBe(0);
  });

  it('two API instances send 120 events at the same time -> each one once', async () => {
    // A slow broker, so both are still sending when the other one reads.
    const broker = new Broker();
    broker.delayMs = 3;
    const one = bus(broker);
    const two = bus(broker);
    for (let i = 0; i < 120; i += 1) {
      await one.record(ds.manager, paid(`p${i}`));
    }
    one.flush();
    two.flush();
    await Promise.all([one.idle(), two.idle()]);
    expect(broker.got).toHaveLength(120);
    expect(new Set(broker.got.map((e) => e.id)).size).toBe(120);
  });
});

describe('the event and the money are saved together', () => {
  const topUp = async (phone: string) => {
    const [u]: { id: string }[] = await ds.query(
      `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
       VALUES ($1, 'x', 'CUSTOMER', 'ACTIVE', 'BASIC') RETURNING id`,
      [phone],
    );
    const wallets = new WalletService(ds);
    const wallet = await wallets.openWallet('CUSTOMER', {
      userAccountId: u.id,
    });
    const run = new TopUpsService(ds, wallets, bus(new Broker())).card({
      customerId: u.id,
      amount: Money.of('500.00'),
      cardNumber: '4111111111111111',
      key: 'K1',
    });
    return {
      run,
      available: async () =>
        (await wallets.balance(wallet)).available.toString(),
    };
  };

  it('a top-up -> 500.00 and its event', async () => {
    const { run, available } = await topUp('01000007001');
    const saved = await run;
    expect(await available()).toBe('500.00');
    const rows: { payload: object }[] = await ds.query(
      `SELECT payload FROM outbox_events`,
    );
    expect(rows).toEqual([
      { payload: expect.objectContaining({ topUpId: saved.id }) as object },
    ]);
  });

  it('the event cannot be saved -> no top-up either', async () => {
    await ds.query(`
      CREATE FUNCTION no_outbox() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'SIMULATED_DATABASE_FAILURE'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER no_outbox BEFORE INSERT ON outbox_events
        FOR EACH ROW EXECUTE FUNCTION no_outbox();`);
    try {
      const { run, available } = await topUp('01000007002');
      await expect(run).rejects.toThrow('SIMULATED_DATABASE_FAILURE');
      expect(await available()).toBe('0.00');
    } finally {
      await ds.query(
        `DROP TRIGGER no_outbox ON outbox_events; DROP FUNCTION no_outbox();`,
      );
    }
  });
});

describe('old events are deleted', () => {
  it('sent more than 7 days ago -> deleted; sent later, or still waiting -> kept', async () => {
    const add = (name: string, saved: string, sent: string | null) =>
      ds.query(
        `INSERT INTO outbox_events (id, type, payload, created_at, published_at)
         VALUES (gen_random_uuid(), $1, '{}', now() - $2::interval, now() - $3::interval)`,
        [name, saved, sent],
      );
    await add('sent 8 days ago', '8 days', '8 days');
    await add('sent 6 days ago', '8 days', '6 days');
    await add('waiting for 30 days', '30 days', null);
    await bus(new Broker()).tidy();
    const left: { type: string }[] = await ds.query(
      `SELECT type FROM outbox_events ORDER BY type`,
    );
    expect(left.map((r) => r.type)).toEqual([
      'sent 6 days ago',
      'waiting for 30 days',
    ]);
  });
});
