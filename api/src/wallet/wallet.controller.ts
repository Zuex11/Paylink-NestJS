import { Body, Controller, Get, Headers, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Roles, User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { Money } from '../shared/money/money';
import { CardTopUpDto, CashTopUpDto } from './dto/top-up.dto';
import { TopUpEntity } from './entities/top-up.entity';
import { WalletEntity } from './entities/wallet.entity';
import { TopUpsService } from './top-ups.service';
import { WalletService } from './wallet.service';

@ApiTags('wallet')
@ApiBearerAuth()
@Controller()
export class WalletController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
    private readonly topUps: TopUpsService,
  ) {}

  /** US-03: the signed-in user's wallet (or agent float), from the ledger. */
  @Get('wallet')
  async balance(@User() user: CurrentUser) {
    const b = await this.wallets.balance(await this.ownWallet(user));
    return { available: b.available, held: b.held };
  }

  /** US-04: the ledger entries of the signed-in user's wallet. */
  @Get('wallet/history')
  async history(@User() user: CurrentUser) {
    const entries = await this.wallets.entries(await this.ownWallet(user));
    return entries.map((e) => ({
      type: e.type,
      bucket: e.bucket,
      amount: e.amount,
      reference: e.transactionRef,
      reason: e.reason,
      at: e.createdAt,
    }));
  }

  @Roles('CUSTOMER')
  @Post('top-ups/card')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async card(
    @User() user: CurrentUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CardTopUpDto,
  ) {
    const topUp = await this.topUps.card({
      customerId: user.id,
      amount: Money.of(dto.amount),
      cardNumber: dto.cardNumber,
      key,
    });
    if (topUp.status === 'DECLINED') {
      throw new Error(
        'CARD_DECLINED: Your card was declined. Your wallet was not credited.',
      );
    }
    return view(topUp);
  }

  @Roles('AGENT')
  @Post('top-ups/cash')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async cash(
    @User() user: CurrentUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CashTopUpDto,
  ) {
    return view(
      await this.topUps.cash({
        agentId: user.id,
        customerPhone: dto.customerPhone,
        amount: Money.of(dto.amount),
        key,
      }),
    );
  }

  private async ownWallet(user: CurrentUser): Promise<string> {
    const wallet = await this.dataSource.manager.findOneBy(WalletEntity, {
      userAccountId: user.id,
      kind: user.role === 'AGENT' ? 'AGENT_FLOAT' : 'CUSTOMER',
    });
    if (!wallet) {
      throw new Error('WALLET_NOT_FOUND');
    }
    return wallet.id;
  }
}

function view(t: TopUpEntity) {
  return {
    id: t.id,
    method: t.method,
    amount: t.amount,
    status: t.status,
    createdAt: t.createdAt,
  };
}
