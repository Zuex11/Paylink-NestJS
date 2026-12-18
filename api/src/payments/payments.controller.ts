import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { NotificationEntity } from '../notifications/entities/notification.entity';
import { Roles, User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { Money } from '../shared/money/money';
import { CheckoutService } from './checkout.service';
import { InquiryDto, PayDto } from './dto/payment.dto';
import { PaymentStateChangeEntity } from './entities/payment-state-change.entity';
import { PaymentEntity } from './entities/payment.entity';
import { LedgerEntryEntity } from '../wallet/entities/ledger-entry.entity';

@ApiTags('payments')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly checkout: CheckoutService,
  ) {}

  /** US-19, US-20 */
  @Roles('CUSTOMER', 'AGENT')
  @Post('payments/inquiry')
  @HttpCode(200)
  inquire(@Body() dto: InquiryDto) {
    return this.checkout.inquire({
      billerServiceId: dto.billerServiceId,
      inputValues: dto.inputValues,
      amount: dto.amount ? Money.of(dto.amount) : undefined,
    });
  }

  /** US-22 (customer) and US-40 (agent, with customerPhone). */
  @Roles('CUSTOMER', 'AGENT')
  @Post('payments')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async pay(
    @User() user: CurrentUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: PayDto,
  ) {
    const payment = await this.checkout.pay({
      senderId: user.id,
      senderRole: user.role,
      key,
      billerServiceId: dto.billerServiceId,
      inputValues: dto.inputValues,
      amount: Money.of(dto.amount),
      billAmount: dto.billAmount ? Money.of(dto.billAmount) : undefined,
      customerPhone: dto.customerPhone,
    });
    return view(payment);
  }

  /** The sender's or the customer's own payment. */
  @Get('payments/:reference')
  async mine(@User() user: CurrentUser, @Param('reference') reference: string) {
    const payment = await this.dataSource.manager.findOneBy(PaymentEntity, {
      reference,
    });
    if (
      !payment ||
      (payment.senderId !== user.id && payment.customerId !== user.id)
    ) {
      throw new Error('PAYMENT_NOT_FOUND');
    }
    return view(payment);
  }

  /** US-41: details, every state change, ledger entries, notifications. */
  @Roles('SUPPORT')
  @Get('support/payments/:reference')
  async support(@Param('reference') reference: string) {
    const payment = await this.dataSource.manager.findOne(PaymentEntity, {
      where: { reference },
      relations: {
        billerService: { biller: true },
        customer: true,
        agent: true,
      },
    });
    if (!payment) {
      throw new Error('PAYMENT_NOT_FOUND');
    }
    const history = await this.dataSource.manager.find(
      PaymentStateChangeEntity,
      {
        where: { paymentId: payment.id },
        order: { at: 'ASC', id: 'ASC' },
      },
    );
    const entries = await this.dataSource.manager.find(LedgerEntryEntity, {
      where: { transactionRef: reference },
    });
    const notifications = await this.dataSource.manager.find(
      NotificationEntity,
      { where: { reference }, order: { channel: 'ASC' } },
    );
    return {
      ...view(payment),
      billerName: payment.billerService?.biller?.name,
      customerPhone: payment.customer?.phoneNumber,
      agentPhone: payment.agent?.phoneNumber ?? null,
      history: history.map((h) => ({
        from: h.fromState,
        to: h.toState,
        reason: h.reason,
        at: h.at,
      })),
      ledgerEntries: entries.map((e) => ({
        walletId: e.walletId,
        bucket: e.bucket,
        type: e.type,
        amount: e.amount,
        at: e.createdAt,
      })),
      notifications: notifications.map((n) => ({
        event: n.event,
        channel: n.channel,
        status: n.status,
        message: n.message,
      })),
    };
  }
}

function view(p: PaymentEntity) {
  return {
    id: p.id,
    reference: p.reference,
    state: p.state,
    reasonCode: p.reasonCode,
    reason: p.reason,
    amount: p.amount,
    fee: p.fee,
    total: p.total,
    commission: p.commission,
    billerServiceId: p.billerServiceId,
    createdAt: p.createdAt,
  };
}
