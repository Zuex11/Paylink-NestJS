import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cluster from 'node:cluster';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { buildDataSourceOptions } from './database/data-source';

const logger = new Logger('Main');

/** The API itself, in this process. */
async function serve(): Promise<void> {
  // rawBody: TopUpNet callbacks are signed over the exact bytes (CB-08).
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApp(app);
  // Close the database pool cleanly when Docker stops the container.
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

/**
 * API_WORKERS copies of the API behind one port, because one Node process
 * uses one CPU core (NFR-2). They share nothing in memory that matters:
 * money is guarded by row locks, and the schedulers and the outbox skip
 * rows another worker has taken. (The request rate limit is counted per
 * worker.) This process only starts them, and replaces one that dies.
 */
async function supervise(workers: number): Promise<void> {
  // Once, before any worker, so they do not all migrate at the same time.
  const database = new DataSource(
    buildDataSourceOptions(process.env.DATABASE_URL ?? ''),
  );
  await database.initialize();
  await database.destroy();

  cluster.setupPrimary({ exec: __filename, args: [] });
  cluster.schedulingPolicy = cluster.SCHED_RR;
  const started = new Set<number>();
  let stopping = false;

  cluster.on('listening', (worker) => {
    started.add(worker.id);
    logger.log(`worker ${worker.process.pid} is listening`);
  });
  cluster.on('exit', (worker, code, signal) => {
    if (stopping) {
      return;
    }
    if (!started.has(worker.id)) {
      // It never worked, e.g. wrong settings: say so, do not try for ever.
      logger.error(`worker ${worker.process.pid} could not start`);
      stop('SIGTERM');
      process.exitCode = 1;
      return;
    }
    logger.warn(
      `worker ${worker.process.pid} ended (${signal ?? code}), starting another`,
    );
    cluster.fork();
  });

  // Docker signals only this process; it ends when the last worker has.
  const stop = (signal: NodeJS.Signals) => {
    stopping = true;
    for (const worker of Object.values(cluster.workers ?? {})) {
      worker?.process.kill(signal);
    }
  };
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));

  for (let i = 0; i < workers; i += 1) {
    cluster.fork();
  }
}

const workers = Number(process.env.API_WORKERS ?? 1);
(cluster.isPrimary && workers > 1 ? supervise(workers) : serve()).catch(
  (error) => {
    logger.error(error instanceof Error ? error.stack : String(error));
    process.exit(1);
  },
);
