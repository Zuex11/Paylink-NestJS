import { randomUUID } from 'node:crypto';
import { DomainEvent } from '../src/shared/events/domain-events';
import { RabbitMqTransport } from '../src/shared/events/rabbitmq.transport';

// The RabbitMQ transport against a REAL broker. It runs only where one is
// available (CI starts a RabbitMQ service and sets RABBITMQ_TEST_URL);
// without it this file is skipped. Expectations: durable, persistent
// messages; each consumer queue gets every event; a message is only
// acknowledged after it was handled, so a failure means redelivery.

const url = process.env.RABBITMQ_TEST_URL;
const maybe = url ? describe : describe.skip;

maybe('RabbitMQ transport (real broker)', () => {
  const exchange = `paylink.test.${randomUUID().slice(0, 8)}`;
  const transports: RabbitMqTransport[] = [];
  const open = async () => {
    const t = new RabbitMqTransport(url!, exchange, { retryMs: 100 });
    transports.push(t);
    t.start();
    await t.connected();
    return t;
  };
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i += 1)
      await new Promise((r) => setTimeout(r, 50));
  };

  afterAll(async () => {
    for (const t of transports) await t.close();
  });

  it('delivers a published event to every consumer queue', async () => {
    const bus = await open();
    const a: DomainEvent[] = [];
    const b: DomainEvent[] = [];
    await bus.subscribe(`${exchange}.a`, (e) =>
      Promise.resolve(void a.push(e)),
    );
    await bus.subscribe(`${exchange}.b`, (e) =>
      Promise.resolve(void b.push(e)),
    );
    const id = randomUUID();
    await bus.publish({ id, type: 'PAYMENT_COMPLETED', paymentId: 'p1' });
    await waitFor(() => a.length === 1 && b.length === 1);
    expect([a[0]?.id, b[0]?.id]).toEqual([id, id]);
  });

  it('keeps a message for a consumer that starts later (durable queue, persistent message)', async () => {
    const queue = `${exchange}.late`;
    const first = await open();
    await first.subscribe(queue, () => Promise.resolve());
    await first.close();
    const publisher = await open();
    const id = randomUUID();
    await publisher.publish({ id, type: 'TOP_UP', topUpId: 't1' });
    const got: DomainEvent[] = [];
    const late = await open();
    await late.subscribe(queue, (e) => Promise.resolve(void got.push(e)));
    await waitFor(() => got.some((e) => e.id === id));
    expect(got.map((e) => e.id)).toContain(id);
  });

  it('a handler that fails gets the message again (acknowledged only after handling)', async () => {
    const bus = await open();
    let calls = 0;
    await bus.subscribe(`${exchange}.retry`, () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('first try fails'))
        : Promise.resolve();
    });
    await bus.publish({
      id: randomUUID(),
      type: 'PAYMENT_FAILED',
      paymentId: 'p2',
    });
    await waitFor(() => calls >= 2);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('the connection is cut -> it reconnects, and later events still arrive', async () => {
    const bus = await open();
    const got: DomainEvent[] = [];
    await bus.subscribe(`${exchange}.cut`, (e) =>
      Promise.resolve(void got.push(e)),
    );
    bus.cutForTest();
    const id = randomUUID();
    let sent = false;
    for (let i = 0; i < 50 && !sent; i += 1) {
      sent = await bus
        .publish({ id, type: 'TOP_UP', topUpId: 't2' })
        .then(() => true)
        .catch(
          () => new Promise<boolean>((r) => setTimeout(() => r(false), 100)),
        );
    }
    await waitFor(() => got.some((e) => e.id === id));
    expect(got.map((e) => e.id)).toContain(id);
  });
});
