import { Module } from '@nestjs/common';
import { BillersModule } from '../billers/billers.module';
import { CatalogModule } from '../catalog/catalog.module';
import { FeesModule } from '../fees/fees.module';
import { WalletModule } from '../wallet/wallet.module';
import { CheckoutService } from './checkout.service';
import { PaymentProcessor } from './payment-processor';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

/** Payment Processing: creating, sending and finishing payments. */
@Module({
  imports: [WalletModule, FeesModule, CatalogModule, BillersModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, PaymentProcessor, CheckoutService],
  exports: [PaymentsService, PaymentProcessor],
})
export class PaymentsModule {}
