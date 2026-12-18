import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../shared/auth/auth.guard';
import {
  AuthController,
  SupportAccountsController,
  VerificationController,
} from './accounts.controller';
import { AccountsService } from './accounts.service';
import { InitialAdmin } from './initial-admin';
import { MockSmsProvider } from './sms.provider';

/**
 * Accounts and Wallet, account side. Sessions are JWTs that last 15
 * minutes (D11), signed with JWT_SECRET from the environment. AuthGuard
 * runs on every route of the app.
 */
@Module({
  imports: [
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET ?? 'local-dev-only-not-a-real-secret',
      signOptions: { expiresIn: '15m' },
    }),
  ],
  controllers: [
    AuthController,
    VerificationController,
    SupportAccountsController,
  ],
  providers: [
    AccountsService,
    InitialAdmin,
    MockSmsProvider,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [MockSmsProvider],
})
export class AccountsModule {}
