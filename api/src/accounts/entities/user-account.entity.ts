import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { oneOf } from '../../database/money.transformer';

export const ROLES = ['CUSTOMER', 'AGENT', 'SUPPORT', 'ADMIN'] as const;
export const ACCOUNT_STATUSES = [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'BLOCKED',
] as const;
export const VERIFICATION_LEVELS = ['BASIC', 'VERIFIED'] as const;

/** user_accounts: customers, agents, support and admins. */
@Entity('user_accounts')
@Check(oneOf('role', ROLES))
@Check(oneOf('status', ACCOUNT_STATUSES))
@Check(oneOf('verification_level', VERIFICATION_LEVELS))
export class UserAccountEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'phone_number', type: 'varchar', unique: true })
  phoneNumber!: string;

  @Column({ name: 'password_hash', type: 'varchar' })
  passwordHash!: string;

  @Column({ type: 'varchar', nullable: true })
  email!: string | null;

  @Column({ type: 'varchar' })
  role!: (typeof ROLES)[number];

  @Column({ type: 'varchar' })
  status!: (typeof ACCOUNT_STATUSES)[number];

  /** Customers only; null for agents, support and admins. */
  @Column({ name: 'verification_level', type: 'varchar', nullable: true })
  verificationLevel!: (typeof VERIFICATION_LEVELS)[number] | null;

  /** The phone OTP (US-02), stored as a hash; cleared once verified. */
  @Column({ name: 'otp_hash', type: 'varchar', nullable: true })
  otpHash!: string | null;

  @Column({ name: 'failed_sign_in_count', type: 'int', default: 0 })
  failedSignInCount!: number;

  @Column({ name: 'sign_in_locked_until', type: 'timestamptz', nullable: true })
  signInLockedUntil!: Date | null;

  /** Set by the velocity rule: payments are refused until this time. */
  @Column({
    name: 'payments_blocked_until',
    type: 'timestamptz',
    nullable: true,
  })
  paymentsBlockedUntil!: Date | null;
}
