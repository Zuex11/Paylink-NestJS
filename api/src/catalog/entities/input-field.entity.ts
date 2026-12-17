import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { BillerServiceEntity } from './biller-service.entity';

/** input_fields: what the customer types, e.g. the meter number. */
@Entity('input_fields')
@Unique('UQ_input_fields_service_name', ['billerServiceId', 'name'])
export class InputFieldEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'biller_service_id', type: 'uuid' })
  billerServiceId!: string;

  @ManyToOne(() => BillerServiceEntity, { nullable: false })
  @JoinColumn({ name: 'biller_service_id' })
  billerService?: BillerServiceEntity;

  @Column({ type: 'varchar' })
  name!: string;

  @Column({ type: 'varchar' })
  type!: string;

  @Column({ type: 'boolean' })
  required!: boolean;

  /** A regular expression the value must match, e.g. ^\d{8}$ */
  @Column({ name: 'validation_rule', type: 'varchar' })
  validationRule!: string;
}
