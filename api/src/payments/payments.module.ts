import { Module } from '@nestjs/common';
import { FeesModule } from '../fees/fees.module';
import { WalletModule } from '../wallet/wallet.module';
import { PaymentsService } from './payments.service';

/** Payment Processing: creating payments and their life cycle. */
@Module({
  imports: [WalletModule, FeesModule],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
