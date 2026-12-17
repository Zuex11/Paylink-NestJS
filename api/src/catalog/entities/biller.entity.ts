import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { oneOf } from '../../database/money.transformer';

export const CATEGORIES = [
  'ELECTRICITY',
  'WATER',
  'MOBILE',
  'INTERNET',
] as const;
export const INTEGRATION_TYPES = [
  'REST_JSON',
  'SOAP_XML',
  'ASYNC_CALLBACK',
  'BATCH_CSV',
] as const;
export const CATALOG_STATUSES = ['ACTIVE', 'DISABLED', 'DELETED'] as const;

/** billers: ElectroCo, AquaCo, TopUpNet, NetCo. */
@Entity('billers')
@Check(oneOf('category', CATEGORIES))
@Check(oneOf('integration_type', INTEGRATION_TYPES))
@Check(oneOf('status', CATALOG_STATUSES))
export class BillerEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  name!: string;

  @Column({ type: 'varchar' })
  category!: (typeof CATEGORIES)[number];

  @Column({ name: 'integration_type', type: 'varchar' })
  integrationType!: (typeof INTEGRATION_TYPES)[number];

  @Column({ type: 'varchar' })
  status!: (typeof CATALOG_STATUSES)[number];
}
