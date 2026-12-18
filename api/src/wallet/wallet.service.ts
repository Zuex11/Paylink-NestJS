import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditRecordEntity } from '../audit/entities/audit-record.entity';
import { Money } from '../shared/money/money';
import { LedgerEntry, Wallet, WalletKind } from './domain/wallet';
import { LedgerEntryEntity } from './entities/ledger-entry.entity';
import { WalletEntity } from './entities/wallet.entity';

export interface Balances {
  available: Money;
  held: Money;
  owed: Money;
}

interface Movement {
  walletId: string;
  ref: string;
  /** Who caused it (WAL-02): a user id, or "system" for jobs. */
  actor: string;
}

export interface TopUpCommand extends Movement {
  amount: Money;
  reason: string;
}

export interface HoldCommand extends Movement {
  total: Money;
}

export interface CreditCommand extends Movement {
  amount: Money;
  type: 'FEE' | 'COMMISSION' | 'CHARGE';
  reason: string;
}

export interface CashTopUpCommand {
  floatWalletId: string;
  customerWalletId: string;
  amount: Money;
  ref: string;
  actor: string;
}

export interface CorrectionCommand {
  walletId: string;
  amount: Money;
  ref: string;
  reason: string;
  actor: { id: string; role: 'CUSTOMER' | 'AGENT' | 'SUPPORT' | 'ADMIN' };
}

/** PostgreSQL's code when a row points to one that does not exist. */
const NO_SUCH_ROW = '23503';

/**
 * Saves wallet operations to Postgres, safe when requests arrive at the
 * same moment (WAL-03, WAL-05, hard case 4).
 *
 * Every operation that depends on a balance is one transaction that:
 *   1. locks the wallet row (SELECT ... FOR UPDATE), so a second request
 *      for the same wallet waits here until the first one commits;
 *   2. reads the balances (SUM of the ledger) after getting the lock;
 *   3. lets the Wallet domain class decide the entries or refuse;
 *   4. saves the entries. If anything fails, everything rolls back (WAL-02).
 *
 * Each method takes an optional EntityManager: when Payments passes its
 * own transaction, the wallet work joins it, so the limit check and the
 * hold share one lock and one commit (LIM-08).
 */
@Injectable()
export class WalletService {
  constructor(private readonly dataSource: DataSource) {}

  async openWallet(
    kind: WalletKind,
    owner: { userAccountId?: string; billerId?: string } = {},
    manager?: EntityManager,
  ): Promise<string> {
    const em = manager ?? this.dataSource.manager;
    const saved = await em.save(WalletEntity, {
      kind,
      userAccountId: owner.userAccountId ?? null,
      billerId: owner.billerId ?? null,
    });
    return saved.id;
  }

  /** PayLink's own fee income wallet (created by a migration). */
  async feeIncomeWallet(manager?: EntityManager): Promise<string> {
    const em = manager ?? this.dataSource.manager;
    return (await em.findOneByOrFail(WalletEntity, { kind: 'FEE_INCOME' })).id;
  }

  /** What PayLink owes one biller; opened the first time it is needed. */
  async billerWallet(
    billerId: string,
    manager?: EntityManager,
  ): Promise<string> {
    const em = manager ?? this.dataSource.manager;
    const existing = await em.findOneBy(WalletEntity, { billerId });
    if (existing) {
      return existing.id;
    }
    await em.query(
      `INSERT INTO wallets (kind, biller_id) VALUES ('BILLER_PAYABLE', $1) ON CONFLICT (biller_id) DO NOTHING`,
      [billerId],
    );
    return (await em.findOneByOrFail(WalletEntity, { billerId })).id;
  }

  /** WAL-01: the balances are always computed from the ledger. */
  async balance(walletId: string, manager?: EntityManager): Promise<Balances> {
    return this.sums(manager ?? this.dataSource.manager, walletId);
  }

  /** The signed-in user's wallet: an agent's is the float. */
  async ownWallet(user: { id: string; role: string }): Promise<string> {
    const wallet = await this.dataSource.manager.findOneBy(WalletEntity, {
      userAccountId: user.id,
      kind: user.role === 'AGENT' ? 'AGENT_FLOAT' : 'CUSTOMER',
    });
    if (!wallet) {
      throw new Error('WALLET_NOT_FOUND');
    }
    return wallet.id;
  }

  /** What a customer can spend, e.g. for the message after a payment. */
  async customerAvailable(
    customerId: string,
    manager?: EntityManager,
  ): Promise<Money> {
    const em = manager ?? this.dataSource.manager;
    const wallet = await em.findOneByOrFail(WalletEntity, {
      userAccountId: customerId,
      kind: 'CUSTOMER',
    });
    return (await this.sums(em, wallet.id)).available;
  }

  async entries(walletId: string): Promise<LedgerEntryEntity[]> {
    return this.dataSource.manager.find(LedgerEntryEntity, {
      where: { walletId },
      order: { createdAt: 'ASC' },
    });
  }

  topUp(cmd: TopUpCommand, manager?: EntityManager): Promise<void> {
    return this.change(cmd, manager, (w) =>
      w.topUp(cmd.amount, cmd.ref, cmd.reason),
    );
  }

  /** PAY-02: refuses with INSUFFICIENT_FUNDS, and then saves nothing. */
  hold(cmd: HoldCommand, manager?: EntityManager): Promise<void> {
    return this.change(cmd, manager, (w) => w.hold(cmd.total, cmd.ref));
  }

  /** PAY-03: the biller confirmed. */
  charge(cmd: HoldCommand, manager?: EntityManager): Promise<void> {
    return this.change(cmd, manager, (w) => w.charge(cmd.total, cmd.ref));
  }

  /** PAY-04: the biller refused; the hold goes back to available. */
  release(cmd: HoldCommand, manager?: EntityManager): Promise<void> {
    return this.change(cmd, manager, (w) => w.release(cmd.total, cmd.ref));
  }

  /**
   * PAY-03: fee income, agent commission, money owed to a biller.
   *
   * The one operation without the wallet lock. A credit only adds money,
   * so it needs no balance and can break no rule (WAL-03 is about holds),
   * and entries are only ever inserted, so none can be lost (WAL-05). With
   * the lock, every payment in PayLink would queue on the one fee income
   * wallet while its whole ledger is summed.
   */
  credit(cmd: CreditCommand, manager?: EntityManager): Promise<void> {
    return this.inTransaction(manager, async (em) => {
      // The entries of a credit are the same for every kind of wallet.
      const entries = Wallet.open('CUSTOMER').credit(
        cmd.amount,
        cmd.type,
        cmd.ref,
        cmd.reason,
      );
      await this.save(em, cmd.walletId, entries, cmd.actor).catch((error) => {
        const { driverError } = error as { driverError?: { code?: string } };
        throw driverError?.code === NO_SUCH_ROW
          ? new Error('WALLET_NOT_FOUND')
          : error;
      });
    });
  }

  /**
   * WAL-04: debits the agent float and credits the customer in one
   * transaction, with one shared reference. Both wallets are locked in
   * the same order (by id) every time, so two cash top-ups can never wait
   * for each other in a circle (a deadlock).
   */
  cashTopUp(cmd: CashTopUpCommand, manager?: EntityManager): Promise<void> {
    return this.inTransaction(manager, async (em) => {
      const locked = await this.lock(em, [
        cmd.floatWalletId,
        cmd.customerWalletId,
      ]);
      const float = await this.load(em, locked, cmd.floatWalletId);
      const customer = await this.load(em, locked, cmd.customerWalletId);
      // WAL-04, US-07: the cash goes to a customer. This also refuses the
      // float itself, which is an AGENT_FLOAT.
      if (customer.kind !== 'CUSTOMER') {
        throw new Error('NOT_A_CUSTOMER_WALLET');
      }
      const debit = float.debitForCashTopUp(cmd.amount, cmd.ref);
      const credit = customer.topUp(cmd.amount, cmd.ref, 'agent cash top-up');
      await this.save(em, cmd.floatWalletId, debit, cmd.actor);
      await this.save(em, cmd.customerWalletId, credit, cmd.actor);
    });
  }

  /**
   * WAL-02, WAL-07: only support may correct a wallet, with a reason; the
   * entries and the audit record (who, when, why) are saved together.
   */
  correct(cmd: CorrectionCommand, manager?: EntityManager): Promise<void> {
    if (cmd.actor.role !== 'SUPPORT') {
      return Promise.reject(new Error('FORBIDDEN'));
    }
    return this.inTransaction(manager, async (em) => {
      const locked = await this.lock(em, [cmd.walletId]);
      const before = await this.load(em, locked, cmd.walletId);
      const entries = before.correct(cmd.amount, cmd.ref, cmd.reason);
      await this.save(em, cmd.walletId, entries, cmd.actor.id);
      const after = before.apply(entries);
      await em.insert(AuditRecordEntity, {
        actor: cmd.actor.id,
        action: 'WALLET_CORRECTION',
        entityType: 'wallet',
        entityId: cmd.walletId,
        oldValue: `available ${before.available().toString()}, owed ${before.owed().toString()}`,
        newValue: `available ${after.available().toString()}, owed ${after.owed().toString()}`,
        reason: cmd.reason,
      });
    });
  }

  /** Lock one wallet, decide with the domain class, save the entries. */
  private change(
    cmd: Movement,
    manager: EntityManager | undefined,
    decide: (wallet: Wallet) => LedgerEntry[],
  ): Promise<void> {
    return this.inTransaction(manager, async (em) => {
      const locked = await this.lock(em, [cmd.walletId]);
      const wallet = await this.load(em, locked, cmd.walletId);
      await this.save(em, cmd.walletId, decide(wallet), cmd.actor);
    });
  }

  /**
   * Runs the work in the caller's transaction, or in a new one. A manager
   * that is not inside an active transaction is refused: through it, the
   * FOR UPDATE lock would end with its own statement, and two holds could
   * both pass (WAL-03).
   */
  private async inTransaction<T>(
    manager: EntityManager | undefined,
    work: (em: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (!manager) {
      return this.dataSource.transaction(work);
    }
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('TRANSACTION_REQUIRED');
    }
    return work(manager);
  }

  /** SELECT ... FOR UPDATE, always in id order (no deadlocks). */
  private async lock(
    em: EntityManager,
    walletIds: string[],
  ): Promise<Map<string, WalletKind>> {
    const ids = [...new Set(walletIds)].sort();
    const rows: { id: string; kind: WalletKind }[] = await em.query(
      `SELECT id, kind FROM wallets WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    if (rows.length !== ids.length) {
      throw new Error('WALLET_NOT_FOUND');
    }
    return new Map(rows.map((r) => [r.id, r.kind]));
  }

  /** A wallet this transaction has locked. */
  private async load(
    em: EntityManager,
    locked: Map<string, WalletKind>,
    walletId: string,
  ): Promise<Wallet> {
    const kind = locked.get(walletId)!;
    return Wallet.withBalances(kind, await this.sums(em, walletId));
  }

  private async sums(em: EntityManager, walletId: string): Promise<Balances> {
    const rows: { bucket: string; total: string }[] = await em.query(
      `SELECT bucket, SUM(amount)::text AS total
         FROM ledger_entries WHERE wallet_id = $1 GROUP BY bucket`,
      [walletId],
    );
    const total = (bucket: string) =>
      Money.of(rows.find((r) => r.bucket === bucket)?.total ?? '0');
    return {
      available: total('AVAILABLE'),
      held: total('HELD'),
      owed: total('OWED'),
    };
  }

  private async save(
    em: EntityManager,
    walletId: string,
    entries: LedgerEntry[],
    actor: string,
  ): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    await em.insert(
      LedgerEntryEntity,
      entries.map((e) => ({
        walletId,
        transactionRef: e.transactionRef,
        bucket: e.bucket,
        amount: e.amount,
        type: e.type,
        reason: e.reason,
        actor,
      })),
    );
  }
}
