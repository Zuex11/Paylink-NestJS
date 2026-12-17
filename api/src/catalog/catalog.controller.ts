import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles, User } from '../shared/auth/auth.decorators';
import type { CurrentUser } from '../shared/auth/auth.decorators';
import { CatalogService } from './catalog.service';
import { BillerDto, EditServiceDto, ReasonDto } from './dto/catalog.dto';

@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** US-18 */
  @Get('billers')
  list() {
    return this.catalog.listBillers();
  }

  /** US-18 */
  @Get('services/:id')
  service(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.getService(id);
  }
}

@ApiTags('admin: catalog')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** US-14 */
  @Post('billers')
  create(@User() user: CurrentUser, @Body() dto: BillerDto) {
    return this.catalog.createBiller(user.id, dto);
  }

  /** US-15 */
  @Patch('services/:id')
  edit(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditServiceDto,
  ) {
    const { reason, ...changes } = dto;
    return this.catalog.editService(user.id, id, changes, reason);
  }

  /** US-16 */
  @Post('billers/:id/disable')
  @HttpCode(200)
  disable(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalog.setBillerStatus(user.id, id, 'DISABLED', dto.reason);
  }

  /** US-16 */
  @Post('billers/:id/enable')
  @HttpCode(200)
  enable(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalog.setBillerStatus(user.id, id, 'ACTIVE', dto.reason);
  }

  /** US-17: soft delete. */
  @Delete('billers/:id')
  remove(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.catalog.setBillerStatus(user.id, id, 'DELETED', dto.reason);
  }
}
