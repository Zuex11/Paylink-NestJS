import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { moneyColumn } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';
import { SettlementFileEntity } from './settlement-file.entity';

/** settlement_lines: one line of a settlement file. */
@Entity('settlement_lines')
export class SettlementLineEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'settlement_file_id', type: 'uuid' })
  settlementFileId!: string;

  @ManyToOne(() => SettlementFileEntity, { nullable: false })
  @JoinColumn({ name: 'settlement_file_id' })
  settlementFile?: SettlementFileEntity;

  @Column({ type: 'varchar' })
  reference!: string;

  /** The bill amount the biller received, without PayLink's fee (REC-02). */
  @Column(moneyColumn())
  amount!: Money;

  @Column({ type: 'char', length: 3, default: 'EGP' })
  currency!: string;

  @Column({ type: 'date' })
  date!: string;
}
