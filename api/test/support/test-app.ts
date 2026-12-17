import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { TestDatabase } from './test-database';

/**
 * The whole PayLink app on its own empty test database, configured exactly
 * like production (configureApp), for API tests with supertest. The rate
 * limit is raised so a long test file never hits it by accident.
 */
export class TestApp {
  app!: INestApplication<App>;
  ds!: DataSource;
  private readonly db: TestDatabase;

  constructor(private readonly name: string) {
    this.db = new TestDatabase(name);
  }

  async start(): Promise<this> {
    this.ds = await this.db.start();
    process.env.DATABASE_URL = `${process.env.TEST_PG_SERVER_URL}/${this.name}`;
    process.env.RATE_LIMIT = '100000';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    this.app = moduleRef.createNestApplication();
    configureApp(this.app);
    await this.app.init();
    return this;
  }

  get server(): App {
    return this.app.getHttpServer();
  }

  async stop(): Promise<void> {
    await this.app?.close();
    await this.db.stop();
  }
}
