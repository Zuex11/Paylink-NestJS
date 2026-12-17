import { Module } from '@nestjs/common';
import { BillerGatewayFactory } from './biller-gateway.factory';

/** Biller Integration: one gateway per biller behind one interface. */
@Module({
  providers: [BillerGatewayFactory],
  exports: [BillerGatewayFactory],
})
export class BillersModule {}
