import { EntityManager } from 'typeorm';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';

export interface FraudContext {
  em: EntityManager;
  /** The customer the money is for; agents pay for customers (VEL-06). */
  customer: { id: string; status: string; paymentsBlockedUntil: Date | null };
  at: Date;
  settings: BusinessSettingsEntity;
}

/** The velocity limit was hit: the payment is Rejected and the block starts. */
export interface VelocityRejection {
  code: 'VELOCITY_LIMIT';
  message: string;
  blockUntil: Date;
}

/**
 * Chain of Responsibility: each check looks at the request and either
 * stops it or hands it to the next one. The order is the rule (VEL-01):
 * support block -> temporary block -> velocity. A refusal throws (no
 * payment is created); the velocity limit returns a rejection (a Rejected
 * payment is created, VEL-04). Adding a check is one more link.
 */
export abstract class FraudCheck {
  private next?: FraudCheck;

  /** Not named then(): an object with then() is treated as a promise. */
  setNext(next: FraudCheck): FraudCheck {
    this.next = next;
    return next;
  }

  check(ctx: FraudContext): Promise<VelocityRejection | null> {
    return this.next ? this.next.check(ctx) : Promise.resolve(null);
  }
}

/** VEL-02: blocked by support. */
export class SupportBlockCheck extends FraudCheck {
  check(ctx: FraudContext): Promise<VelocityRejection | null> {
    if (ctx.customer.status === 'BLOCKED') {
      throw new Error(
        'ACCOUNT_BLOCKED: Your account is blocked. Please contact support.',
      );
    }
    return super.check(ctx);
  }
}

/** VEL-05: the 10-minute block after the velocity limit. */
export class TemporaryBlockCheck extends FraudCheck {
  check(ctx: FraudContext): Promise<VelocityRejection | null> {
    const until = ctx.customer.paymentsBlockedUntil;
    if (until && until > ctx.at) {
      const minutes = Math.ceil((until.getTime() - ctx.at.getTime()) / 60_000);
      throw new Error(
        `ACCOUNT_TEMPORARILY_BLOCKED: Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      );
    }
    return super.check(ctx);
  }
}

/**
 * VEL-03, VEL-04: the customer's payments created in the window before
 * this attempt (an attempt exactly window-seconds old is outside it). If
 * this attempt would be one more than the limit, it is rejected and the
 * customer is blocked. Repeats never get here (IDEM-09), and top-ups are
 * not payments.
 */
export class VelocityCheck extends FraudCheck {
  async check(ctx: FraudContext): Promise<VelocityRejection | null> {
    const s = ctx.settings;
    const since = new Date(ctx.at.getTime() - s.velocityWindowSeconds * 1000);
    const [row]: { n: string }[] = await ctx.em.query(
      `SELECT count(*) AS n FROM payments WHERE customer_id = $1 AND created_at > $2`,
      [ctx.customer.id, since],
    );
    if (Number(row.n) + 1 > s.velocityMaxAttempts) {
      return {
        code: 'VELOCITY_LIMIT',
        message: `Too many payments. Try again in ${s.velocityBlockMinutes} minutes.`,
        blockUntil: new Date(
          ctx.at.getTime() + s.velocityBlockMinutes * 60_000,
        ),
      };
    }
    return super.check(ctx);
  }
}

/** Payments: the whole chain. */
export function paymentChecks(): FraudCheck {
  const first = new SupportBlockCheck();
  first.setNext(new TemporaryBlockCheck()).setNext(new VelocityCheck());
  return first;
}

/** Top-ups: the blocks only (top-ups are not velocity attempts). */
export function topUpChecks(): FraudCheck {
  const first = new SupportBlockCheck();
  first.setNext(new TemporaryBlockCheck());
  return first;
}
