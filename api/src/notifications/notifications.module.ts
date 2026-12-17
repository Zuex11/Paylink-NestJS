import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { WalletModule } from '../wallet/wallet.module';
import { NotificationRetryScheduler } from './notification-retry.scheduler';
import { NotificationsService } from './notifications.service';
import { MockEmailProvider, MockPushProvider } from './providers';

/** Notifications: SMS, push and email, with retries (US-43, US-44). */
@Module({
  imports: [AccountsModule, WalletModule],
  providers: [
    NotificationsService,
    NotificationRetryScheduler,
    MockPushProvider,
    MockEmailProvider,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
