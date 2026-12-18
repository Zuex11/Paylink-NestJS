import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserAccountEntity } from '../../accounts/entities/user-account.entity';
import { oneOf } from '../../database/money.transformer';

/** The 5 events of NOT-01 (VERIFICATION_APPROVED was added by the SPEC). */
export const NOTIFICATION_EVENTS = [
  'PAYMENT_COMPLETED',
  'PAYMENT_FAILED',
  'TOP_UP',
  'REFUND',
  'VERIFICATION_APPROVED',
] as const;
export const CHANNELS = ['SMS', 'PUSH', 'EMAIL'] as const;
export const NOTIFICATION_STATUSES = [
  'PENDING',
  'DELIVERED',
  'UNDELIVERED',
] as const;

/** notifications: one message on one channel, with its retries. */
@Entity('notifications')
// NOT-05: one notification per event, reference and channel, ever.
@Index('UQ_notification_once', ['event', 'reference', 'channel'], {
  unique: true,
})
@Check(oneOf('event', NOTIFICATION_EVENTS))
@Check(oneOf('channel', CHANNELS))
@Check(oneOf('status', NOTIFICATION_STATUSES))
export class NotificationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_account_id', type: 'uuid' })
  userAccountId!: string;

  @ManyToOne(() => UserAccountEntity, { nullable: false })
  @JoinColumn({ name: 'user_account_id' })
  userAccount?: UserAccountEntity;

  @Column({ type: 'varchar' })
  event!: (typeof NOTIFICATION_EVENTS)[number];

  @Column({ type: 'varchar' })
  channel!: (typeof CHANNELS)[number];

  @Column({ type: 'varchar' })
  status!: (typeof NOTIFICATION_STATUSES)[number];

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ name: 'next_retry_at', type: 'timestamptz', nullable: true })
  nextRetryAt!: Date | null;

  /** The text sent (NOT-02). */
  @Column({ type: 'text', nullable: true })
  message!: string | null;

  /** The payment reference or top-up id it is about, for support (US-41). */
  @Column({ type: 'varchar', nullable: true })
  reference!: string | null;

  /** NOT-04: the retry times in configuration when it was created. */
  @Column({
    name: 'retry_delays_seconds',
    type: 'int',
    array: true,
    nullable: true,
  })
  retryDelaysSeconds!: number[] | null;

  /** NOT-04: retries are counted from the first failed attempt. */
  @Column({ name: 'first_failed_at', type: 'timestamptz', nullable: true })
  firstFailedAt!: Date | null;
}
