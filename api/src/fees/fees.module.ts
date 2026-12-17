import { Module } from '@nestjs/common';
import { FeesService } from './fees.service';

/** Fees & Commissions: fee quotes and agent commissions. */
@Module({
  providers: [FeesService],
  exports: [FeesService],
})
export class FeesModule {}
