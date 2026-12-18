import { Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomInt } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AuditRecordEntity } from '../audit/entities/audit-record.entity';
import { DomainEvents } from '../shared/events/domain-events';
import { WalletService } from '../wallet/wallet.service';
import { UserAccountEntity } from './entities/user-account.entity';
import { VerificationRequestEntity } from './entities/verification-request.entity';
import { hashPassword, verifyPassword } from './password';
import { MockSmsProvider } from './sms.provider';

/** D11: 5 wrong passwords in a row lock sign-in for 15 minutes. */
const MAX_WRONG_PASSWORDS = 5;
const LOCK_MS = 15 * 60 * 1000;

/**
 * Accounts and Wallet, account side: registration with an OTP (US-01,
 * US-02), sign-in with lockout (US-50, D11) and verification (US-39).
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly jwt: JwtService,
    private readonly sms: MockSmsProvider,
    private readonly wallets: WalletService,
    @Optional() private readonly events: DomainEvents = new DomainEvents(),
  ) {}

  /** US-01: a basic, pending account and a 0.00 / 0.00 wallet, together. */
  async register(input: {
    phoneNumber: string;
    password: string;
    email?: string;
  }) {
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const user = await this.dataSource.transaction(async (em) => {
      if (
        await em.existsBy(UserAccountEntity, { phoneNumber: input.phoneNumber })
      ) {
        throw new Error(
          'PHONE_ALREADY_REGISTERED: This phone number is already registered.',
        );
      }
      const saved = await em.save(UserAccountEntity, {
        phoneNumber: input.phoneNumber,
        passwordHash: hashPassword(input.password),
        email: input.email ?? null,
        role: 'CUSTOMER',
        status: 'PENDING_VERIFICATION',
        verificationLevel: 'BASIC',
        otpHash: hashPassword(otp),
      });
      await this.wallets.openWallet(
        'CUSTOMER',
        { userAccountId: saved.id },
        em,
      );
      return saved;
    });
    // The OTP can be resent on request (US-02), so a failed send is only logged.
    await this.sms
      .send(input.phoneNumber, `Your PayLink code is ${otp}`)
      .catch(() => undefined);
    return {
      id: user.id,
      phoneNumber: user.phoneNumber,
      status: user.status,
      verificationLevel: user.verificationLevel,
    };
  }

  /** US-02: the right OTP activates the account. */
  async verifyOtp(phoneNumber: string, otp: string) {
    const user = await this.dataSource.manager.findOneBy(UserAccountEntity, {
      phoneNumber,
    });
    if (
      !user ||
      user.status !== 'PENDING_VERIFICATION' ||
      !user.otpHash ||
      !verifyPassword(otp, user.otpHash)
    ) {
      throw new Error('INVALID_OTP: The code is incorrect.');
    }
    await this.dataSource.manager.update(UserAccountEntity, user.id, {
      status: 'ACTIVE',
      otpHash: null,
    });
    return { status: 'ACTIVE' as const };
  }

  /**
   * US-50, D11. An unknown phone and a wrong password give the same error.
   * The 5th wrong password in a row locks sign-in for 15 minutes; during
   * the lock even the right password is refused. A blocked account may
   * still sign in (C4: it can view its balance and history).
   */
  async signIn(phoneNumber: string, password: string, now = new Date()) {
    const invalid =
      'INVALID_CREDENTIALS: Phone number or password is incorrect';
    return this.dataSource
      .transaction(async (em) => {
        const rows: UserAccountEntity[] = await em
          .createQueryBuilder(UserAccountEntity, 'u')
          .setLock('pessimistic_write')
          .where('u.phone_number = :phoneNumber', { phoneNumber })
          .getMany();
        const user = rows[0];
        if (!user) {
          throw new Error(invalid);
        }
        if (user.signInLockedUntil && user.signInLockedUntil > now) {
          throw new Error(
            'ACCOUNT_LOCKED: Too many attempts. Try again in 15 minutes',
          );
        }
        if (!verifyPassword(password, user.passwordHash)) {
          const failed = user.failedSignInCount + 1;
          const lock = failed >= MAX_WRONG_PASSWORDS;
          await em.update(UserAccountEntity, user.id, {
            failedSignInCount: lock ? 0 : failed,
            signInLockedUntil: lock ? new Date(now.getTime() + LOCK_MS) : null,
          });
          // Commit the count, then refuse: the error must not undo it.
          return { error: invalid };
        }
        await em.update(UserAccountEntity, user.id, {
          failedSignInCount: 0,
          signInLockedUntil: null,
        });
        if (user.status === 'PENDING_VERIFICATION') {
          return {
            error:
              'ACCOUNT_NOT_VERIFIED: Please enter the code we sent to your phone.',
          };
        }
        return { token: this.jwt.sign({ sub: user.id, role: user.role }) };
      })
      .then((result) => {
        if ('error' in result) {
          throw new Error(result.error);
        }
        return result;
      });
  }

  /** US-39: one pending request at a time. */
  async requestVerification(customerId: string, simulatedIdNumber: string) {
    return this.dataSource.transaction(async (em) => {
      await em.query(`SELECT id FROM user_accounts WHERE id = $1 FOR UPDATE`, [
        customerId,
      ]);
      if (
        await em.existsBy(VerificationRequestEntity, {
          userAccountId: customerId,
          status: 'PENDING',
        })
      ) {
        throw new Error('VERIFICATION_ALREADY_PENDING');
      }
      const saved = await em.save(VerificationRequestEntity, {
        userAccountId: customerId,
        simulatedIdNumber,
        status: 'PENDING',
        reason: null,
        decidedAt: null,
      });
      return { id: saved.id, status: saved.status };
    });
  }

  async myVerificationRequests(customerId: string) {
    const rows = await this.dataSource.manager.find(VerificationRequestEntity, {
      where: { userAccountId: customerId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      reason: r.reason,
      createdAt: r.createdAt,
    }));
  }

  /** US-39: approve -> verified (with an audit record); reject -> stays basic. */
  async decideVerification(
    supportId: string,
    requestId: string,
    approve: boolean,
    reason?: string,
  ) {
    const decided = await this.dataSource.transaction(async (em) => {
      const request = await em.findOneBy(VerificationRequestEntity, {
        id: requestId,
      });
      if (!request) {
        throw new Error('VERIFICATION_REQUEST_NOT_FOUND');
      }
      if (request.status !== 'PENDING') {
        throw new Error('VERIFICATION_ALREADY_DECIDED');
      }
      const status = approve ? 'APPROVED' : 'REJECTED';
      await em.update(VerificationRequestEntity, requestId, {
        status,
        reason: approve ? null : (reason ?? null),
        decidedAt: new Date(),
      });
      if (approve) {
        await em.update(UserAccountEntity, request.userAccountId, {
          verificationLevel: 'VERIFIED',
        });
      }
      await em.insert(AuditRecordEntity, {
        actor: supportId,
        action: approve ? 'VERIFICATION_APPROVED' : 'VERIFICATION_REJECTED',
        entityType: 'verification_request',
        entityId: requestId,
        oldValue: 'PENDING',
        newValue: status,
        reason: approve ? 'approved' : (reason ?? ''),
      });
      if (approve) {
        await this.events.record(em, {
          type: 'VERIFICATION_APPROVED',
          userId: request.userAccountId,
          requestId,
        });
      }
      return { id: requestId, status };
    });
    this.events.flush(); // after the commit (NOT-03)
    return decided;
  }

  /**
   * US-42, VEL-02: support blocks or unblocks an account, with a reason
   * and an audit record (who, when, why). A blocked account can still sign
   * in and view (C4); its payments already sent finish normally.
   */
  async setBlocked(
    supportId: string,
    userId: string,
    blocked: boolean,
    reason: string | undefined,
  ) {
    if (!reason?.trim()) {
      throw new Error('REASON_REQUIRED: Please enter a reason.');
    }
    return this.dataSource.transaction(async (em) => {
      const user = await em.findOneBy(UserAccountEntity, { id: userId });
      if (!user) {
        throw new Error('USER_NOT_FOUND');
      }
      const status = blocked ? 'BLOCKED' : 'ACTIVE';
      await em.update(UserAccountEntity, userId, { status });
      await em.insert(AuditRecordEntity, {
        actor: supportId,
        action: blocked ? 'ACCOUNT_BLOCKED' : 'ACCOUNT_UNBLOCKED',
        entityType: 'user_account',
        entityId: userId,
        oldValue: user.status,
        newValue: status,
        reason: reason.trim(),
      });
      return { id: userId, status };
    });
  }
}
