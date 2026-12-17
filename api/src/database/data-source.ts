import { join } from 'node:path';
import { DataSource, DataSourceOptions } from 'typeorm';
import { ALL_ENTITIES } from './entities';

/**
 * One place for the database settings, used by the app, the migration
 * commands and the integration tests.
 * - synchronize is off: the schema only changes through migrations.
 * - migrationsRun: the app applies new migrations when it starts, so
 *   `docker compose up` is still the only command needed.
 * - pgcrypto's gen_random_uuid() makes the ids (built into Postgres 13+).
 */
export function buildDataSourceOptions(url: string): DataSourceOptions {
  return {
    type: 'postgres',
    url,
    entities: ALL_ENTITIES,
    // .ts under ts-node and Jest, .js in the built app (never the .d.ts).
    migrations: [
      join(
        __dirname,
        'migrations',
        __filename.endsWith('.ts') ? '*.ts' : '*.js',
      ),
    ],
    migrationsRun: true,
    synchronize: false,
    uuidExtension: 'pgcrypto',
  };
}

/** Used by the TypeORM CLI: npm run migration:generate / migration:run. */
export default new DataSource(
  buildDataSourceOptions(
    process.env.DATABASE_URL ??
      'postgres://paylink:paylink_dev_password@localhost:5432/paylink',
  ),
);
