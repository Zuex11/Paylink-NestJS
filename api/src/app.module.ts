import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildDataSourceOptions } from './database/data-source';
import { FeesModule } from './fees/fees.module';
import { HealthModule } from './health/health.module';
import { PaymentsModule } from './payments/payments.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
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
    HealthModule,
    WalletModule,
    FeesModule,
    PaymentsModule,
  ],
})
export class AppModule {}
