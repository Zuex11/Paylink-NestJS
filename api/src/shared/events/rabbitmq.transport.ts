import { Logger } from '@nestjs/common';
import { ChannelModel, ConfirmChannel, connect } from 'amqplib';
import type { DomainEvent, EventTransport } from './domain-events';

type Handler = (event: DomainEvent) => Promise<void>;

/**
 * Events through RabbitMQ: one durable topic exchange; each consumer has
 * its own durable queue bound to every event; messages are persistent.
 * A message is acknowledged only after its handler finished; if the
 * handler fails it is requeued and delivered again ("at least once"), so
 * every consumer must be idempotent (NOT-05).
 *
 * The connection is kept alive: when the broker is not there yet, or goes
 * away, the transport tries again every `retryMs` and then consumes every
 * queue again. Until then publish() fails, and the event waits in the
 * outbox. publish() succeeds only when the broker confirmed the message.
 */
export class RabbitMqTransport implements EventTransport {
  private readonly logger = new Logger('RabbitMQ');
  private readonly handlers = new Map<string, Handler>();
  private readonly retryMs: number;
  private readonly confirmMs: number;
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private retry?: NodeJS.Timeout;
  private closed = false;
  private waiting: (() => void)[] = [];

  constructor(
    private readonly url: string,
    private readonly exchange: string,
    options: { retryMs?: number; confirmMs?: number } = {},
  ) {
    this.retryMs = options.retryMs ?? 2000;
    this.confirmMs = options.confirmMs ?? 5000;
  }

  /** Starts connecting in the background; never fails (see above). */
  start(): void {
    void this.open();
  }

  /** Resolves when there is a working connection. */
  connected(): Promise<void> {
    return this.channel
      ? Promise.resolve()
      : new Promise((resolve) => this.waiting.push(resolve));
  }

  publish(event: DomainEvent): Promise<void> {
    const channel = this.channel;
    if (!channel) {
      return Promise.reject(new Error('RabbitMQ is not connected'));
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('RabbitMQ did not confirm the event')),
        this.confirmMs,
      );
      channel.publish(
        this.exchange,
        event.type,
        Buffer.from(JSON.stringify(event)),
        {
          persistent: true,
          messageId: event.id,
          contentType: 'application/json',
        },
        (error: Error | null) => {
          clearTimeout(timer);
          if (error) {
            reject(new Error(`RabbitMQ refused the event: ${error.message}`));
          } else {
            resolve();
          }
        },
      );
    });
  }

  async subscribe(queue: string, handler: Handler): Promise<void> {
    this.handlers.set(queue, handler);
    if (this.channel) {
      await this.consume(this.channel, queue, handler);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.retry);
    const { channel, connection } = this;
    this.channel = undefined;
    this.connection = undefined;
    await channel?.close().catch(() => undefined);
    await connection?.close().catch(() => undefined);
  }

  /** Tests only: cuts the socket, as a broker or network failure would. */
  cutForTest(): void {
    const socket = this.connection?.connection as unknown as {
      stream: { destroy(error: Error): void };
    };
    socket.stream.destroy(new Error('cut by the test'));
  }

  private async open(): Promise<void> {
    let connection: ChannelModel | undefined;
    try {
      connection = await connect(this.url);
      const current = connection;
      // Without an 'error' listener, Node ends the whole API on a drop.
      current.on('error', (error) =>
        this.logger.warn(`connection error: ${String(error)}`),
      );
      current.on('close', () => this.lost(current));
      const channel = await current.createConfirmChannel();
      channel.on('error', (error) =>
        this.logger.warn(`channel error: ${String(error)}`),
      );
      channel.on('close', () => {
        void current.close().catch(() => undefined);
        this.lost(current);
      });
      this.connection = current;
      await channel.assertExchange(this.exchange, 'topic', { durable: true });
      await channel.prefetch(10);
      // The queues first: an event published before its queue is bound
      // would be confirmed and dropped.
      for (const [queue, handler] of this.handlers) {
        await this.consume(channel, queue, handler);
      }
      if (this.closed || this.connection !== current) {
        throw new Error('connection closed while opening');
      }
      this.channel = channel;
      this.logger.log('connected');
      this.waiting.splice(0).forEach((resolve) => resolve());
    } catch (error) {
      this.logger.warn(`not connected: ${String(error)}`);
      this.connection = undefined;
      void connection?.close().catch(() => undefined);
      this.tryAgain();
    }
  }

  /** A connection ended: forget it and open a new one. */
  private lost(connection: ChannelModel): void {
    if (this.connection !== connection) {
      return; // an old one, or close() was called
    }
    this.connection = undefined;
    if (this.channel) {
      this.channel = undefined;
      this.tryAgain();
    }
    // Without a channel, open() is still running and tries again itself.
  }

  private tryAgain(): void {
    if (this.closed) {
      return;
    }
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.open(), this.retryMs);
  }

  private async consume(
    channel: ConfirmChannel,
    queue: string,
    handler: Handler,
  ): Promise<void> {
    await channel.assertQueue(queue, { durable: true });
    await channel.bindQueue(queue, this.exchange, '#');
    await channel.consume(queue, (message) => {
      if (!message) {
        return;
      }
      // If the channel closed meanwhile, ack and nack throw; RabbitMQ then
      // delivers the message again on the next connection.
      const answer = (how: () => void) => {
        try {
          how();
        } catch (error) {
          this.logger.warn(`${queue}: ${String(error)}`);
        }
      };
      const event = JSON.parse(message.content.toString()) as DomainEvent;
      handler(event)
        .then(() => answer(() => channel.ack(message)))
        .catch((error) => {
          this.logger.warn(
            `${queue} failed on ${event.type}, requeued: ${String(error)}`,
          );
          setTimeout(
            () => answer(() => channel.nack(message, false, true)),
            200,
          );
        });
    });
  }
}
