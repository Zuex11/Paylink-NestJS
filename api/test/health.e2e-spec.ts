import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { HealthService } from '../src/health/health.service';
import { TestDatabase } from './support/test-database';

// API test for GET /health. The app starts against a real test database
// (embedded Postgres from global-setup.mjs); the health check itself is
// replaced by a fake so this test only checks the HTTP response.
describe('GET /health (e2e)', () => {
  let app: INestApplication<App>;
  const db = new TestDatabase('health_e2e');

  beforeAll(async () => {
    await db.start();
    process.env.DATABASE_URL = `${process.env.TEST_PG_SERVER_URL}/health_e2e`;
  });

  afterAll(async () => {
    await db.stop();
  });

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(HealthService)
      .useValue({ check: () => ({ status: 'ok', database: 'up' }) })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('responds 200 with status ok', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });
  });
});
