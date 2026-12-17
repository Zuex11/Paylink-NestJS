import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../../src/database/data-source';

/**
 * An empty database on the test Postgres started by global-setup.mjs,
 * with the schema created by the real migrations, exactly as in
 * production. Each test file uses its own database name.
 */
export class TestDatabase {
  dataSource!: DataSource;

  constructor(private readonly name: string) {}

  async start(): Promise<DataSource> {
    const server = process.env.TEST_PG_SERVER_URL;
    if (!server) {
      throw new Error('TEST_PG_SERVER_URL missing: run with npm run test:int');
    }
    const admin = new Client({ connectionString: `${server}/postgres` });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${this.name}"`);
    await admin.query(`CREATE DATABASE "${this.name}"`);
    await admin.end();

    this.dataSource = new DataSource(
      buildDataSourceOptions(`${server}/${this.name}`),
    );
    await this.dataSource.initialize();
    await this.dataSource.runMigrations();
    return this.dataSource;
  }

  async stop(): Promise<void> {
    if (this.dataSource?.isInitialized) {
      await this.dataSource.destroy();
    }
  }
}
