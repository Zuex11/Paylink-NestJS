import { DomainEvent, DomainEvents } from './domain-events';

// The event bus with the in-process transport (no RABBITMQ_URL): each
// consumer queue gets every event, a failing consumer never affects the
// publisher or the other consumers (NOT-03), and every event gets an id so
// a consumer can recognise a redelivery (NOT-05).

describe('DomainEvents (in-process transport)', () => {
  it('delivers every published event to each subscribed queue, with an id', async () => {
    const bus = new DomainEvents();
    const a: DomainEvent[] = [];
    const b: DomainEvent[] = [];
    bus.subscribe('notifications', {
      on: (e) => Promise.resolve(void a.push(e)),
    });
    bus.subscribe('reconciliation', {
      on: (e) => Promise.resolve(void b.push(e)),
    });
    bus.publish({ type: 'PAYMENT_COMPLETED', paymentId: 'p1' });
    await bus.idle();
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]).toMatchObject({ type: 'PAYMENT_COMPLETED', paymentId: 'p1' });
    expect(a[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b[0].id).toBe(a[0].id);
  });

  it('a consumer that throws does not stop the publisher or the other consumers', async () => {
    const bus = new DomainEvents();
    const seen: string[] = [];
    bus.subscribe('broken', { on: () => Promise.reject(new Error('boom')) });
    bus.subscribe('notifications', {
      on: (e) => Promise.resolve(void seen.push(e.type)),
    });
    expect(() => bus.publish({ type: 'TOP_UP', topUpId: 't1' })).not.toThrow();
    await bus.idle();
    expect(seen).toEqual(['TOP_UP']);
  });
});
