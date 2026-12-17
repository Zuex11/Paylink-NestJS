import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BillerEntity } from '../catalog/entities/biller.entity';
import { Money } from '../shared/money/money';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { isInPromotion } from './domain/cairo-date';
import { strategyFor } from './domain/fee-strategy';
import { FeeRuleEntity } from './entities/fee-rule.entity';
import { PromotionEntity } from './entities/promotion.entity';

export interface Quote {
  fee: Money;
  /** FEE-07: what the customer pays and what is held = amount + fee. */
  total: Money;
}

/**
 * Fees & Commissions. Reads the fee rules, promotions and commission rate
 * from the database on every call, so an admin change applies to the next
 * payment without a restart (FEE-06 #17, US-45).
 */
@Injectable()
export class FeesService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * FEE-01 to FEE-07: the fee for a bill created at `createdAt`. The
   * answer depends only on the creation time and the current values;
   * Payments stores it when the payment is created and never asks again,
   * which is what freezes the fee (FEE-06).
   */
  async quote(
    req: { billerId: string; amount: Money; createdAt: Date },
    manager?: EntityManager,
  ): Promise<Quote> {
    const em = manager ?? this.dataSource.manager;
    const biller = await em.findOneBy(BillerEntity, { id: req.billerId });
    if (!biller) {
      throw new Error('BILLER_NOT_FOUND');
    }
    const promotions = await em.findBy(PromotionEntity, {
      billerId: biller.id,
    });
    const fee = promotions.some((p) => isInPromotion(p, req.createdAt))
      ? Money.zero()
      : strategyFor(
          await em.findOneByOrFail(FeeRuleEntity, {
            category: biller.category,
          }),
        ).feeFor(req.amount);
    return { fee, total: req.amount.add(fee) };
  }

  /** PAY-03, FEE-04: the agent's commission, rounded half up to 0.01. */
  async commissionFor(fee: Money, manager?: EntityManager): Promise<Money> {
    const em = manager ?? this.dataSource.manager;
    const settings = await em.findOneByOrFail(BusinessSettingsEntity, {
      id: 1,
    });
    return fee.multiply(settings.commissionRate);
  }
}
