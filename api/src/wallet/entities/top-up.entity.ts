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
import { moneyColumn, oneOf } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';
import { WalletEntity } from './wallet.entity';

export const TOP_UP_METHODS = ['CARD', 'AGENT_CASH'] as const;
export const TOP_UP_STATUSES = ['COMPLETED', 'DECLINED', 'REJECTED'] as const;

/**
 * top_ups: a card or agent cash top-up. The idempotency key belongs to the
 * sender (IDEM-06): the customer for a card top-up, the agent for cash.
 * Not unique, for the same reason as payments (IDEM-07: 24 hours).
 */
@Entity('top_ups')
@Index('IDX_top_ups_sender_key', ['senderId', 'idempotencyKey'])
@Check(oneOf('method', TOP_UP_METHODS))
@Check(oneOf('status', TOP_UP_STATUSES))
export class TopUpEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'idempotency_key', type: 'varchar' })
  idempotencyKey!: string;

  @Column({ name: 'sender_id', type: 'uuid' })
  senderId!: string;

  @ManyToOne(() => UserAccountEntity, { nullable: false })
  @JoinColumn({ name: 'sender_id' })
  sender?: UserAccountEntity;

  @Column({ name: 'wallet_id', type: 'uuid' })
  walletId!: string;

  @ManyToOne(() => WalletEntity, { nullable: false })
  @JoinColumn({ name: 'wallet_id' })
  wallet?: WalletEntity;

  @Column({ name: 'agent_id', type: 'uuid', nullable: true })
  agentId!: string | null;

  @ManyToOne(() => UserAccountEntity)
  @JoinColumn({ name: 'agent_id' })
  agent?: UserAccountEntity;

  @Column({ type: 'varchar' })
  method!: (typeof TOP_UP_METHODS)[number];

  @Column(moneyColumn())
  amount!: Money;

  @Column({ type: 'char', length: 3, default: 'EGP' })
  currency!: string;

  /** Simulated card only; never a real card number. */
  @Column({ name: 'card_last4', type: 'char', length: 4, nullable: true })
  cardLast4!: string | null;

  @Column({ type: 'varchar' })
  status!: (typeof TOP_UP_STATUSES)[number];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
