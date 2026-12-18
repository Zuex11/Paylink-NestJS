import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { UserAccountEntity } from './entities/user-account.entity';

export interface LockedAccount {
  id: string;
  role: string;
  verification_level: string | null;
  status: string;
  payments_blocked_until: Date | null;
}

/**
 * What other modules may do with accounts inside their own transaction.
 * Accounts stays the only module that touches user_accounts (ADR 0003):
 * Payments asks for the lock and for the velocity block through here.
 */
@Injectable()
export class AccountAccess {
  /**
   * Locks the accounts until the caller's transaction ends, always in id
   * order, so two payments can never wait for each other in a circle.
   */
  lock(em: EntityManager, userIds: string[]): Promise<LockedAccount[]> {
    const ids = [...new Set(userIds)].sort();
    return em.query(
      `SELECT id, role, verification_level, status, payments_blocked_until FROM user_accounts
          WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
  }

  /** VEL-04: no payments or top-ups until the given time. */
  async blockPayments(
    em: EntityManager,
    userId: string,
    until: Date,
  ): Promise<void> {
    await em.update(UserAccountEntity, userId, { paymentsBlockedUntil: until });
  }
}
