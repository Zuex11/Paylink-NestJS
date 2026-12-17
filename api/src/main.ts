import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

async function bootstrap(): Promise<void> {
  // rawBody: TopUpNet callbacks are signed over the exact bytes (CB-08).
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApp(app);
  // Close the database pool cleanly when Docker stops the container.
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
