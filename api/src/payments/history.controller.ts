import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { WalletService } from '../wallet/wallet.service';

/** A5: 15 items per page. */
const PAGE_SIZE = 15;

export interface HistoryItem {
  type: 'PAYMENT' | 'TOP_UP' | 'CASH_GIVEN' | 'CORRECTION';
  /** Only for payments. */
  biller: string | null;
  reference: string;
  /** Signed: "-352.50" left the wallet, "500.00" came in. */
  amount: string;
  status: string;
  at: Date;
}

/**
 * One line per action, not per ledger entry (US-04, A5): a payment, with
 * the total; or everything else the wallet's ledger has under one
 * reference. CASH_GIVEN is an agent's side of a cash top-up. A top-up that
 * first paid an amount owed, and a correction that left one, count in full.
 */
const ACTIONS = `
  SELECT 'PAYMENT' AS type, b.name AS biller, p.reference,
         (-p.total)::text AS amount, p.state AS status, p.created_at AS at
    FROM payments p
    JOIN biller_services s ON s.id = p.biller_service_id
    JOIN billers b ON b.id = s.biller_id
   WHERE p.wallet_id = $1
  UNION ALL
  SELECT CASE WHEN bool_or(l.type = 'REVERSAL') THEN 'CORRECTION'
              WHEN sum(l.amount) < 0 AND bool_and(l.bucket = 'AVAILABLE') THEN 'CASH_GIVEN'
              ELSE 'TOP_UP' END,
         NULL, l.transaction_ref,
         sum(CASE WHEN l.bucket = 'OWED' THEN -l.amount ELSE l.amount END)::text,
         'Completed', min(l.created_at)
    FROM ledger_entries l
   WHERE l.wallet_id = $1
     AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.reference = l.transaction_ref)
   GROUP BY l.transaction_ref`;

@ApiTags('wallet')
@ApiBearerAuth()
@Controller()
export class HistoryController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
  ) {}

  /** US-04: newest first. Payments own it, because most lines are payments. */
  @Get('wallet/history')
  @ApiQuery({ name: 'page', required: false, example: '1' })
  async history(@User() user: CurrentUser, @Query('page') asked = '1') {
    if (!/^[1-9]\d{0,6}$/.test(asked)) {
      throw new Error('INVALID_INPUT: page must be 1 or more');
    }
    const page = Number(asked);
    const walletId = await this.wallets.ownWallet(user);
    const [{ n }]: { n: number }[] = await this.dataSource.query(
      `SELECT count(*)::int AS n FROM (${ACTIONS}) AS actions`,
      [walletId],
    );
    const items: HistoryItem[] = await this.dataSource.query(
      `${ACTIONS} ORDER BY at DESC, reference LIMIT ${PAGE_SIZE} OFFSET $2`,
      [walletId, (page - 1) * PAGE_SIZE],
    );
    return { page, pages: Math.ceil(n / PAGE_SIZE), totalItems: n, items };
  }
}
