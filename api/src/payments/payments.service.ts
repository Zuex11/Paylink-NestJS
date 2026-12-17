import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import { CatalogService } from '../catalog/catalog.service';
import { cairoDate } from '../fees/domain/cairo-date';
import { paymentChecks } from '../fraud/fraud-checks';
import { FeesService } from '../fees/fees.service';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { displayAmount } from '../shared/money/display';
import { Money } from '../shared/money/money';
import { WalletEntity } from '../wallet/entities/wallet.entity';
import { WalletService } from '../wallet/wallet.service';
import { PaymentState, stateOf } from './domain/payment-state';
import { PaymentStateChangeEntity } from './entities/payment-state-change.entity';
import { PaymentEntity } from './entities/payment.entity';

export interface CreatePaymentRequest {
  /** Required for every payment (IDEM-08); belongs to the sender (IDEM-06). */
  idempotencyKey: string | undefined;
  /** Who sends the request: the customer, or an agent paying for them. */
  senderId: string;
  /** Whose bill it is; the daily limit is theirs (LIM-05). */
  customerId: string;
  billerServiceId: string;
  /** The input field values, e.g. {"meter": "12345678"}. */
  inputValues: Record<string, string>;
  amount: Money;
  /** When the payment is made; defaults to now (tests pass fixed times). */
  at?: Date;
}

interface Rejection {
  code: string;
  message: string;
}

/** IDEM-07: a key is remembered for 24 hours after its first request. */
const KEY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** LIM-03: the states whose bill amount counts toward the daily limit. */
const COUNTED_STATES = ['Completed', 'FundsHeld', 'SentToBiller', 'Unknown'];

/**
 * Payment Processing, part 1: creating a payment.
 *
 * One transaction per request:
 *   1. lock the sender and the customer rows (always in id order), so the
 *      requests of one sender, and the limit checks of one customer, run
 *      one at a time (IDEM-04, LIM-08);
 *   2. a repeat of the same key within 24 hours returns the original
 *      payment or is refused (IDEM-02, IDEM-03, IDEM-07);
 *   3. the payment is created as Initiated with its fee quoted once and
 *      stored (FEE-06);
 *   4. checks in order: LIM-01, then LIM-02 (Cairo day, customer tier,
 *      settings read now), then the hold, which locks the payer's wallet
 *      inside the same transaction (WAL-03);
 *   5. FundsHeld, or Rejected with a reason code and message and no ledger
 *      entry (PAY-02). Every state change is recorded.
 * Lock order is always users, then wallet, so two requests can never wait
 * for each other in a circle.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
    private readonly fees: FeesService,
    private readonly catalog: CatalogService,
  ) {}

  async create(req: CreatePaymentRequest): Promise<PaymentEntity> {
    const key = req.idempotencyKey?.trim();
    if (!key) {
      throw new Error('INVALID_INPUT: an idempotency key is required');
    }
    const at = req.at ?? new Date();

    return this.dataSource.transaction(async (em) => {
      const { customer, sender } = await this.lockUsers(em, req);

      const previous = await em.findOne(PaymentEntity, {
        where: {
          senderId: req.senderId,
          idempotencyKey: key,
          createdAt: MoreThan(new Date(at.getTime() - KEY_WINDOW_MS)),
        },
        order: { createdAt: 'DESC' },
      });
      if (previous) {
        if (!sameRequest(previous, req)) {
          throw new Error('IDEMPOTENCY_KEY_REUSED');
        }
        return previous;
      }

      // VEL-01: fraud checks (Chain of Responsibility) before anything is
      // created. A support or temporary block refuses the request here (no
      // payment); the velocity limit comes back as a rejection (VEL-04).
      const settings = await em.findOneByOrFail(BusinessSettingsEntity, {
        id: 1,
      });
      const velocity = await paymentChecks().check({
        em,
        customer: {
          id: customer.id,
          status: customer.status,
          paymentsBlockedUntil: customer.payments_blocked_until,
        },
        at,
        settings,
      });

      // US-16, US-17, US-18: the biller takes new payments and the input
      // values match the service's fields.
      const { service } = await this.catalog.serviceForPayment(
        em,
        req.billerServiceId,
        req.inputValues,
      );

      const isAgent = sender.id !== customer.id;
      const wallet = await em.findOneBy(WalletEntity, {
        userAccountId: sender.id,
        kind: isAgent ? 'AGENT_FLOAT' : 'CUSTOMER',
      });
      if (!wallet) {
        throw new Error('WALLET_NOT_FOUND');
      }

      const quote = await this.fees.quote(
        { billerId: service.billerId, amount: req.amount, createdAt: at },
        em,
      );
      const payment = em.create(PaymentEntity, {
        reference: `PL-${cairoDate(at).slice(0, 4)}-${randomUUID().slice(0, 8).toUpperCase()}`,
        idempotencyKey: key,
        senderId: sender.id,
        customerId: customer.id,
        agentId: isAgent ? sender.id : null,
        billerServiceId: service.id,
        walletId: wallet.id,
        inputValues: req.inputValues,
        amount: req.amount,
        fee: quote.fee,
        total: quote.total,
        commission: null,
        state: 'Initiated',
        reasonCode: null,
        reason: null,
        requeryCount: 0,
        nextRequeryAt: null,
        createdAt: at,
      });
      await em.save(payment);
      await this.record(em, payment.id, null, stateOf('Initiated'), 'created');

      if (velocity) {
        await em.query(
          `UPDATE user_accounts SET payments_blocked_until = $2 WHERE id = $1`,
          [customer.id, velocity.blockUntil],
        );
      }
      let rejection =
        (velocity && { code: velocity.code, message: velocity.message }) ??
        this.singlePaymentCheck(req.amount, settings) ??
        (await this.dailyLimitCheck(em, customer, req.amount, at, settings));
      if (!rejection) {
        try {
          await this.wallets.hold(
            {
              walletId: wallet.id,
              total: quote.total,
              ref: payment.reference,
              actor: sender.id,
            },
            em,
          );
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== 'INSUFFICIENT_FUNDS'
          ) {
            throw error;
          }
          rejection = {
            code: 'INSUFFICIENT_FUNDS',
            message: 'Your balance is not enough for this payment.',
          };
        }
      }

      const from = stateOf(payment.state);
      const to = rejection ? from.reject() : from.hold();
      payment.state = to.name;
      payment.reasonCode = rejection?.code ?? null;
      payment.reason = rejection?.message ?? null;
      await em.save(payment);
      await this.record(
        em,
        payment.id,
        from,
        to,
        rejection?.code ?? 'checks passed, total held',
      );
      return payment;
    });
  }

  /**
   * A payment made with this key by this sender in the last 24 hours, if
   * any (IDEM-07). Read without a lock: create() checks again under the
   * lock. Lets a repeat skip the biller re-inquiry.
   */
  findRepeat(
    senderId: string,
    key: string,
    at = new Date(),
  ): Promise<PaymentEntity | null> {
    return this.dataSource.manager.findOne(PaymentEntity, {
      where: {
        senderId,
        idempotencyKey: key.trim(),
        createdAt: MoreThan(new Date(at.getTime() - KEY_WINDOW_MS)),
      },
      order: { createdAt: 'DESC' },
    });
  }

  /** Locks the sender and the customer (always in id order). */
  private async lockUsers(em: EntityManager, req: CreatePaymentRequest) {
    const ids = [...new Set([req.senderId, req.customerId])].sort();
    const rows: {
      id: string;
      role: string;
      verification_level: string | null;
      status: string;
      payments_blocked_until: Date | null;
    }[] = await em.query(
      `SELECT id, role, verification_level, status, payments_blocked_until FROM user_accounts
          WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const sender = rows.find((r) => r.id === req.senderId);
    const customer = rows.find((r) => r.id === req.customerId);
    if (!sender || !customer) {
      throw new Error('USER_NOT_FOUND');
    }
    // Paying someone else's bill is for agents only (US-40).
    if (sender.id !== customer.id && sender.role !== 'AGENT') {
      throw new Error('FORBIDDEN');
    }
    return { sender, customer };
  }

  /** LIM-01 (runs first, LIM-06). */
  private singlePaymentCheck(
    amount: Money,
    settings: BusinessSettingsEntity,
  ): Rejection | null {
    if (amount.lessThan(settings.minPayment)) {
      return {
        code: 'BELOW_MIN_PAYMENT',
        message: `The minimum payment is ${displayAmount(settings.minPayment)} EGP`,
      };
    }
    if (amount.greaterThan(settings.maxPayment)) {
      return {
        code: 'ABOVE_MAX_PAYMENT',
        message: `The maximum payment is ${displayAmount(settings.maxPayment)} EGP`,
      };
    }
    return null;
  }

  /**
   * LIM-02 to LIM-05, LIM-07, LIM-09: today's counted total (bill amounts
   * of Completed and in-progress payments, LIM-03) for the customer's
   * Cairo day (LIM-04), against the limit of the customer's tier now.
   */
  private async dailyLimitCheck(
    em: EntityManager,
    customer: { id: string; verification_level: string | null },
    amount: Money,
    at: Date,
    settings: BusinessSettingsEntity,
  ): Promise<Rejection | null> {
    const [row]: { total: string }[] = await em.query(
      `SELECT COALESCE(SUM(amount), 0)::text AS total FROM payments
        WHERE customer_id = $1 AND state = ANY($2)
          AND (created_at AT TIME ZONE 'Africa/Cairo')::date = $3::date`,
      [customer.id, COUNTED_STATES, cairoDate(at)],
    );
    const limit =
      customer.verification_level === 'VERIFIED'
        ? settings.dailyLimitVerified
        : settings.dailyLimitBasic;
    const counted = Money.of(row.total);
    if (counted.add(amount).lessThanOrEqual(limit)) {
      return null;
    }
    const left = limit.subtract(counted);
    return {
      code: 'DAILY_LIMIT_EXCEEDED',
      message:
        left.isZero() || left.isNegative()
          ? "You have reached today's limit. Try again tomorrow."
          : `You can pay ${displayAmount(left)} EGP more today`,
    };
  }

  private async record(
    em: EntityManager,
    paymentId: string,
    from: PaymentState | null,
    to: PaymentState,
    reason: string,
  ): Promise<void> {
    await em.insert(PaymentStateChangeEntity, {
      paymentId,
      fromState: from?.name ?? null,
      toState: to.name,
      reason,
    });
  }
}

/** IDEM-03: the same customer, service, bill reference and amount. */
function sameRequest(previous: PaymentEntity, req: CreatePaymentRequest) {
  return (
    previous.customerId === req.customerId &&
    previous.billerServiceId === req.billerServiceId &&
    previous.amount.equals(req.amount) &&
    canonical(previous.inputValues) === canonical(req.inputValues)
  );
}

function canonical(values: Record<string, string>): string {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .map((k) => [k, values[k]]),
  );
}
