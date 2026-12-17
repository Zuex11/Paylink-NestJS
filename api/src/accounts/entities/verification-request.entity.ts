import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { oneOf } from '../../database/money.transformer';
import { UserAccountEntity } from './user-account.entity';

export const VERIFICATION_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
] as const;

/** verification_requests: a customer asks to become VERIFIED. */
@Entity('verification_requests')
@Check(oneOf('status', VERIFICATION_STATUSES))
export class VerificationRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_account_id', type: 'uuid' })
  userAccountId!: string;

  @ManyToOne(() => UserAccountEntity, { nullable: false })
  @JoinColumn({ name: 'user_account_id' })
  userAccount?: UserAccountEntity;

  /** Fake data only, never a real national ID. */
  @Column({ name: 'simulated_id_number', type: 'varchar' })
  simulatedIdNumber!: string;

  @Column({ type: 'varchar' })
  status!: (typeof VERIFICATION_STATUSES)[number];

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt!: Date | null;
}
