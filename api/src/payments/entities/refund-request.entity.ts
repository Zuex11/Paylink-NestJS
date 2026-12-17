import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { oneOf } from '../../database/money.transformer';
import { PaymentEntity } from './payment.entity';

export const REFUND_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** refund_requests: a customer asks for a completed payment back (US-48). */
@Entity('refund_requests')
@Check(oneOf('status', REFUND_STATUSES))
export class RefundRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Unique: at most one refund request per payment. */
  @Column({ name: 'payment_id', type: 'uuid', unique: true })
  paymentId!: string;

  @OneToOne(() => PaymentEntity, { nullable: false })
  @JoinColumn({ name: 'payment_id' })
  payment?: PaymentEntity;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'varchar' })
  status!: (typeof REFUND_STATUSES)[number];

  @Column({ name: 'decision_reason', type: 'text', nullable: true })
  decisionReason!: string | null;

  @CreateDateColumn({ name: 'requested_at', type: 'timestamptz' })
  requestedAt!: Date;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt!: Date | null;
}
