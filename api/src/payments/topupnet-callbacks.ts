import {
  Controller,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { refusal } from '../billers/biller-gateway';
import { TOPUPNET_CODES } from '../billers/topupnet.gateway';
import { Public } from '../shared/auth/auth.decorators';
import { DomainEvents } from '../shared/events/domain-events';
import { PaymentEntity } from './entities/payment.entity';
import { PaymentProcessor } from './payment-processor';

/**
 * TopUpNet callbacks (US-32, CB-01 to CB-08, hard case 6).
 * 1. The HMAC signature is checked before anything else (CB-08), against
 *    TOPUPNET_SECRET from configuration, so an unsigned caller cannot even
 *    learn whether a reference exists.
 * 2. An unknown reference -> 404 PAYMENT_NOT_FOUND (CB-04).
 * 3. The first result decides (CB-01). The payment row is locked while it
 *    is applied, so of several callbacks at the same moment one applies
 *    and the state machine refuses the others (CB-03).
 * 4. A later callback with the same result is a duplicate; with the
 *    opposite result it is a conflict, logged and published as a
 *    CALLBACK_CONFLICT event for Reconciliation (CB-02, CB-05). Both
 *    answer 200 (CB-07).
 */
@Injectable()
export class TopUpNetCallbacks {
  private readonly logger = new Logger('TopUpNetCallback');

  constructor(
    private readonly dataSource: DataSource,
    private readonly processor: PaymentProcessor,
    private readonly events: DomainEvents,
  ) {}

  async handle(
    raw: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ received: true }> {
    if (!this.signedByTopUpNet(raw, signature)) {
      this.logger.warn('callback with a missing or wrong signature refused');
      throw new Error(
        'INVALID_SIGNATURE: The callback signature is missing or wrong.',
      );
    }
    const body = JSON.parse(raw!.toString('utf8')) as {
      reference?: string;
      result?: string;
      errorCode?: string;
    };
    const payment = body.reference
      ? await this.dataSource.manager.findOneBy(PaymentEntity, {
          reference: body.reference,
        })
      : null;
    if (!payment) {
      this.logger.warn(
        `callback for unknown reference "${body.reference ?? ''}"`,
      );
      throw new Error('PAYMENT_NOT_FOUND');
    }
    const success = body.result === 'success';
    try {
      if (success) {
        await this.processor.complete(payment.id);
      } else {
        const r = refusal(body.errorCode ?? 'FAILED', TOPUPNET_CODES);
        if (r.unknown) {
          this.logger.warn(
            `unknown TopUpNet error code ${r.code} for ${payment.reference}`,
          );
        }
        await this.processor.failAndRefund(payment.id, r.code, r.reason);
      }
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.startsWith('INVALID_STATE_TRANSITION')
      ) {
        throw error;
      }
      await this.alreadyDecided(payment.id, success);
    }
    return { received: true };
  }

  private async alreadyDecided(
    paymentId: string,
    success: boolean,
  ): Promise<void> {
    const now = await this.dataSource.manager.findOneByOrFail(PaymentEntity, {
      id: paymentId,
    });
    const same = success
      ? now.state === 'Completed'
      : now.state === 'Refunded' || now.state === 'Failed';
    if (same) {
      this.logger.log(`duplicate callback for ${now.reference}`);
      return;
    }
    this.logger.warn(
      `conflicting callback for ${now.reference}: ${success ? 'success' : 'failed'} but it is ${now.state}`,
    );
    // Reconciliation flags it for support, as an event (event-driven).
    // Saved before TopUpNet gets its 200, so the flag cannot be lost.
    await this.events.record(this.dataSource.manager, {
      type: 'CALLBACK_CONFLICT',
      paymentId,
    });
    this.events.flush();
  }

  private signedByTopUpNet(
    raw: Buffer | undefined,
    signature: string | undefined,
  ): boolean {
    const secret = process.env.TOPUPNET_SECRET;
    if (!secret || !raw || !signature) {
      return false;
    }
    const expected = Buffer.from(
      createHmac('sha256', secret).update(raw).digest('hex'),
    );
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

@ApiTags('callbacks')
@Controller('callbacks')
export class TopUpNetCallbacksController {
  constructor(private readonly callbacks: TopUpNetCallbacks) {}

  /** Called by TopUpNet, not by users: public, but it must be signed. */
  @Public()
  @Post('topupnet')
  @HttpCode(200)
  handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-topupnet-signature') signature: string | undefined,
  ) {
    return this.callbacks.handle(req.rawBody, signature);
  }
}
