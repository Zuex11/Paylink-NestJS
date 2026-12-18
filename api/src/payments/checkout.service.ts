import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { BillerGatewayFactory } from '../billers/biller-gateway.factory';
import { CatalogService } from '../catalog/catalog.service';
import { BillerServiceEntity } from '../catalog/entities/biller-service.entity';
import { BillerEntity } from '../catalog/entities/biller.entity';
import { FeesService } from '../fees/fees.service';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { displayAmount } from '../shared/money/display';
import { Money } from '../shared/money/money';
import { PaymentEntity } from './entities/payment.entity';
import { PaymentProcessor } from './payment-processor';
import { PaymentsService } from './payments.service';

export interface Bill {
  amount: Money;
  fee: Money;
  total: Money;
}

/**
 * The customer-facing payment flow: inquiry (US-19 to US-21), then paying
 * (US-22 to US-24): re-inquire the bill (B5), check it against what the
 * customer saw, create the payment (limits, idempotency, hold) and send
 * it to the biller.
 */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly catalog: CatalogService,
    private readonly fees: FeesService,
    private readonly gateways: BillerGatewayFactory,
    private readonly payments: PaymentsService,
    private readonly processor: PaymentProcessor,
  ) {}

  /** US-19, US-20, US-21: amount, fee and total; nothing is held. */
  async inquire(req: {
    billerServiceId: string;
    inputValues: Record<string, string>;
    amount?: Money;
  }): Promise<Bill> {
    const { service, biller } = await this.catalog.serviceForPayment(
      this.dataSource.manager,
      req.billerServiceId,
      req.inputValues,
    );
    return this.bill(service, biller, req);
  }

  private async bill(
    service: BillerServiceEntity,
    biller: BillerEntity,
    req: { inputValues: Record<string, string>; amount?: Money },
  ): Promise<Bill> {
    let amount: Money;
    if (service.amountSource === 'BILL_INQUIRY') {
      const gateway = this.gateways.create(
        biller.integrationType,
        await this.timeoutMs(),
      );
      const bill = await gateway.inquire(
        Object.values(req.inputValues)[0] ?? '',
      );
      if (!bill) {
        throw new Error('BILL_NOT_FOUND');
      }
      amount = bill;
    } else {
      if (!req.amount) {
        throw new Error('INVALID_INPUT: amount is required for this service');
      }
      amount = req.amount;
      if (amount.greaterThan(service.maxAmount)) {
        throw new Error(
          `AMOUNT_ABOVE_SERVICE_MAX: The maximum for this service is ${displayAmount(service.maxAmount)} EGP.`,
        );
      }
      if (amount.lessThan(service.minAmount)) {
        throw new Error(
          `AMOUNT_BELOW_SERVICE_MIN: The minimum for this service is ${displayAmount(service.minAmount)} EGP.`,
        );
      }
    }
    const quote = await this.fees.quote({
      billerId: biller.id,
      amount,
      createdAt: new Date(),
    });
    return { amount, fee: quote.fee, total: quote.total };
  }

  /** US-22 to US-24, US-40: pay, then send to the biller. */
  async pay(req: {
    senderId: string;
    senderRole: string;
    key: string | undefined;
    billerServiceId: string;
    inputValues: Record<string, string>;
    amount: Money;
    billAmount?: Money;
    customerPhone?: string;
  }): Promise<PaymentEntity> {
    const customerId = await this.customerOf(req);
    const create = () =>
      this.payments.create({
        idempotencyKey: req.key,
        senderId: req.senderId,
        customerId,
        billerServiceId: req.billerServiceId,
        inputValues: req.inputValues,
        amount: req.amount,
      });

    // A repeated key: no new biller call, create() returns the original or
    // refuses a different request (IDEM-02, IDEM-03).
    if (
      req.key?.trim() &&
      (await this.payments.findRepeat(req.senderId, req.key))
    ) {
      return create();
    }

    const { service, biller } = await this.catalog.serviceForPayment(
      this.dataSource.manager,
      req.billerServiceId,
      req.inputValues,
    );
    if (service.amountSource === 'BILL_INQUIRY') {
      const bill = await this.bill(service, biller, {
        inputValues: req.inputValues,
      });
      if (req.billAmount && !req.billAmount.equals(bill.amount)) {
        throw new Error(
          `BILL_AMOUNT_CHANGED: The bill is now ${displayAmount(bill.amount)} EGP (fee ${displayAmount(bill.fee)}, total ${displayAmount(bill.total)}).`,
        );
      }
      if (req.amount.greaterThan(bill.amount)) {
        throw new Error(
          'AMOUNT_EXCEEDS_BILL: You cannot pay more than the bill.',
        );
      }
      if (req.amount.lessThan(bill.amount) && !service.allowsPartialPayment) {
        throw new Error(
          'PARTIAL_PAYMENT_NOT_ALLOWED: This biller only accepts the full bill amount.',
        );
      }
    } else {
      await this.bill(service, biller, req);
    }

    const payment = await create();
    return payment.state === 'FundsHeld'
      ? this.processor.process(payment.id)
      : payment;
  }

  private async customerOf(req: {
    senderId: string;
    senderRole: string;
    customerPhone?: string;
  }): Promise<string> {
    if (!req.customerPhone) {
      return req.senderId;
    }
    if (req.senderRole !== 'AGENT') {
      throw new Error('FORBIDDEN');
    }
    const customer = await this.dataSource.manager.findOneBy(
      UserAccountEntity,
      { phoneNumber: req.customerPhone, role: 'CUSTOMER' },
    );
    if (!customer) {
      throw new Error('CUSTOMER_NOT_FOUND');
    }
    return customer.id;
  }

  private async timeoutMs(): Promise<number> {
    const settings = await this.dataSource.manager.findOneByOrFail(
      BusinessSettingsEntity,
      { id: 1 },
    );
    return settings.billerTimeoutSeconds * 1000;
  }
}
