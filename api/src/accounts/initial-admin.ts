import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditRecordEntity } from '../audit/entities/audit-record.entity';
import { PHONE } from './dto/accounts.dto';
import { UserAccountEntity } from './entities/user-account.entity';
import { hashPassword } from './password';

/**
 * Decision B3: one initial admin is created at setup; after that, admins
 * create other admins. The phone and password come from configuration
 * (INITIAL_ADMIN_PHONE, INITIAL_ADMIN_PASSWORD), never from code.
 *
 * Runs on every start, but acts only while no admin exists, so a restart
 * or a changed setting never adds or changes an admin. Bad settings stop
 * the start-up with a clear error rather than leaving a system nobody can
 * administer without noticing.
 */
@Injectable()
export class InitialAdmin implements OnApplicationBootstrap {
  private readonly logger = new Logger('InitialAdmin');

  constructor(private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    const result = await this.ensure(
      process.env.INITIAL_ADMIN_PHONE,
      process.env.INITIAL_ADMIN_PASSWORD,
    );
    if (result === 'not-configured') {
      this.logger.warn(
        'no admin exists and INITIAL_ADMIN_PHONE / INITIAL_ADMIN_PASSWORD are not set',
      );
    }
  }

  async ensure(
    phone: string | undefined,
    password: string | undefined,
  ): Promise<'created' | 'exists' | 'not-configured'> {
    return this.dataSource.transaction(async (em) => {
      // Two API instances starting together: one waits for the other, so
      // exactly one admin is created. The lock ends with the transaction.
      await em.query(`SELECT pg_advisory_xact_lock(hashtext('initial-admin'))`);
      const existing = await em.countBy(UserAccountEntity, { role: 'ADMIN' });
      if (existing > 0) {
        return 'exists';
      }
      if (!phone || !password) {
        return 'not-configured';
      }
      if (!PHONE.test(phone)) {
        throw new Error(
          'INITIAL_ADMIN_INVALID: INITIAL_ADMIN_PHONE must be 01 followed by 9 digits.',
        );
      }
      if (password.length < 8) {
        throw new Error(
          'INITIAL_ADMIN_INVALID: INITIAL_ADMIN_PASSWORD must have at least 8 characters.',
        );
      }
      if (await em.existsBy(UserAccountEntity, { phoneNumber: phone })) {
        throw new Error(
          'INITIAL_ADMIN_PHONE_TAKEN: INITIAL_ADMIN_PHONE belongs to an existing account; choose another phone.',
        );
      }
      const admin = await em.save(UserAccountEntity, {
        phoneNumber: phone,
        passwordHash: hashPassword(password),
        role: 'ADMIN',
        status: 'ACTIVE',
        verificationLevel: null,
      });
      await em.insert(AuditRecordEntity, {
        actor: 'system',
        action: 'ADMIN_CREATED',
        entityType: 'user_account',
        entityId: admin.id,
        oldValue: null,
        newValue: 'ADMIN',
        reason: 'initial admin from configuration (decision B3)',
      });
      this.logger.log(`initial admin ${phone} created`);
      return 'created';
    });
  }
}
