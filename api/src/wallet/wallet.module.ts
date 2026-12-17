import { Module } from '@nestjs/common';
import { WalletService } from './wallet.service';

/**
 * Accounts and Wallet: balances and ledger. Other modules (Payments,
 * top-ups) use WalletService; nothing else writes ledger entries.
 */
@Module({
  providers: [WalletService],
  exports: [WalletService],
})
export class WalletModule {}
