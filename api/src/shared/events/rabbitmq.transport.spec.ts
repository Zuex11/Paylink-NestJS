import { EventEmitter } from 'node:events';
import { connect } from 'amqplib';
import { DomainEvent } from './domain-events';
import { RabbitMqTransport } from './rabbitmq.transport';

// What the transport does when the broker goes away, with amqplib replaced
// by a small fake (no broker on every laptop). test/rabbitmq.int-spec.ts
// checks the same against a real RabbitMQ in CI.

jest.mock('amqplib', () => ({ connect: jest.fn() }));

class FakeChannel extends EventEmitter {
  readonly sent: string[] = [];
  readonly consuming: string[] = [];
  confirm: 'ack' | 'nack' | 'silent' = 'ack';
  assertExchange = () => Promise.resolve();
  prefetch = () => Promise.resolve();
  assertQueue = () => Promise.resolve();
  bindQueue = () => Promise.resolve();
  consume = (queue: string) => Promise.resolve(void this.consuming.push(queue));
  close = () => Promise.resolve();
  publish(
    _exchange: string,
    key: string,
    _body: Buffer,
    _options: object,
    done: (error: Error | null) => void,
  ) {
    this.sent.push(key);
    if (this.confirm === 'ack') done(null);
    if (this.confirm === 'nack') done(new Error('nacked'));
  }
}
class FakeConnection extends EventEmitter {
  readonly channel = new FakeChannel();
  createConfirmChannel = () => Promise.resolve(this.channel);
  close = () => Promise.resolve(void this.emit('close'));
}

const event: DomainEvent = { id: 'e1', type: 'TOP_UP', topUpId: 't1' };
const connectMock = connect as unknown as jest.Mock;
let connections: FakeConnection[];
let brokerUp: boolean;
let bus: RabbitMqTransport;

beforeEach(() => {
  connections = [];
  brokerUp = true;
  connectMock.mockReset().mockImplementation(() => {
    if (!brokerUp) return Promise.reject(new Error('ECONNREFUSED'));
    const c = new FakeConnection();
    connections.push(c);
    return Promise.resolve(c);
  });
  bus = new RabbitMqTransport('amqp://fake', 'x', {
    retryMs: 10,
    confirmMs: 50,
  });
});
afterEach(() => bus.close());

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i += 1)
    await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

it('the connection drops with an error -> no crash; it reconnects and consumes again', async () => {
  await bus.subscribe('notifications', () => Promise.resolve());
  bus.start();
  await bus.connected();
  connections[0].emit('error', new Error('socket closed'));
  connections[0].emit('close');
  await until(() => connections.length === 2);
  await bus.connected();
  expect(connections[1].channel.consuming).toEqual(['notifications']);
  await bus.publish(event);
  expect(connections[1].channel.sent).toEqual(['TOP_UP']);
});

it('the broker is down at start -> start() does not fail, and it connects when the broker is up', async () => {
  brokerUp = false;
  bus.start();
  await until(() => connectMock.mock.calls.length >= 3);
  await expect(bus.publish(event)).rejects.toThrow(/not connected/i);
  brokerUp = true;
  await bus.connected();
  await expect(bus.publish(event)).resolves.toBeUndefined();
});

it.each(['nack', 'silent'] as const)(
  'publish fails when the broker does not confirm (%s), so the event stays in the outbox',
  async (answer) => {
    bus.start();
    await bus.connected();
    connections[0].channel.confirm = answer;
    await expect(bus.publish(event)).rejects.toThrow();
  },
);

it('only the channel closes -> the connection is replaced too', async () => {
  bus.start();
  await bus.connected();
  connections[0].channel.emit('close');
  await until(() => connections.length === 2);
});

it('close() stops reconnecting', async () => {
  bus.start();
  await bus.connected();
  await bus.close();
  await new Promise((r) => setTimeout(r, 50));
  expect(connections).toHaveLength(1);
});
