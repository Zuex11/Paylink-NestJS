import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../shared/auth/auth.decorators';
import { ReconciliationService } from './reconciliation.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function day(value: string): string {
  if (!DATE.test(value)) {
    throw new Error('INVALID_INPUT: the date must be YYYY-MM-DD');
  }
  return value;
}

/** REC-05: support only. */
@ApiTags('support: reconciliation')
@ApiBearerAuth()
@Roles('SUPPORT')
@Controller('support/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  /** Fetches the biller's settlement file for the day and processes it. */
  @Post(':billerId/:date')
  @HttpCode(200)
  run(
    @Param('billerId', ParseUUIDPipe) billerId: string,
    @Param('date') date: string,
  ) {
    return this.reconciliation.importFromBiller(billerId, day(date));
  }

  @Get(':billerId/:date')
  report(
    @Param('billerId', ParseUUIDPipe) billerId: string,
    @Param('date') date: string,
  ) {
    return this.reconciliation.report(billerId, day(date));
  }
}
