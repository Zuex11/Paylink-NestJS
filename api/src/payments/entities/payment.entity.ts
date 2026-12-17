import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserAccountEntity } from '../../accounts/entities/user-account.entity';
import { BillerServiceEntity } from '../../catalog/entities/biller-service.entity';
import { moneyColumn, oneOf } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';
import { WalletEntity } from '../../wallet/entities/wallet.entity';

export const PAYMENT_STATES = [
  'Initiated',
  'FundsHeld',
  'SentToBiller',
  'Completed',
  'Rejected',
  'Failed',
  'Unknown',
  'Refunded',
] as const;

/**
 * payments: one bill payment. The idempotency key belongs to the sender
 * (IDEM-06): the customer, or the agent when an agent pays for them. It is
 * NOT unique: a key is forgotten after 24 hours (IDEM-07) and may then
 * start a new payment. Repeats within 24 hours are found through this
 * index by PaymentsService, under a lock on the sender (IDEM-02 to 04).
 */
@Entity('payments')
@Index('IDX_payments_sender_key', ['senderId', 'idempotencyKey'])
@Check(oneOf('state', PAYMENT_STATES))
export class PaymentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** The reference shown to the customer and sent to the biller (PAY-02). */
  @Column({ type: 'varchar', unique: true })
  reference!: string;

  @Column({ name: 'idempotency_key', type: 'varchar' })
  idempotencyKey!: string;

  @Column({ name: 'sender_id', type: 'uuid' })
  senderId!: string;

  @ManyToOne(() => UserAccountEntity, { nullable: false })
  @JoinColumn({ name: 'sender_id' })
  sender?: UserAccountEntity;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @ManyToOne(() => UserAccountEntity, { nullable: false })
  @JoinColumn({ name: 'customer_id' })
  customer?: UserAccountEntity;

  @Column({ name: 'agent_id', type: 'uuid', nullable: true })
  agentId!: string | null;

  @ManyToOne(() => UserAccountEntity)
  @JoinColumn({ name: 'agent_id' })
  agent?: UserAccountEntity;

  @Column({ name: 'biller_service_id', type: 'uuid' })
  billerServiceId!: string;

  @ManyToOne(() => BillerServiceEntity, { nullable: false })
  @JoinColumn({ name: 'biller_service_id' })
  billerService?: BillerServiceEntity;

  /** The wallet the money is held from: the customer's, or the agent float. */
  @Column({ name: 'wallet_id', type: 'uuid' })
  walletId!: string;

  @ManyToOne(() => WalletEntity, { nullable: false })
  @JoinColumn({ name: 'wallet_id' })
  wallet?: WalletEntity;

  /** The input field values, e.g. {"meter": "12345678"}. */
  @Column({ name: 'input_values', type: 'jsonb' })
  inputValues!: Record<string, string>;

  @Column(moneyColumn())
  amount!: Money;

  /** Frozen when the payment is created (FEE-06). */
  @Column(moneyColumn())
  fee!: Money;

  @Column(moneyColumn())
  total!: Money;

  /** Agent payments only, credited on Completed (PAY-03). */
  @Column(moneyColumn({ nullable: true }))
  commission!: Money | null;

  @Column({ type: 'char', length: 3, default: 'EGP' })
  currency!: string;

  @Column({ type: 'varchar' })
  state!: (typeof PAYMENT_STATES)[number];

  /** Why it was Rejected or Failed, e.g. DAILY_LIMIT_EXCEEDED. */
  @Column({ name: 'reason_code', type: 'varchar', nullable: true })
  reasonCode!: string | null;

  /** The message for the customer, e.g. "You can pay 200.00 EGP more today". */
  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ name: 'requery_count', type: 'int', default: 0 })
  requeryCount!: number;

  /**
   * When the scheduler should next look at this payment: the end of the
   * TopUpNet callback wait while SentToBiller (CB-06), or the next
   * re-query while Unknown (PAY-05). Null when nothing is due.
   */
  @Column({ name: 'next_requery_at', type: 'timestamptz', nullable: true })
  nextRequeryAt!: Date | null;

  /** PAY-07: the re-query times in configuration when it was sent, e.g. {1,5,15}. */
  @Column({
    name: 'requery_delays_minutes',
    type: 'int',
    array: true,
    nullable: true,
  })
  requeryDelaysMinutes!: number[] | null;

  /** When it became Unknown; re-queries are counted from here. */
  @Column({ name: 'unknown_at', type: 'timestamptz', nullable: true })
  unknownAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
