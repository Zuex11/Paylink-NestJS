import { Module } from '@nestjs/common';
import { CorrectionsController } from './corrections.controller';
import { TopUpsService } from './top-ups.service';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';

/**
 * Accounts and Wallet: balances and ledger. Other modules (Payments,
 * top-ups) use WalletService; nothing else writes ledger entries.
 */
@Module({
  controllers: [WalletController, CorrectionsController],
  providers: [WalletService, TopUpsService],
  exports: [WalletService],
})
export class WalletModule {}
