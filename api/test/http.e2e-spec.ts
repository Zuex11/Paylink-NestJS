import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { TestDatabase } from './support/test-database';

// The shared HTTP layer: one error shape, the general rate limit (HTTP 429,
// values from configuration) and the OpenAPI docs.

describe('HTTP layer (e2e)', () => {
  let app: INestApplication<App>;
  const db = new TestDatabase('http_e2e');

  beforeAll(async () => {
    await db.start();
    process.env.DATABASE_URL = `${process.env.TEST_PG_SERVER_URL}/http_e2e`;
    process.env.RATE_LIMIT = '3';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await db.stop();
    delete process.env.RATE_LIMIT;
    delete process.env.RATE_LIMIT_WINDOW_MS;
  });

  it('serves the OpenAPI document', async () => {
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    expect((res.body as { openapi: string }).openapi).toMatch(/^3\./);
  });

  it('an unknown route answers { code, message } with 404', async () => {
    const res = await request(app.getHttpServer())
      .get('/no-such-route')
      .expect(404);
    expect((res.body as { code: string }).code).toBe('NOT_FOUND');
  });

  it('the 4th request in the window with a limit of 3 -> 429 TOO_MANY_REQUESTS', async () => {
    const server = app.getHttpServer();
    // Only controller routes count (the rate limit is a Nest guard), so
    // /docs-json and the unknown route above did not use the limit.
    for (let i = 0; i < 3; i += 1) {
      await request(server).get('/health').expect(200);
    }
    const res = await request(server).get('/health').expect(429);
    expect(res.body).toEqual({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many requests. Try again later.',
    });
  });
});
