import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { HttpErrorFilter } from './shared/http/http-error.filter';

/**
 * Everything the running app and the API tests share: validation of
 * request bodies, the one error shape, the OpenAPI docs at /docs (JSON at
 * /docs-json), and the simple web page at / (the files in api/public).
 */
export function configureApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalFilters(new HttpErrorFilter());
  (app as NestExpressApplication).useStaticAssets(
    join(__dirname, '..', 'public'),
    {
      // The page may load and call only PayLink itself, and no other site
      // may show it in a frame.
      setHeaders: (res: ServerResponse) => {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    },
  );
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('PayLink API')
      .setDescription('Bill payments and wallets')
      .setVersion('1.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'docs-json' });
}
