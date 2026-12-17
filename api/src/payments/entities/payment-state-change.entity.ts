import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { PaymentEntity } from './payment.entity';

/** payment_state_changes: the history of every state change of a payment. */
@Entity('payment_state_changes')
export class PaymentStateChangeEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId!: string;

  @ManyToOne(() => PaymentEntity, { nullable: false })
  @JoinColumn({ name: 'payment_id' })
  payment?: PaymentEntity;

  /** Null for the first state (Initiated). */
  @Column({ name: 'from_state', type: 'varchar', nullable: true })
  fromState!: string | null;

  @Column({ name: 'to_state', type: 'varchar' })
  toState!: string;

  @Column({ type: 'text' })
  reason!: string;

  /**
   * clock_timestamp(), not now(): now() is the start of the transaction, so
   * Failed and Refunded (saved in one transaction) would get the same time
   * and the history (US-41) could show them in the wrong order.
   */
  @CreateDateColumn({ type: 'timestamptz', default: () => 'clock_timestamp()' })
  at!: Date;
}
