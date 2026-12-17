import { Global, Injectable, Logger, Module } from '@nestjs/common';

/** Things that happened, published after their transaction commits. */
export type DomainEvent =
  | { type: 'PAYMENT_COMPLETED'; paymentId: string }
  | { type: 'PAYMENT_FAILED'; paymentId: string }
  | { type: 'TOP_UP'; topUpId: string }
  | { type: 'VERIFICATION_APPROVED'; userId: string };

export interface DomainEventListener {
  on(event: DomainEvent): void;
}

/**
 * Observer pattern: the subject. Payments, top-ups and verification only
 * publish what happened; they do not know who listens. Notifications (and
 * later a message broker) subscribe. A listener that throws never affects
 * the publisher (NOT-03): the change is already committed.
 */
@Injectable()
export class DomainEvents {
  private readonly logger = new Logger('DomainEvents');
  private readonly listeners: DomainEventListener[] = [];

  subscribe(listener: DomainEventListener): void {
    this.listeners.push(listener);
  }

  publish(event: DomainEvent): void {
    for (const listener of this.listeners) {
      try {
        listener.on(event);
      } catch (error) {
        this.logger.error(
          `listener failed for ${event.type}: ${String(error)}`,
        );
      }
    }
  }
}

@Global()
@Module({ providers: [DomainEvents], exports: [DomainEvents] })
export class EventsModule {}
