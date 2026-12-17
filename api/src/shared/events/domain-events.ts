import {
  Global,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InProcessTransport } from './in-process.transport';
import { RabbitMqTransport } from './rabbitmq.transport';

/** Things that happened, published after their transaction commits. */
export type DomainEvent = (
  | { type: 'PAYMENT_COMPLETED'; paymentId: string }
  | { type: 'PAYMENT_FAILED'; paymentId: string }
  | { type: 'TOP_UP'; topUpId: string }
  | { type: 'VERIFICATION_APPROVED'; userId: string; requestId: string }
  | { type: 'CALLBACK_CONFLICT'; paymentId: string }
) & {
  /** Unique per event, so a consumer can recognise a redelivery. */
  id?: string;
};

export interface DomainEventListener {
  on(event: DomainEvent): void | Promise<void>;
}

/** How events travel: in the process, or through RabbitMQ. */
export interface EventTransport {
  publish(event: DomainEvent): Promise<void>;
  subscribe(
    queue: string,
    handler: (event: DomainEvent) => Promise<void>,
  ): Promise<void>;
  close(): Promise<void>;
}

/**
 * Observer pattern: the subject. Payments, top-ups, verification and the
 * TopUpNet callbacks only publish what happened; Notifications and
 * Reconciliation subscribe, each with its own queue, and never affect the
 * publisher (NOT-03).
 *
 * The transport is chosen by configuration: with RABBITMQ_URL, events go
 * through RabbitMQ (durable, persistent, acknowledged after handling, so a
 * crash means redelivery, not loss); without it they stay in the process
 * (tests and a simple local run). Publishers do not know which one runs.
 */
@Injectable()
export class DomainEvents implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('DomainEvents');
  private readonly local = new InProcessTransport();
  private transport: EventTransport = this.local;
  private ready: Promise<void> = Promise.resolve();
  private readonly subscriptions: {
    queue: string;
    listener: DomainEventListener;
  }[] = [];
  private readonly publishing = new Set<Promise<void>>();

  async onModuleInit(): Promise<void> {
    const url = process.env.RABBITMQ_URL;
    if (!url) {
      return;
    }
    this.ready = RabbitMqTransport.connect(
      url,
      process.env.RABBITMQ_EXCHANGE ?? 'paylink.events',
    ).then(async (rabbit) => {
      this.transport = rabbit;
      for (const s of this.subscriptions) {
        await rabbit.subscribe(s.queue, (e) =>
          Promise.resolve(s.listener.on(e)),
        );
      }
      this.logger.log('events go through RabbitMQ');
    });
    await this.ready;
  }

  async onModuleDestroy(): Promise<void> {
    await this.transport.close();
  }

  /** A consumer and its own queue (every queue gets every event). */
  subscribe(queue: string, listener: DomainEventListener): void {
    this.subscriptions.push({ queue, listener });
    void this.transport.subscribe(queue, (e) =>
      Promise.resolve(listener.on(e)),
    );
  }

  /** Never throws into the publisher: its change is already committed. */
  publish(event: DomainEvent): void {
    const stamped = { ...event, id: event.id ?? randomUUID() };
    const work = this.ready
      .then(() => this.transport.publish(stamped))
      .catch((error) =>
        this.logger.error(`could not publish ${event.type}: ${String(error)}`),
      );
    this.publishing.add(work);
    void work.finally(() => this.publishing.delete(work));
  }

  /**
   * In-process transport only: waits until every publish in flight has
   * reached the transport and every delivery has finished (tests).
   */
  async idle(): Promise<void> {
    while (this.publishing.size > 0) {
      await Promise.all([...this.publishing]);
    }
    await this.local.idle();
  }
}

@Global()
@Module({ providers: [DomainEvents], exports: [DomainEvents] })
export class EventsModule {}
