import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { FeesModule } from '../fees/fees.module';
import { WalletModule } from '../wallet/wallet.module';
import { PaymentsService } from './payments.service';

/** Payment Processing: creating payments and their life cycle. */
@Module({
  imports: [WalletModule, FeesModule, CatalogModule],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
