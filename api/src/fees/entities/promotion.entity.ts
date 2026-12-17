import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { BillerEntity } from '../../catalog/entities/biller.entity';

/** promotions: a 0.00 fee for one biller, both dates included (FEE-05). */
@Entity('promotions')
export class PromotionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'biller_id', type: 'uuid' })
  billerId!: string;

  @ManyToOne(() => BillerEntity, { nullable: false })
  @JoinColumn({ name: 'biller_id' })
  biller?: BillerEntity;

  /** Cairo calendar days, "YYYY-MM-DD". */
  @Column({ name: 'start_date', type: 'date' })
  startDate!: string;

  @Column({ name: 'end_date', type: 'date' })
  endDate!: string;
}
