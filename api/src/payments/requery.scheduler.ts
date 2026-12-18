import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { BillerGatewayFactory } from '../billers/biller-gateway.factory';
import { BillerServiceEntity } from '../catalog/entities/biller-service.entity';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { PaymentEntity } from './entities/payment.entity';
import { PaymentProcessor } from './payment-processor';

/**
 * Command pattern: each piece of work due later is turned into an object
 * with one method, execute(). The scheduler only knows "run the commands
 * that are due"; what each command does is inside it.
 */
interface ScheduledCommand {
  execute(): Promise<void>;
}

/**
 * A taken payment comes due again after this time, unless its command
 * finished: the API may stop in between. Longer than a round can take.
 */
const TAKEN_MS = 10 * 60_000;
/** Commands running at the same time, so one slow biller holds up few. */
const AT_ONCE = 20;

/** Held but never sent, because the API stopped in between: send it now. */
class SendCommand implements ScheduledCommand {
  constructor(
    private readonly processor: PaymentProcessor,
    private readonly paymentId: string,
  ) {}

  async execute(): Promise<void> {
    // It is marked SentToBiller before the biller is called, so a payment
    // that is still FundsHeld was never sent.
    await this.processor.process(this.paymentId);
  }
}

/**
 * No result within the wait -> Unknown, re-queries start: no TopUpNet
 * callback (CB-06), or the API stopped while a biller was answering.
 */
class CallbackDeadlineCommand implements ScheduledCommand {
  constructor(
    private readonly processor: PaymentProcessor,
    private readonly paymentId: string,
    private readonly now: Date,
  ) {}

  async execute(): Promise<void> {
    await this.processor.toUnknown(this.paymentId, this.now);
  }
}

/**
 * PAY-05: ask the biller what happened to an Unknown payment. "paid" ->
 * Completed; "refused" or "no such payment" -> Failed -> Refunded; no
 * answer -> try again at the next time in the payment's own schedule, and
 * after the last one wait for the settlement file (PAY-06: never refunded
 * automatically).
 */
class RequeryCommand implements ScheduledCommand {
  constructor(
    private readonly dataSource: DataSource,
    private readonly processor: PaymentProcessor,
    private readonly gateways: BillerGatewayFactory,
    private readonly paymentId: string,
  ) {}

  async execute(): Promise<void> {
    const payment = await this.dataSource.manager.findOneByOrFail(
      PaymentEntity,
      { id: this.paymentId },
    );
    const service = await this.dataSource.manager.findOneOrFail(
      BillerServiceEntity,
      {
        where: { id: payment.billerServiceId },
        relations: { biller: true },
      },
    );
    const settings = await this.dataSource.manager.findOneByOrFail(
      BusinessSettingsEntity,
      { id: 1 },
    );
    const gateway = this.gateways.create(
      service.biller!.integrationType,
      settings.billerTimeoutSeconds * 1000,
    );
    const status = await gateway
      .status(payment.reference)
      .catch(() => 'NO_ANSWER' as const);
    if (status === 'PAID') {
      await this.processor.complete(payment.id);
    } else if (status === 'REFUSED') {
      await this.processor.failAndRefund(
        payment.id,
        'BILLER_REFUSED',
        'The biller refused the payment.',
      );
    } else if (status === 'NOT_FOUND') {
      await this.processor.failAndRefund(
        payment.id,
        'NOT_RECEIVED',
        'The biller did not receive the payment.',
      );
    } else {
      await this.scheduleNext(payment.id);
    }
  }

  private async scheduleNext(paymentId: string): Promise<void> {
    await this.dataSource.transaction(async (em) => {
      await em.query(`SELECT id FROM payments WHERE id = $1 FOR UPDATE`, [
        paymentId,
      ]);
      const p = await em.findOneByOrFail(PaymentEntity, { id: paymentId });
      if (p.state !== 'Unknown') {
        return; // resolved meanwhile (a late answer or a callback)
      }
      const delays = p.requeryDelaysMinutes ?? [];
      p.requeryCount += 1;
      p.nextRequeryAt =
        p.requeryCount < delays.length && p.unknownAt
          ? new Date(p.unknownAt.getTime() + delays[p.requeryCount] * 60_000)
          : null; // retries used up: wait for reconciliation (PAY-06)
      await em.save(p);
    });
  }
}

/**
 * Finds the payments that are due (next_requery_at has passed), turns each
 * into a command and runs it. In the app it polls every REQUERY_POLL_MS
 * (default 15 s; 0 turns polling off, as the tests do and call runDue with
 * their own clock).
 */
@Injectable()
export class RequeryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RequeryScheduler');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly processor: PaymentProcessor,
    private readonly gateways: BillerGatewayFactory,
  ) {}

  onModuleInit(): void {
    const every = Number(process.env.REQUERY_POLL_MS ?? 15_000);
    if (every > 0) {
      this.timer = setInterval(() => {
        this.runDue(new Date()).catch((error) =>
          this.logger.error(String(error)),
        );
      }, every);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Runs every command due at `now`; returns how many ran. */
  async runDue(now: Date): Promise<number> {
    const commands = (await this.claimDue(now)).map((p) =>
      this.commandFor(p, now),
    );
    for (let i = 0; i < commands.length; i += AT_ONCE) {
      await Promise.all(
        commands.slice(i, i + AT_ONCE).map((command) =>
          // e.g. INVALID_STATE_TRANSITION: a callback resolved it meanwhile.
          command.execute().catch((error) => this.logger.warn(String(error))),
        ),
      );
    }
    return commands.length;
  }

  private commandFor(
    p: { id: string; state: string },
    now: Date,
  ): ScheduledCommand {
    switch (p.state) {
      case 'FundsHeld':
        return new SendCommand(this.processor, p.id);
      case 'SentToBiller':
        return new CallbackDeadlineCommand(this.processor, p.id, now);
      default:
        return new RequeryCommand(
          this.dataSource,
          this.processor,
          this.gateways,
          p.id,
        );
    }
  }

  /**
   * Takes the due payments and moves their next time on in one transaction,
   * so a second app instance (SKIP LOCKED) does not run the same command.
   */
  private claimDue(now: Date): Promise<{ id: string; state: string }[]> {
    return this.dataSource.transaction(async (em) => {
      const rows: { id: string; state: string }[] = await em.query(
        `SELECT id, state FROM payments
          WHERE next_requery_at <= $1 AND state IN ('FundsHeld', 'SentToBiller', 'Unknown')
          ORDER BY next_requery_at FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (rows.length > 0) {
        await em.query(
          `UPDATE payments SET next_requery_at = $2 WHERE id = ANY($1::uuid[])`,
          [rows.map((r) => r.id), new Date(now.getTime() + TAKEN_MS)],
        );
      }
      return rows;
    });
  }
}
