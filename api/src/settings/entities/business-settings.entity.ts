import { Check, Column, Entity, PrimaryColumn } from 'typeorm';
import { moneyColumn } from '../../database/money.transformer';
import { Money } from '../../shared/money/money';

/**
 * business_settings: the single row of configurable business values
 * (limits, velocity, timeouts, retries). Rules read them from here, never
 * from constants in the code.
 */
@Entity('business_settings')
@Check('"id" = 1')
export class BusinessSettingsEntity {
  @PrimaryColumn({ type: 'int' })
  id!: number;

  @Column(moneyColumn({ name: 'min_payment' }))
  minPayment!: Money;

  @Column(moneyColumn({ name: 'max_payment' }))
  maxPayment!: Money;

  @Column(moneyColumn({ name: 'daily_limit_basic' }))
  dailyLimitBasic!: Money;

  @Column(moneyColumn({ name: 'daily_limit_verified' }))
  dailyLimitVerified!: Money;

  @Column(moneyColumn({ name: 'min_top_up' }))
  minTopUp!: Money;

  @Column(moneyColumn({ name: 'max_top_up' }))
  maxTopUp!: Money;

  @Column({ name: 'velocity_max_attempts', type: 'int' })
  velocityMaxAttempts!: number;

  @Column({ name: 'velocity_window_seconds', type: 'int' })
  velocityWindowSeconds!: number;

  @Column({ name: 'velocity_block_minutes', type: 'int' })
  velocityBlockMinutes!: number;

  @Column({ name: 'commission_rate', type: 'numeric', precision: 7, scale: 4 })
  commissionRate!: string;

  @Column({ name: 'biller_timeout_seconds', type: 'int' })
  billerTimeoutSeconds!: number;

  @Column({
    name: 'requery_delays_minutes',
    type: 'int',
    array: true,
    default: () => "'{1,5,15}'",
  })
  requeryDelaysMinutes!: number[];

  @Column({ name: 'notification_max_retries', type: 'int', default: 3 })
  notificationMaxRetries!: number;

  @Column({
    name: 'notification_retry_delays_seconds',
    type: 'int',
    array: true,
    default: () => "'{30,300,900}'",
  })
  notificationRetryDelaysSeconds!: number[];

  @Column({ name: 'callback_timeout_minutes', type: 'int', default: 30 })
  callbackTimeoutMinutes!: number;
}
