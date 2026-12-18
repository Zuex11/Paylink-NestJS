import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { MockSmsProvider } from '../accounts/sms.provider';
import { PaymentEntity } from '../payments/entities/payment.entity';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import {
  DomainEvent,
  DomainEventListener,
  DomainEvents,
} from '../shared/events/domain-events';
import { TopUpEntity } from '../wallet/entities/top-up.entity';
import { WalletEntity } from '../wallet/entities/wallet.entity';
import { Money } from '../shared/money/money';
import { WalletService } from '../wallet/wallet.service';
import { BillerServiceEntity } from '../catalog/entities/biller-service.entity';
import { messageFor, MessageInput } from './domain/messages';
import { NotificationEntity } from './entities/notification.entity';
import { MockEmailProvider, MockPushProvider } from './providers';

type Channel = 'SMS' | 'PUSH' | 'EMAIL';

/** A first try not done by then is the retry scheduler's (a crash). */
export const FIRST_TRY_MS = 60_000;

/** NOT-04: the retries are counted from the first failed attempt. */
export function firstFailure(at: Date, delaysSeconds: number[]) {
  return {
    firstFailedAt: at,
    nextRetryAt: new Date(at.getTime() + delaysSeconds[0] * 1000),
  };
}

/**
 * Notifications (NOT-01 to NOT-05), an observer of DomainEvents. Each
 * event creates one notification per channel for the CUSTOMER (never the
 * agent): SMS, push, and email only if they gave one (C5). Sending runs in
 * the background, after the payment or wallet change is committed, so a
 * slow or failing provider never holds up or changes it (NOT-03). A failed
 * channel is retried on its own by NotificationRetryScheduler (NOT-04).
 */
@Injectable()
export class NotificationsService implements DomainEventListener, OnModuleInit {
  private readonly logger = new Logger('Notifications');
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly events: DomainEvents,
    private readonly wallets: WalletService,
    private readonly sms: MockSmsProvider,
    private readonly push: MockPushProvider,
    private readonly email: MockEmailProvider,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('notifications', this);
  }

  /**
   * Observer callback, from the "notifications" queue. The returned promise
   * tells the transport when the event is handled: RabbitMQ acknowledges
   * it then, and redelivers it if this fails.
   */
  on(event: DomainEvent): Promise<void> {
    const work = this.handle(event);
    const tracked = work.catch(() => undefined);
    this.pending.add(tracked);
    void tracked.finally(() => this.pending.delete(tracked));
    return work;
  }

  /** Resolves when every notification started so far has been tried once (for tests). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }

  /** Sends one channel; true when the provider accepted it. */
  async deliver(channel: Channel, to: string, text: string): Promise<boolean> {
    const provider = { SMS: this.sms, PUSH: this.push, EMAIL: this.email }[
      channel
    ];
    try {
      await provider.send(to, text);
      return true;
    } catch {
      return false;
    }
  }

  private async handle(event: DomainEvent): Promise<void> {
    const found = await this.describe(event);
    if (!found) {
      return;
    }
    const { user, input, reference } = found;
    const settings = await this.dataSource.manager.findOneByOrFail(
      BusinessSettingsEntity,
      { id: 1 },
    );
    const text = messageFor(input);
    const channels: [Channel, string][] = [
      ['SMS', user.phoneNumber],
      ['PUSH', user.id],
      ...(user.email ? [['EMAIL', user.email] as [Channel, string]] : []),
    ];
    // NOT-05: all channels are saved in one statement, and the unique
    // index ignores what an earlier delivery of this event already saved.
    // The first try is due in FIRST_TRY_MS: if this process dies before it
    // sends, the retry scheduler does.
    const now = new Date();
    const inserted = await this.dataSource.manager
      .createQueryBuilder()
      .insert()
      .into(NotificationEntity)
      .values(
        channels.map(([channel]) => ({
          userAccountId: user.id,
          event: input.event,
          channel,
          status: 'PENDING' as const,
          attempts: 0,
          nextRetryAt: new Date(now.getTime() + FIRST_TRY_MS),
          message: text,
          reference,
          retryDelaysSeconds: settings.notificationRetryDelaysSeconds,
          firstFailedAt: null,
        })),
      )
      .orIgnore()
      .returning(['id', 'channel'])
      .execute();
    const rows = inserted.raw as { id: string; channel: Channel }[];
    if (rows.length === 0) {
      this.logger.log(`already notified: ${input.event} ${reference}`);
    }
    await Promise.all(
      rows.map(async ({ id, channel }) => {
        const to = channels.find(([c]) => c === channel)![1];
        const delivered = await this.deliver(channel, to, text);
        await this.dataSource.manager.update(
          NotificationEntity,
          id,
          delivered
            ? { status: 'DELIVERED', nextRetryAt: null }
            : firstFailure(new Date(), settings.notificationRetryDelaysSeconds),
        );
      }),
    );
  }

  /** Who is told what, for each event (NOT-01, NOT-02). */
  private async describe(event: DomainEvent): Promise<{
    user: UserAccountEntity;
    input: MessageInput;
    reference: string;
  } | null> {
    const em = this.dataSource.manager;
    if (event.type === 'PAYMENT_COMPLETED' || event.type === 'PAYMENT_FAILED') {
      const payment = await em.findOneByOrFail(PaymentEntity, {
        id: event.paymentId,
      });
      const [service] = await em.find(BillerServiceEntity, {
        where: { id: payment.billerServiceId },
        relations: { biller: true },
      });
      const user = await em.findOneByOrFail(UserAccountEntity, {
        id: payment.customerId,
      });
      const billerName = service.biller!.name;
      if (event.type === 'PAYMENT_FAILED') {
        return {
          user,
          reference: payment.reference,
          input: {
            event: 'PAYMENT_FAILED',
            billerName,
            reason: payment.reason ?? '',
            returned: payment.total,
            reference: payment.reference,
          },
        };
      }
      return {
        user,
        reference: payment.reference,
        input: {
          event: 'PAYMENT_COMPLETED',
          billerName,
          amount: payment.amount,
          fee: payment.fee,
          reference: payment.reference,
          balance: await this.balanceAfter(event, user.id),
        },
      };
    }
    if (event.type === 'TOP_UP') {
      const topUp = await em.findOneByOrFail(TopUpEntity, {
        id: event.topUpId,
      });
      const wallet = await em.findOneByOrFail(WalletEntity, {
        id: topUp.walletId,
      });
      const user = await em.findOneByOrFail(UserAccountEntity, {
        id: wallet.userAccountId!,
      });
      return {
        user,
        reference: topUp.id,
        input: {
          event: 'TOP_UP',
          amount: topUp.amount,
          balance: await this.balanceAfter(event, user.id),
        },
      };
    }
    if (event.type !== 'VERIFICATION_APPROVED') {
      return null; // not a notifying event (e.g. CALLBACK_CONFLICT)
    }
    const user = await em.findOneByOrFail(UserAccountEntity, {
      id: event.userId,
    });
    const settings = await em.findOneByOrFail(BusinessSettingsEntity, {
      id: 1,
    });
    return {
      user,
      reference: event.requestId,
      input: {
        event: 'VERIFICATION_APPROVED',
        dailyLimit: settings.dailyLimitVerified,
      },
    };
  }

  /**
   * The balance right after the event, saved with it, so a message that is
   * sent late is still right. An event saved by an older version has none:
   * then it is the balance now.
   */
  private async balanceAfter(
    event: { balance?: string },
    customerId: string,
  ): Promise<Money> {
    return event.balance !== undefined
      ? Money.of(event.balance)
      : this.wallets.customerAvailable(customerId);
  }
}
