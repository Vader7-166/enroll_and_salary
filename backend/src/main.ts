import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import type { Request, Response, NextFunction } from 'express';
import { ApiErrorFilter } from './common/api-error.filter';
import { queryMetrics, queryMetricsEnabled } from './common/cache/query-metrics';
import { ReferenceCacheService } from './common/cache/reference-cache.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  const webDir = config.get<string>('WEB_STATIC_DIR')?.trim();
  if (webDir) {
    // Single-service hosting (e.g. Render): serve the built SPA from the API origin, so the session cookie stays same-site.
    const root = resolve(webDir);
    if (!existsSync(join(root, 'index.html'))) throw new Error('WEB_STATIC_DIR must contain index.html.');
    app.useStaticAssets(root, {
      index: false,
      setHeaders: (res, path) => res.setHeader('Cache-Control', path.startsWith(join(root, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path === '/api' || req.path.startsWith('/api/')) return next();
      if (req.path.startsWith('/assets/')) return res.status(404).end();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(root, 'index.html'));
    });
  }
  if (queryMetricsEnabled()) {
    // Measurement mode (add-caching-layer): one structured line per request with query count/time and cache hits.
    const cache = app.get(ReferenceCacheService);
    app.use((req: Request, res: Response, next: NextFunction) => {
      const started = Date.now(), queries = queryMetrics.queries, queryMs = queryMetrics.queryMs, hit = cache.stats.hit, miss = cache.stats.miss;
      res.on('finish', () => Logger.log(JSON.stringify({ metric: 'request', method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started,
        queries: queryMetrics.queries - queries, queryMs: queryMetrics.queryMs - queryMs, cacheHit: cache.stats.hit - hit, cacheMiss: cache.stats.miss - miss, exactWhenSequential: true }), 'QueryMetrics'));
      next();
    });
  }
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new ApiErrorFilter());
  app.enableShutdownHooks();
  await app.listen(config.getOrThrow<number>('PORT'), config.getOrThrow<string>('HOST'));
  Logger.log(`API ready at ${await app.getUrl()}/api/health`, 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  Logger.error(error instanceof Error ? error.message : 'API startup failed', 'Bootstrap');
  process.exitCode = 1;
});
