import { Logger } from '@nestjs/common';
import { Channel, ChannelModel, connect } from 'amqplib';
import type { DomainEvent, EventTransport } from './domain-events';

/**
 * Events through RabbitMQ: one durable topic exchange; each consumer has
 * its own durable queue bound to every event; messages are persistent.
 * A message is acknowledged only after its handler finished; if the
 * handler fails it is requeued and delivered again ("at least once"), so
 * every consumer must be idempotent (NOT-05).
 */
export class RabbitMqTransport implements EventTransport {
  private readonly logger = new Logger('RabbitMQ');

  private constructor(
    private readonly connection: ChannelModel,
    private readonly channel: Channel,
    private readonly exchange: string,
  ) {}

  static async connect(
    url: string,
    exchange: string,
  ): Promise<RabbitMqTransport> {
    const connection = await RabbitMqTransport.connectWithRetry(url);
    const channel = await connection.createChannel();
    await channel.assertExchange(exchange, 'topic', { durable: true });
    await channel.prefetch(10);
    return new RabbitMqTransport(connection, channel, exchange);
  }

  /**
   * The broker can report healthy a moment before it accepts connections,
   * so a refused connection at startup is retried instead of crashing the
   * API. Gives up after RABBITMQ_CONNECT_ATTEMPTS tries (default 15, 2 s
   * apart) and throws the last error.
   */
  private static async connectWithRetry(url: string): Promise<ChannelModel> {
    const attempts = Number(process.env.RABBITMQ_CONNECT_ATTEMPTS ?? 15);
    const logger = new Logger('RabbitMQ');
    for (let attempt = 1; ; attempt++) {
      try {
        return await connect(url);
      } catch (error) {
        if (attempt >= attempts) {
          throw error;
        }
        logger.warn(
          `connect failed (${String(error)}), retry ${attempt}/${attempts - 1} in 2 s`,
        );
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  publish(event: DomainEvent): Promise<void> {
    this.channel.publish(
      this.exchange,
      event.type,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        messageId: event.id,
        contentType: 'application/json',
      },
    );
    return Promise.resolve();
  }

  async subscribe(
    queue: string,
    handler: (event: DomainEvent) => Promise<void>,
  ): Promise<void> {
    await this.channel.assertQueue(queue, { durable: true });
    await this.channel.bindQueue(queue, this.exchange, '#');
    await this.channel.consume(queue, (message) => {
      if (!message) {
        return;
      }
      const event = JSON.parse(message.content.toString()) as DomainEvent;
      handler(event)
        .then(() => this.channel.ack(message))
        .catch((error) => {
          this.logger.warn(
            `${queue} failed on ${event.type}, requeued: ${String(error)}`,
          );
          setTimeout(() => this.channel.nack(message, false, true), 200);
        });
    });
  }

  async close(): Promise<void> {
    await this.channel.close().catch(() => undefined);
    await this.connection.close().catch(() => undefined);
  }
}
