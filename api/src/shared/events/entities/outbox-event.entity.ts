import { Column, Entity, Generated, Index, PrimaryColumn } from 'typeorm';

/**
 * outbox_events: events saved in the same transaction as the change they
 * report, waiting to be sent (ADR 0002). published_at is empty until the
 * transport has taken the event.
 */
@Entity('outbox_events')
@Index('IDX_outbox_waiting', ['seq'], { where: 'published_at IS NULL' })
export class OutboxEventEntity {
  /** Also the event's id, so a consumer can recognise a redelivery. */
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  /** The order the events were saved in. */
  @Column({ type: 'bigint' })
  @Generated('increment')
  seq!: string;

  @Column({ type: 'varchar' })
  type!: string;

  @Column({ type: 'jsonb' })
  payload!: object;

  @Column({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'clock_timestamp()',
  })
  createdAt!: Date;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;
}
