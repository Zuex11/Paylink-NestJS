import { Body, Controller, Headers, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { DataSource } from 'typeorm';
import { PHONE } from '../accounts/dto/accounts.dto';
import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { Roles, User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { Money } from '../shared/money/money';
import { AMOUNT } from './dto/top-up.dto';
import { LedgerEntryEntity } from './entities/ledger-entry.entity';
import { WalletEntity } from './entities/wallet.entity';
import { WalletService } from './wallet.service';

class CorrectionDto {
  @ApiProperty({ example: '01012345678' })
  @Matches(PHONE)
  customerPhone!: string;

  @ApiProperty({ example: '500.00', description: 'The amount to take back' })
  @Matches(AMOUNT)
  amount!: string;

  @ApiProperty({ example: 'Top-up credited twice' })
  @IsString()
  reason!: string;
}

/**
 * US-12, WAL-02, WAL-07: a mistake in a wallet is corrected with a new,
 * reversing ledger entry and an audit record, by support only. What the
 * balance cannot cover is recorded as owed.
 */
@ApiTags('support: accounts')
@ApiBearerAuth()
@Roles('SUPPORT')
@Controller('support/corrections')
export class CorrectionsController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
  ) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async correct(
    @User() user: CurrentUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CorrectionDto,
  ) {
    if (!key?.trim()) {
      throw new Error('INVALID_INPUT: an Idempotency-Key header is required');
    }
    const ref = `CORRECTION-${key.trim()}`;
    return this.dataSource.transaction(async (em) => {
      const customer = await em.findOneBy(UserAccountEntity, {
        phoneNumber: dto.customerPhone,
        role: 'CUSTOMER',
      });
      if (!customer) {
        throw new Error('CUSTOMER_NOT_FOUND');
      }
      // The lock makes a second copy of this request wait, and then see
      // that the correction is already there.
      const wallet = await em.findOneOrFail(WalletEntity, {
        where: { userAccountId: customer.id, kind: 'CUSTOMER' },
        lock: { mode: 'pessimistic_write' },
      });
      const done = await em.existsBy(LedgerEntryEntity, {
        walletId: wallet.id,
        transactionRef: ref,
      });
      if (!done) {
        await this.wallets.correct(
          {
            walletId: wallet.id,
            amount: Money.of(dto.amount),
            ref,
            reason: dto.reason,
            actor: user,
          },
          em,
        );
      }
      const { available, owed } = await this.wallets.balance(wallet.id, em);
      return { available, owed };
    });
  }
}
