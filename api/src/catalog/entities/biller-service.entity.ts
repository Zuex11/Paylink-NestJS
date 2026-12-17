import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { moneyColumn, oneOf } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';
import { BillerEntity, CATALOG_STATUSES } from './biller.entity';

export const AMOUNT_SOURCES = ['BILL_INQUIRY', 'CUSTOMER_ENTERED'] as const;

/** biller_services: what a biller sells, e.g. "Electricity bill". */
@Entity('biller_services')
@Check(oneOf('amount_source', AMOUNT_SOURCES))
@Check(oneOf('status', CATALOG_STATUSES))
export class BillerServiceEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'biller_id', type: 'uuid' })
  billerId!: string;

  @ManyToOne(() => BillerEntity, { nullable: false })
  @JoinColumn({ name: 'biller_id' })
  biller?: BillerEntity;

  @Column({ type: 'varchar' })
  name!: string;

  @Column(moneyColumn({ name: 'min_amount' }))
  minAmount!: Money;

  @Column(moneyColumn({ name: 'max_amount' }))
  maxAmount!: Money;

  @Column({ name: 'allows_partial_payment', type: 'boolean' })
  allowsPartialPayment!: boolean;

  @Column({ name: 'amount_source', type: 'varchar' })
  amountSource!: (typeof AMOUNT_SOURCES)[number];

  @Column({ type: 'varchar' })
  status!: (typeof CATALOG_STATUSES)[number];
}
