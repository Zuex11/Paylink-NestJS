import { Injectable, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  DomainEvent,
  DomainEventListener,
  DomainEvents,
} from '../shared/events/domain-events';
import { ReconciliationDifferenceEntity } from './entities/reconciliation-difference.entity';

/**
 * Reconciliation's consumer, on its own "reconciliation" queue. A
 * conflicting TopUpNet callback (CB-05) is flagged for the report of the
 * day the payment was sent. Idempotent: a redelivered event adds nothing.
 */
@Injectable()
export class ReconciliationEvents implements DomainEventListener, OnModuleInit {
  constructor(
    private readonly dataSource: DataSource,
    private readonly events: DomainEvents,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('reconciliation', this);
  }

  async on(event: DomainEvent): Promise<void> {
    if (event.type !== 'CALLBACK_CONFLICT') {
      return;
    }
    const flagged = await this.dataSource.manager.existsBy(
      ReconciliationDifferenceEntity,
      {
        paymentId: event.paymentId,
        type: 'CONFLICTING_CALLBACK',
      },
    );
    if (!flagged) {
      await this.dataSource.manager.insert(ReconciliationDifferenceEntity, {
        paymentId: event.paymentId,
        settlementFileId: null,
        settlementLineId: null,
        type: 'CONFLICTING_CALLBACK',
      });
    }
  }
}
