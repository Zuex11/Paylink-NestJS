import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { BillersModule } from '../billers/billers.module';
import { CatalogModule } from '../catalog/catalog.module';
import { FeesModule } from '../fees/fees.module';
import { WalletModule } from '../wallet/wallet.module';
import { CheckoutService } from './checkout.service';
import { HistoryController } from './history.controller';
import { PaymentProcessor } from './payment-processor';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RequeryScheduler } from './requery.scheduler';
import {
  TopUpNetCallbacks,
  TopUpNetCallbacksController,
} from './topupnet-callbacks';

/** Payment Processing: creating, sending and finishing payments. */
@Module({
  imports: [
    AccountsModule,
    WalletModule,
    FeesModule,
    CatalogModule,
    BillersModule,
  ],
  controllers: [
    PaymentsController,
    HistoryController,
    TopUpNetCallbacksController,
  ],
  providers: [
    PaymentsService,
    PaymentProcessor,
    CheckoutService,
    RequeryScheduler,
    TopUpNetCallbacks,
  ],
  exports: [PaymentsService, PaymentProcessor],
})
export class PaymentsModule {}
