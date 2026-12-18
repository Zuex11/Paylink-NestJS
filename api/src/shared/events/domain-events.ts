import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { OutboxEventEntity } from './entities/outbox-event.entity';
import { InProcessTransport } from './in-process.transport';
import { RabbitMqTransport } from './rabbitmq.transport';

/** Things that happened, saved with the change they report. */
export type DomainEvent =
  /** `balance`: the customer's, right after this event (NOT-02). */
  (
    | { type: 'PAYMENT_COMPLETED'; paymentId: string; balance?: string }
    | { type: 'PAYMENT_FAILED'; paymentId: string }
    | { type: 'TOP_UP'; topUpId: string; balance?: string }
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
  /** Starts connecting, if there is something to connect to. */
  start(): void;
  /** Fails when the event was not taken; it is then tried again. */
  publish(event: DomainEvent): Promise<void>;
  subscribe(
    queue: string,
    handler: (event: DomainEvent) => Promise<void>,
  ): Promise<void>;
  close(): Promise<void>;
}

/** Events sent per transaction. */
const BATCH = 50;
/** Sent events are kept this long, to look into a problem. */
const KEEP_DAYS = 7;
const TIDY_EVERY_MS = 60 * 60_000;

/**
 * Observer pattern: the subject. Payments, top-ups, verification and the
 * TopUpNet callbacks only say what happened; Notifications and
 * Reconciliation subscribe, each with its own queue, and never affect the
 * publisher (NOT-03).
 *
 * Outbox (ADR 0002): record() saves the event in the publisher's own
 * transaction, so the change and its event are saved together or not at
 * all. After the commit, flush() wakes the relay, which hands the waiting
 * events to the transport and marks them published. An event that could
 * not be sent (a crash, RabbitMQ down) stays in the table and is sent by
 * the next run: every OUTBOX_POLL_MS (default 1 s; 0 = off, as in the
 * tests) and at start-up. A crash between sending and marking sends it
 * twice, so consumers must be idempotent (NOT-05).
 *
 * The transport is chosen by configuration: RabbitMQ with RABBITMQ_URL,
 * otherwise inside the process. Publishers do not know which one runs.
 */
@Injectable()
export class DomainEvents implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('DomainEvents');
  private readonly transport: EventTransport;
  private relaying?: Promise<void>;
  private again = false;
  private stuck = false;
  private timer?: NodeJS.Timeout;
  private tidyTimer?: NodeJS.Timeout;

  constructor(
    /** Absent only in tests that build a publisher by hand. */
    @Optional() private readonly dataSource?: DataSource,
    @Optional() @Inject('EVENT_TRANSPORT') transport?: EventTransport,
  ) {
    this.transport = transport ?? new InProcessTransport();
  }

  /** After every module subscribed (they do it in onModuleInit). */
  onApplicationBootstrap(): void {
    this.transport.start();
    const every = Number(process.env.OUTBOX_POLL_MS ?? 1000);
    if (every > 0) {
      this.timer = setInterval(() => this.flush(), every);
      this.tidyTimer = setInterval(() => {
        this.tidy().catch((error) => this.logger.warn(String(error)));
      }, TIDY_EVERY_MS);
    }
    this.flush(); // whatever the last run left behind
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.tidyTimer);
    await this.relayed();
    await this.transport.close();
  }

  /** A consumer and its own queue (every queue gets every event). */
  subscribe(queue: string, listener: DomainEventListener): void {
    void this.transport.subscribe(queue, async (e) => {
      await listener.on(e);
    });
  }

  /** Saves the event in the caller's transaction. Call flush() after the commit. */
  async record(em: EntityManager, event: DomainEvent): Promise<void> {
    const id = event.id ?? randomUUID();
    await em.insert(OutboxEventEntity, {
      id,
      type: event.type,
      payload: { ...event, id },
    });
  }

  /** Sends what is waiting, in the background; never throws. */
  flush(): void {
    if (!this.dataSource) {
      return;
    }
    if (this.relaying) {
      this.again = true; // one more round: this event may be too new for this one
      return;
    }
    this.relaying = this.relay().finally(() => {
      this.relaying = undefined;
      if (this.again) {
        this.again = false;
        this.flush();
      }
    });
  }

  /** Deletes events sent more than KEEP_DAYS ago; never one that waits. */
  async tidy(): Promise<void> {
    await this.dataSource?.query(
      `DELETE FROM outbox_events WHERE published_at < now() - make_interval(days => $1)`,
      [KEEP_DAYS],
    );
  }

  /** Waits until nothing is being sent or handled in this process (tests). */
  async idle(): Promise<void> {
    await this.relayed();
    if (this.transport instanceof InProcessTransport) {
      await this.transport.idle();
    }
  }

  private async relayed(): Promise<void> {
    while (this.relaying) {
      await this.relaying;
    }
  }

  private async relay(): Promise<void> {
    try {
      while ((await this.relayBatch()) === BATCH);
      if (this.stuck) {
        this.logger.log('events are sent again');
      }
      this.stuck = false;
    } catch (error) {
      if (!this.stuck) {
        this.logger.warn(`events wait in the outbox: ${String(error)}`);
      }
      this.stuck = true;
    }
  }

  /**
   * Sends the oldest waiting events. Their rows are locked, and rows another
   * instance is sending are skipped, so each is sent once. That also means
   * two instances can send events in a different order than they were saved.
   */
  private async relayBatch(): Promise<number> {
    let failure: Error | undefined;
    const sent = await this.dataSource!.transaction(async (em) => {
      const rows: { id: string; payload: DomainEvent }[] = await em.query(
        `SELECT id, payload FROM outbox_events WHERE published_at IS NULL
          ORDER BY seq LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`,
      );
      const done: string[] = [];
      for (const row of rows) {
        try {
          await this.transport.publish(row.payload);
          done.push(row.id);
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          break; // keep the order; what was sent is still marked below
        }
      }
      if (done.length > 0) {
        await em.query(
          `UPDATE outbox_events SET published_at = clock_timestamp() WHERE id = ANY($1::uuid[])`,
          [done],
        );
      }
      return done.length;
    });
    if (failure) {
      throw failure;
    }
    return sent;
  }
}

const transportProvider = {
  provide: 'EVENT_TRANSPORT',
  useFactory: (): EventTransport =>
    process.env.RABBITMQ_URL
      ? new RabbitMqTransport(
          process.env.RABBITMQ_URL,
          process.env.RABBITMQ_EXCHANGE ?? 'paylink.events',
        )
      : new InProcessTransport(),
};

@Global()
@Module({
  providers: [transportProvider, DomainEvents],
  exports: [DomainEvents],
})
export class EventsModule {}
