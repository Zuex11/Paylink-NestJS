import {
  Check,
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserAccountEntity } from '../../accounts/entities/user-account.entity';
import { BillerEntity } from '../../catalog/entities/biller.entity';
import { oneOf } from '../../database/money.transformer';

export const WALLET_KINDS = [
  'CUSTOMER',
  'AGENT_FLOAT',
  'FEE_INCOME',
  'BILLER_PAYABLE',
] as const;

/**
 * wallets: a customer wallet, an agent float, PayLink's fee income or the
 * money owed to one biller. No balance column: the balance is always the
 * sum of its ledger entries (WAL-01).
 */
@Entity('wallets')
@Check(oneOf('kind', WALLET_KINDS))
export class WalletEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  kind!: (typeof WALLET_KINDS)[number];

  @Column({
    name: 'user_account_id',
    type: 'uuid',
    nullable: true,
    unique: true,
  })
  userAccountId!: string | null;

  @OneToOne(() => UserAccountEntity)
  @JoinColumn({ name: 'user_account_id' })
  userAccount?: UserAccountEntity;

  @Column({ name: 'biller_id', type: 'uuid', nullable: true, unique: true })
  billerId!: string | null;

  @OneToOne(() => BillerEntity)
  @JoinColumn({ name: 'biller_id' })
  biller?: BillerEntity;
}
