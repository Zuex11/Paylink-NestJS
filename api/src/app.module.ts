import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountsModule } from './accounts/accounts.module';
import { CatalogModule } from './catalog/catalog.module';
import { buildDataSourceOptions } from './database/data-source';
import { FeesModule } from './fees/fees.module';
import { HealthModule } from './health/health.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { EventsModule } from './shared/events/domain-events';
import { PaymentsModule } from './payments/payments.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
    // General request rate limit (HTTP 429). Values come from the
    // environment: RATE_LIMIT requests per RATE_LIMIT_WINDOW_MS per client.
    ThrottlerModule.forRootAsync({
      useFactory: () => [
        {
          ttl: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60000),
          limit: Number(process.env.RATE_LIMIT ?? 100),
        },
      ],
    }),
    // Connects to Postgres and applies any new migrations at start-up.
    // useFactory reads DATABASE_URL when the app starts, not when this file
    // is imported, so tests can point it at their own database.
    TypeOrmModule.forRootAsync({
      useFactory: () => {
        const url = process.env.DATABASE_URL;
        if (!url) {
          throw new Error('DATABASE_URL is not set');
        }
        return buildDataSourceOptions(url);
      },
    }),
    EventsModule,
    AccountsModule,
    HealthModule,
    WalletModule,
    FeesModule,
    CatalogModule,
    PaymentsModule,
    NotificationsModule,
    ReconciliationModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
