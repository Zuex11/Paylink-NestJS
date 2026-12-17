import { Module } from '@nestjs/common';
import {
  AdminCatalogController,
  CatalogController,
} from './catalog.controller';
import { CatalogService } from './catalog.service';

/** Biller Catalog: billers, services and input fields. */
@Module({
  controllers: [CatalogController, AdminCatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
