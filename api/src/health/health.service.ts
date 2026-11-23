import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

export interface HealthStatus {
  status: 'ok' | 'error';
  database: 'up' | 'down';
}

/**
 * Checks that the application can reach PostgreSQL.
 * Used by GET /health, the docker compose healthcheck and the CI deploy check.
 */
@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 2000,
  });

  async check(): Promise<HealthStatus> {
    try {
      await this.pool.query('SELECT 1');
      return { status: 'ok', database: 'up' };
    } catch {
      return { status: 'error', database: 'down' };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
