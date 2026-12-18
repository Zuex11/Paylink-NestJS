import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BillerGatewayFactory } from '../billers/biller-gateway.factory';
import { PayAnswer } from '../billers/biller-gateway';
import { BillerServiceEntity } from '../catalog/entities/biller-service.entity';
import { FeesService } from '../fees/fees.service';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { DomainEvents } from '../shared/events/domain-events';
import { WalletService } from '../wallet/wallet.service';
import { PaymentState, stateOf } from './domain/payment-state';
import { PaymentStateChangeEntity } from './entities/payment-state-change.entity';
import { PaymentEntity } from './entities/payment.entity';

const PROCESSING = 'Your payment is being processed.';
/** Added to the biller timeout: no result by then means the API stopped. */
const ANSWER_GRACE_MS = 60_000;

/**
 * Payment Processing, part 2: sends a FundsHeld payment to its biller and
 * finishes it (PAY-03 to PAY-05, PAY-07).
 *
 * No database transaction stays open while the biller is called: the
 * payment is marked SentToBiller and committed first, then the biller is
 * called (up to the timeout read at that moment, PAY-07), then the result
 * is applied in a new transaction that locks the payment row. The state
 * objects (State pattern) refuse any move PAY-01 does not allow, so a late
 * answer for a payment that is already resolved changes nothing.
 */
@Injectable()
export class PaymentProcessor {
  private readonly logger = new Logger('PaymentProcessor');

  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
    private readonly fees: FeesService,
    private readonly gateways: BillerGatewayFactory,
    // Observer subject; optional so tests can build a processor by hand.
    @Optional() private readonly events: DomainEvents = new DomainEvents(),
  ) {}

  async process(paymentId: string): Promise<PaymentEntity> {
    const { payment, integrationType, timeoutMs } =
      await this.markSent(paymentId);
    const gateway = this.gateways.create(integrationType, timeoutMs);
    let answer: PayAnswer;
    try {
      answer = await gateway.pay({
        reference: payment.reference,
        account: accountOf(payment),
        amount: payment.amount,
      });
    } catch (error) {
      // The request may or may not have reached the biller: like no answer.
      this.logger.warn(`${payment.reference}: ${String(error)}`);
      answer = {
        kind: 'timeout',
        late: new Promise<PayAnswer>(() => undefined),
      };
    }
    return this.apply(paymentId, answer);
  }

  /** Applies a biller answer: a direct one, a late one, a re-query or a callback. */
  async apply(paymentId: string, answer: PayAnswer): Promise<PaymentEntity> {
    switch (answer.kind) {
      case 'confirmed':
        return this.complete(paymentId);
      case 'refused':
        return this.failAndRefund(paymentId, answer.code, answer.reason);
      case 'accepted':
        return this.load(paymentId);
      case 'timeout': {
        const unknown = await this.toUnknown(paymentId);
        // #27, #28: a late answer to the original call still resolves it.
        answer.late
          .then((late) =>
            late.kind === 'timeout' || late.kind === 'accepted'
              ? undefined
              : this.apply(paymentId, late),
          )
          .catch((error) =>
            this.logger.warn(
              `late answer for ${unknown.reference}: ${String(error)}`,
            ),
          );
        return unknown;
      }
    }
  }

  /** PAY-03: the hold becomes a charge; fee income, biller payable and commission. */
  /** `why` is recorded in the history, e.g. which settlement file resolved it. */
  async complete(
    paymentId: string,
    why = 'biller confirmed',
  ): Promise<PaymentEntity> {
    const completed = await this.change(
      paymentId,
      (s) => s.complete(),
      why,
      async (em, payment) => {
        const ref = payment.reference;
        await this.wallets.charge(
          {
            walletId: payment.walletId,
            total: payment.total,
            ref,
            actor: 'system',
          },
          em,
        );
        if (!payment.fee.isZero()) {
          await this.wallets.credit(
            {
              walletId: await this.wallets.feeIncomeWallet(em),
              amount: payment.fee,
              type: 'FEE',
              ref,
              reason: `fee for ${ref}`,
              actor: 'system',
            },
            em,
          );
        }
        await this.wallets.credit(
          {
            walletId: await this.billerWallet(em, payment),
            amount: payment.amount,
            type: 'CHARGE',
            ref,
            reason: `owed to the biller for ${ref}`,
            actor: 'system',
          },
          em,
        );
        if (payment.agentId) {
          const commission = await this.fees.commissionFor(payment.fee, em);
          payment.commission = commission;
          if (!commission.isZero()) {
            await this.wallets.credit(
              {
                walletId: payment.walletId,
                amount: commission,
                type: 'COMMISSION',
                ref,
                reason: `commission for ${ref}`,
                actor: 'system',
              },
              em,
            );
          }
        }
        payment.reasonCode = null;
        payment.reason = null;
        // Saved with the payment; a duplicate never gets here (NOT-05).
        const balance = await this.wallets.customerAvailable(
          payment.customerId,
          em,
        );
        await this.events.record(em, {
          type: 'PAYMENT_COMPLETED',
          paymentId,
          balance: balance.toString(),
        });
      },
    );
    this.events.flush(); // after the commit (NOT-03)
    return completed;
  }

  /** PAY-04: Failed with the mapped reason, then at once Refunded. */
  async failAndRefund(
    paymentId: string,
    code: string,
    reason: string,
    why = `${code}: ${reason}`,
  ): Promise<PaymentEntity> {
    const refunded = await this.dataSource.transaction(async (em) => {
      const payment = await this.lockPayment(em, paymentId);
      const failed = stateOf(payment.state).fail();
      await this.move(em, payment, failed, why);
      await this.wallets.release(
        {
          walletId: payment.walletId,
          total: payment.total,
          ref: payment.reference,
          actor: 'system',
        },
        em,
      );
      payment.reasonCode = code;
      payment.reason = reason;
      payment.nextRequeryAt = null;
      await this.move(em, payment, failed.refund(), 'held money returned');
      // One set of notifications for Failed -> Refunded.
      await this.events.record(em, { type: 'PAYMENT_FAILED', paymentId });
      return payment;
    });
    this.events.flush(); // after the commit (NOT-03)
    return refunded;
  }

  /**
   * PAY-05, CB-06: no answer in time -> Unknown, money held. Re-queries
   * follow the schedule stored when it was sent (PAY-07), counted from `at`.
   */
  toUnknown(paymentId: string, at = new Date()): Promise<PaymentEntity> {
    return this.change(
      paymentId,
      (s) => s.timeOut(),
      'no answer within the timeout',
      async (em, payment) => {
        const delays =
          payment.requeryDelaysMinutes ??
          (await em.findOneByOrFail(BusinessSettingsEntity, { id: 1 }))
            .requeryDelaysMinutes;
        payment.requeryDelaysMinutes = delays;
        payment.reason = PROCESSING;
        payment.unknownAt = at;
        payment.requeryCount = 0;
        payment.nextRequeryAt = new Date(at.getTime() + delays[0] * 60_000);
      },
    );
  }

  private async markSent(paymentId: string) {
    return this.dataSource.transaction(async (em) => {
      const payment = await this.lockPayment(em, paymentId);
      const sent = stateOf(payment.state).send();
      const [service] = await em.find(BillerServiceEntity, {
        where: { id: payment.billerServiceId },
        relations: { biller: true },
      });
      const settings = await em.findOneByOrFail(BusinessSettingsEntity, {
        id: 1,
      });
      // PAY-07: the payment keeps the re-query times and the callback wait
      // that are in configuration now, whatever changes later.
      payment.requeryDelaysMinutes = settings.requeryDelaysMinutes;
      // When the scheduler looks at it if nothing else decides it first: the
      // end of the callback wait, or, for a biller that answers at once, a
      // time that only passes if the API stopped while waiting.
      payment.nextRequeryAt = new Date(
        Date.now() +
          (service.biller!.integrationType === 'ASYNC_CALLBACK'
            ? settings.callbackTimeoutMinutes * 60_000
            : settings.billerTimeoutSeconds * 1000 + ANSWER_GRACE_MS),
      );
      await this.move(em, payment, sent, 'sent to the biller');
      return {
        payment,
        integrationType: service.biller!.integrationType,
        // PAY-07: the timeout in configuration when the payment is sent.
        timeoutMs: settings.billerTimeoutSeconds * 1000,
      };
    });
  }

  private change(
    paymentId: string,
    next: (s: PaymentState) => PaymentState,
    reason: string,
    effects: (em: EntityManager, payment: PaymentEntity) => Promise<void>,
  ): Promise<PaymentEntity> {
    return this.dataSource.transaction(async (em) => {
      const payment = await this.lockPayment(em, paymentId);
      const to = next(stateOf(payment.state));
      await effects(em, payment);
      if (to.name !== 'Unknown') {
        payment.nextRequeryAt = null;
      }
      await this.move(em, payment, to, reason);
      return payment;
    });
  }

  private async move(
    em: EntityManager,
    payment: PaymentEntity,
    to: PaymentState,
    reason: string,
  ) {
    const from = payment.state;
    payment.state = to.name;
    // Everything a payment can change after it was created. update, not
    // save: save reads the row again first, and it is locked here anyway.
    await em.update(PaymentEntity, payment.id, {
      state: payment.state,
      reasonCode: payment.reasonCode,
      reason: payment.reason,
      commission: payment.commission,
      requeryCount: payment.requeryCount,
      nextRequeryAt: payment.nextRequeryAt,
      requeryDelaysMinutes: payment.requeryDelaysMinutes,
      unknownAt: payment.unknownAt,
    });
    await em.insert(PaymentStateChangeEntity, {
      paymentId: payment.id,
      fromState: from,
      toState: to.name,
      reason,
    });
  }

  private lockPayment(
    em: EntityManager,
    paymentId: string,
  ): Promise<PaymentEntity> {
    return em.findOneOrFail(PaymentEntity, {
      where: { id: paymentId },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private load(paymentId: string): Promise<PaymentEntity> {
    return this.dataSource.manager.findOneByOrFail(PaymentEntity, {
      id: paymentId,
    });
  }

  private async billerWallet(
    em: EntityManager,
    payment: PaymentEntity,
  ): Promise<string> {
    const service = await em.findOneByOrFail(BillerServiceEntity, {
      id: payment.billerServiceId,
    });
    return this.wallets.billerWallet(service.billerId, em);
  }
}

/** The account the biller knows: the first input value (meter, account, mobile). */
export function accountOf(payment: {
  inputValues: Record<string, string>;
}): string {
  return Object.values(payment.inputValues)[0] ?? '';
}
