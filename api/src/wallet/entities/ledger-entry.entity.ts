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
import { moneyColumn, oneOf } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';
import { WalletEntity } from './wallet.entity';

export const BUCKETS = ['AVAILABLE', 'HELD', 'OWED'] as const;
export const ENTRY_TYPES = [
  'TOPUP',
  'HOLD',
  'RELEASE',
  'CHARGE',
  'FEE',
  'COMMISSION',
  'REFUND',
  'REVERSAL',
] as const;

/**
 * ledger_entries: one signed change to one bucket of a wallet (WAL-01,
 * WAL-02). Append-only: a database trigger (see the migration) refuses
 * UPDATE and DELETE, so a mistake is fixed with a new reversing entry.
 */
@Entity('ledger_entries')
@Index(['walletId', 'bucket'])
@Check(oneOf('bucket', BUCKETS))
@Check(oneOf('type', ENTRY_TYPES))
export class LedgerEntryEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'wallet_id', type: 'uuid' })
  walletId!: string;

  @ManyToOne(() => WalletEntity, { nullable: false })
  @JoinColumn({ name: 'wallet_id' })
  wallet?: WalletEntity;

  /** Payment reference or top-up id; both sides of a transfer share it. */
  @Column({ name: 'transaction_ref', type: 'varchar' })
  transactionRef!: string;

  @Column({ type: 'varchar' })
  bucket!: (typeof BUCKETS)[number];

  @Column(moneyColumn())
  amount!: Money;

  @Column({ type: 'char', length: 3, default: 'EGP' })
  currency!: string;

  @Column({ type: 'varchar' })
  type!: (typeof ENTRY_TYPES)[number];

  @Column({ type: 'text' })
  reason!: string;

  /** Who caused the change (WAL-02): a user id, or "system" for jobs. */
  @Column({ type: 'varchar' })
  actor!: string;

  /** The real time of the insert (clock_timestamp), so history keeps its order. */
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'clock_timestamp()',
  })
  createdAt!: Date;
}
