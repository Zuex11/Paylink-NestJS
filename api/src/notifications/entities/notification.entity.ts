import {
  Check,
  Column,
  Entity,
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
}
