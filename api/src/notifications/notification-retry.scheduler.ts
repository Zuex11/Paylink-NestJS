import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { NotificationEntity } from './entities/notification.entity';
import {
  FIRST_TRY_MS,
  firstFailure,
  NotificationsService,
} from './notifications.service';

/**
 * NOT-04: retries a failed channel at the notification's own times after
 * its first failure (30 s, 5 min, 15 min when it was created). A success
 * marks it DELIVERED; after the last failed retry it is UNDELIVERED, with
 * no 4th try. It also makes the first try of a notification that a crash
 * left unsent. Polls every NOTIFY_POLL_MS (default 10 s; 0 = off, as in the
 * tests, which call runDue with their own clock).
 */
@Injectable()
export class NotificationRetryScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger('NotificationRetry');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    const every = Number(process.env.NOTIFY_POLL_MS ?? 10_000);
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

  async runDue(now: Date): Promise<number> {
    const due = await this.claimDue(now);
    for (const n of due) {
      const user = await this.dataSource.manager.findOneByOrFail(
        UserAccountEntity,
        { id: n.userAccountId },
      );
      const to =
        n.channel === 'SMS'
          ? user.phoneNumber
          : n.channel === 'EMAIL'
            ? (user.email ?? '')
            : user.id;
      const delivered = await this.notifications.deliver(
        n.channel,
        to,
        n.message ?? '',
      );
      const delays = n.retryDelaysSeconds ?? [];
      if (!delivered && !n.firstFailedAt) {
        await this.dataSource.manager.update(
          NotificationEntity,
          n.id,
          firstFailure(now, delays),
        );
        continue;
      }
      const attempts = n.firstFailedAt ? n.attempts + 1 : n.attempts;
      await this.dataSource.manager.update(NotificationEntity, n.id, {
        attempts,
        status: delivered
          ? 'DELIVERED'
          : attempts >= delays.length
            ? 'UNDELIVERED'
            : 'PENDING',
        nextRetryAt:
          delivered || attempts >= delays.length || !n.firstFailedAt
            ? null
            : new Date(n.firstFailedAt.getTime() + delays[attempts] * 1000),
      });
    }
    return due.length;
  }

  /**
   * Takes the due tries and moves their time on, so none runs twice. If
   * this process dies before the result is saved, they come due again.
   */
  private claimDue(now: Date): Promise<NotificationEntity[]> {
    return this.dataSource.transaction(async (em) => {
      const rows: { id: string }[] = await em.query(
        `SELECT id FROM notifications WHERE status = 'PENDING' AND next_retry_at <= $1
          ORDER BY next_retry_at FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (rows.length === 0) {
        return [];
      }
      const ids = rows.map((r) => r.id);
      const due = await em.findByIds(NotificationEntity, ids);
      await em.query(
        `UPDATE notifications SET next_retry_at = $2 WHERE id = ANY($1::uuid[])`,
        [ids, new Date(now.getTime() + FIRST_TRY_MS)],
      );
      return due;
    });
  }
}
