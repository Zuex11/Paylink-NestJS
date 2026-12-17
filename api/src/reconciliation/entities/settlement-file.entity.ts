import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { BillerEntity } from '../../catalog/entities/biller.entity';

/** settlement_files: one file per biller per Cairo day (REC-01). */
@Entity('settlement_files')
@Unique('UQ_settlement_files_biller_date', ['billerId', 'businessDate'])
export class SettlementFileEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'biller_id', type: 'uuid' })
  billerId!: string;

  @ManyToOne(() => BillerEntity, { nullable: false })
  @JoinColumn({ name: 'biller_id' })
  biller?: BillerEntity;

  @Column({ name: 'business_date', type: 'date' })
  businessDate!: string;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt!: Date;

  @Column({ name: 'matched_count', type: 'int' })
  matchedCount!: number;
}
