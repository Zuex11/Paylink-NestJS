import { Injectable, Optional } from '@nestjs/common';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { topUpChecks } from '../fraud/fraud-checks';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { DomainEvents } from '../shared/events/domain-events';
import { displayAmount } from '../shared/money/display';
import { Money } from '../shared/money/money';
import { TopUpEntity } from './entities/top-up.entity';
import { WalletEntity } from './entities/wallet.entity';
import { WalletService } from './wallet.service';

/** IDEM-07: a key is remembered for 24 hours. */
const KEY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The simulated card service declines cards ending in this (US-06, D2). */
const DECLINED_SUFFIX = '0000';

/**
 * Card top-ups (US-05, US-06) and agent cash top-ups (US-07, US-08), with
 * the top-up limits from configuration (US-09, A2) and the same
 * idempotency as payments: the sender is locked, and the same key within
 * 24 hours returns the original or is refused (IDEM-05, IDEM-07).
 */
@Injectable()
export class TopUpsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly wallets: WalletService,
    @Optional() private readonly events: DomainEvents = new DomainEvents(),
  ) {}

  card(input: {
    customerId: string;
    amount: Money;
    cardNumber: string;
    key: string | undefined;
    at?: Date;
  }) {
    return this.run(
      input.key,
      input.customerId,
      input.at,
      async (em, key, at) => {
        const customer = await this.usable(em, input.customerId);
        await this.blocks(em, customer, at);
        const wallet = await em.findOneByOrFail(WalletEntity, {
          userAccountId: customer.id,
          kind: 'CUSTOMER',
        });
        const content = {
          method: 'CARD' as const,
          walletId: wallet.id,
          amount: input.amount,
          cardLast4: input.cardNumber.slice(-4),
        };
        const previous = await this.previous(em, customer.id, key, at, content);
        if (previous) {
          return { topUp: previous, fresh: false };
        }
        await this.checkLimits(em, input.amount);
        const declined = input.cardNumber.endsWith(DECLINED_SUFFIX);
        const topUp = await em.save(TopUpEntity, {
          idempotencyKey: key,
          senderId: customer.id,
          agentId: null,
          ...content,
          status: declined ? 'DECLINED' : 'COMPLETED',
          createdAt: at,
        });
        if (!declined) {
          await this.wallets.topUp(
            {
              walletId: wallet.id,
              amount: input.amount,
              ref: topUp.id,
              reason: 'card top-up',
              actor: customer.id,
            },
            em,
          );
        }
        return { topUp, fresh: topUp.status === 'COMPLETED' };
      },
    );
  }

  cash(input: {
    agentId: string;
    customerPhone: string;
    amount: Money;
    key: string | undefined;
    at?: Date;
  }) {
    return this.run(input.key, input.agentId, input.at, async (em, key, at) => {
      const agent = await this.usable(em, input.agentId);
      const customer = await em.findOneBy(UserAccountEntity, {
        phoneNumber: input.customerPhone,
        role: 'CUSTOMER',
      });
      if (!customer) {
        throw new Error('CUSTOMER_NOT_FOUND');
      }
      if (customer.status === 'PENDING_VERIFICATION') {
        throw new Error('ACCOUNT_NOT_VERIFIED');
      }
      // VEL-02, VEL-05: a blocked customer cannot receive a cash top-up.
      await this.blocks(em, customer, at);
      const float = await em.findOneByOrFail(WalletEntity, {
        userAccountId: agent.id,
        kind: 'AGENT_FLOAT',
      });
      const wallet = await em.findOneByOrFail(WalletEntity, {
        userAccountId: customer.id,
        kind: 'CUSTOMER',
      });
      const content = {
        method: 'AGENT_CASH' as const,
        walletId: wallet.id,
        amount: input.amount,
        cardLast4: null,
      };
      const previous = await this.previous(em, agent.id, key, at, content);
      if (previous) {
        return { topUp: previous, fresh: false };
      }
      await this.checkLimits(em, input.amount);
      const topUp = await em.save(TopUpEntity, {
        idempotencyKey: key,
        senderId: agent.id,
        agentId: agent.id,
        ...content,
        status: 'COMPLETED',
        createdAt: at,
      });
      await this.wallets.cashTopUp(
        {
          floatWalletId: float.id,
          customerWalletId: wallet.id,
          amount: input.amount,
          ref: topUp.id,
          actor: agent.id,
        },
        em,
      );
      return { topUp, fresh: topUp.status === 'COMPLETED' };
    });
  }

  /** IDEM-08: key required; one transaction; the sender locked first. */
  private run(
    rawKey: string | undefined,
    senderId: string,
    at: Date | undefined,
    work: (
      em: EntityManager,
      key: string,
      at: Date,
    ) => Promise<{ topUp: TopUpEntity; fresh: boolean }>,
  ): Promise<TopUpEntity> {
    const key = rawKey?.trim();
    if (!key) {
      return Promise.reject(
        new Error('INVALID_INPUT: an Idempotency-Key header is required'),
      );
    }
    return this.dataSource
      .transaction(async (em) => {
        await em.query(
          `SELECT id FROM user_accounts WHERE id = $1 FOR UPDATE`,
          [senderId],
        );
        const { topUp, fresh } = await work(em, key, at ?? new Date());
        // Only a new completed top-up is an event (NOT-01, NOT-05).
        if (fresh) {
          const { available } = await this.wallets.balance(topUp.walletId, em);
          await this.events.record(em, {
            type: 'TOP_UP',
            topUpId: topUp.id,
            balance: available.toString(),
          });
        }
        return topUp;
      })
      .then((topUp) => {
        this.events.flush(); // after the commit (NOT-03)
        return topUp;
      });
  }

  /** US-02, C4: pending and blocked accounts cannot top up. */
  private async usable(
    em: EntityManager,
    userId: string,
  ): Promise<UserAccountEntity> {
    const user = await em.findOneByOrFail(UserAccountEntity, { id: userId });
    if (user.status === 'PENDING_VERIFICATION') {
      throw new Error(
        'ACCOUNT_NOT_VERIFIED: Please verify your phone number first.',
      );
    }
    if (user.status === 'BLOCKED') {
      throw new Error(
        'ACCOUNT_BLOCKED: Your account is blocked. Please contact support.',
      );
    }
    return user;
  }

  /**
   * C3, VEL-02, VEL-05: the fraud chain for top-ups (support block, then
   * the temporary block). Top-ups are not velocity attempts (VEL-03).
   */
  private async blocks(
    em: EntityManager,
    user: UserAccountEntity,
    at: Date,
  ): Promise<void> {
    await topUpChecks().check({
      em,
      customer: {
        id: user.id,
        status: user.status,
        paymentsBlockedUntil: user.paymentsBlockedUntil,
      },
      at,
      settings: await em.findOneByOrFail(BusinessSettingsEntity, { id: 1 }),
    });
  }

  private async previous(
    em: EntityManager,
    senderId: string,
    key: string,
    at: Date,
    content: {
      method: string;
      walletId: string;
      amount: Money;
      cardLast4: string | null;
    },
  ): Promise<TopUpEntity | null> {
    const previous = await em.findOne(TopUpEntity, {
      where: {
        senderId,
        idempotencyKey: key,
        createdAt: MoreThan(new Date(at.getTime() - KEY_WINDOW_MS)),
      },
      order: { createdAt: 'DESC' },
    });
    if (!previous) {
      return null;
    }
    const same =
      previous.method === content.method &&
      previous.walletId === content.walletId &&
      previous.amount.equals(content.amount) &&
      previous.cardLast4 === content.cardLast4;
    if (!same) {
      throw new Error('IDEMPOTENCY_KEY_REUSED');
    }
    return previous;
  }

  /** US-09, A2: limits read from configuration on every request. */
  private async checkLimits(em: EntityManager, amount: Money): Promise<void> {
    const s = await em.findOneByOrFail(BusinessSettingsEntity, { id: 1 });
    if (amount.lessThan(s.minTopUp)) {
      throw new Error(
        `AMOUNT_BELOW_MINIMUM: The minimum top-up is ${displayAmount(s.minTopUp)} EGP.`,
      );
    }
    if (amount.greaterThan(s.maxTopUp)) {
      throw new Error(
        `AMOUNT_ABOVE_MAXIMUM: The maximum top-up is ${displayAmount(s.maxTopUp)} EGP.`,
      );
    }
  }
}
