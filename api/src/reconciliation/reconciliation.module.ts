import { Module } from '@nestjs/common';
import { BillersModule } from '../billers/billers.module';
import { PaymentsModule } from '../payments/payments.module';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationEvents } from './reconciliation.events';
import { ReconciliationService } from './reconciliation.service';

/** Reconciliation: daily settlement files and the differences report. */
@Module({
  imports: [PaymentsModule, BillersModule],
  controllers: [ReconciliationController],
  providers: [ReconciliationService, ReconciliationEvents],
})
export class ReconciliationModule {}
