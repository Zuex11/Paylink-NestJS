import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { oneOf } from '../../database/money.transformer';
import { PaymentEntity } from '../../payments/entities/payment.entity';
import { SettlementFileEntity } from './settlement-file.entity';
import { SettlementLineEntity } from './settlement-line.entity';

/**
 * The difference types of REC-04. CONFLICTING_CALLBACK (CB-05) and
 * DUPLICATE_LINE were added by the SPECs after the ER diagram.
 */
export const DIFFERENCE_TYPES = [
  'FAILED_BUT_RECEIVED',
  'COMPLETED_MISSING',
  'AMOUNT_MISMATCH',
  'UNKNOWN_REFERENCE',
  'CONFLICTING_CALLBACK',
  'DUPLICATE_LINE',
] as const;

/**
 * reconciliation_differences: a mismatch flagged for support; nothing is
 * changed automatically (REC-04). A conflicting callback is not found in a
 * file, so settlement_file_id is optional.
 */
@Entity('reconciliation_differences')
@Index('UQ_conflict_once', ['paymentId'], {
  unique: true,
  where: "type = 'CONFLICTING_CALLBACK'",
})
@Check(oneOf('type', DIFFERENCE_TYPES))
export class ReconciliationDifferenceEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'settlement_file_id', type: 'uuid', nullable: true })
  settlementFileId!: string | null;

  @ManyToOne(() => SettlementFileEntity)
  @JoinColumn({ name: 'settlement_file_id' })
  settlementFile?: SettlementFileEntity;

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId!: string | null;

  @ManyToOne(() => PaymentEntity)
  @JoinColumn({ name: 'payment_id' })
  payment?: PaymentEntity;

  @Column({ name: 'settlement_line_id', type: 'uuid', nullable: true })
  settlementLineId!: string | null;

  @ManyToOne(() => SettlementLineEntity)
  @JoinColumn({ name: 'settlement_line_id' })
  settlementLine?: SettlementLineEntity;

  @Column({ type: 'varchar' })
  type!: (typeof DIFFERENCE_TYPES)[number];
}
