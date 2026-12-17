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

  @CreateDateColumn({ type: 'timestamptz' })
  at!: Date;
}
