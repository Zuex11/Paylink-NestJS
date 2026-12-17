import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles, User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { AccountsService } from './accounts.service';
import {
  OptionalReasonDto,
  RegisterDto,
  RejectDto,
  SignInDto,
  VerificationRequestDto,
  VerifyOtpDto,
} from './dto/accounts.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly accounts: AccountsService) {}

  /** US-01 */
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.accounts.register(dto);
  }

  /** US-02 */
  @Public()
  @Post('verify-otp')
  @HttpCode(200)
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.accounts.verifyOtp(dto.phoneNumber, dto.otp);
  }

  /** US-50: returns a 15-minute session token. */
  @Public()
  @Post('sign-in')
  @HttpCode(200)
  signIn(@Body() dto: SignInDto) {
    return this.accounts.signIn(dto.phoneNumber, dto.password);
  }
}

@ApiTags('verification')
@ApiBearerAuth()
@Controller('verification-requests')
export class VerificationController {
  constructor(private readonly accounts: AccountsService) {}

  /** US-39: a customer submits a (simulated) ID. */
  @Roles('CUSTOMER')
  @Post()
  submit(@User() user: CurrentUser, @Body() dto: VerificationRequestDto) {
    return this.accounts.requestVerification(user.id, dto.simulatedIdNumber);
  }

  @Roles('CUSTOMER')
  @Get('mine')
  mine(@User() user: CurrentUser) {
    return this.accounts.myVerificationRequests(user.id);
  }

  @Roles('SUPPORT')
  @Post(':id/approve')
  @HttpCode(200)
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.decideVerification(user.id, id, true);
  }

  @Roles('SUPPORT')
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDto,
  ) {
    return this.accounts.decideVerification(user.id, id, false, dto.reason);
  }
}

/** US-42: support blocks and unblocks accounts. */
@ApiTags('support: accounts')
@ApiBearerAuth()
@Roles('SUPPORT')
@Controller('support/accounts')
export class SupportAccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post(':id/block')
  @HttpCode(200)
  block(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.accounts.setBlocked(user.id, id, true, dto.reason);
  }

  @Post(':id/unblock')
  @HttpCode(200)
  unblock(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.accounts.setBlocked(user.id, id, false, dto.reason);
  }
}
