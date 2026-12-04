import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { DEFAULT_PORT } from './common/constants';
import { setupApp } from './core/bootstrap/setup-app';
import { setupGlobalFilters } from './core/bootstrap/setup-filters';
import { setupGlobalInterceptors } from './core/bootstrap/setup-interceptors';
import { setupGlobalPipes } from './core/bootstrap/setup-pipes';
import { setupSwagger } from './core/bootstrap/setup-swagger';
import { buildEnvDefaultsNotice } from './core/config/env-defaults';
import { AppConfigService, SwaggerConfigService } from './core/config/index';
import { AppModule } from './modules/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: new ConsoleLogger({
      context: 'Main',
      timestamp: true,
      logLevels: ['log', 'error', 'warn', 'debug', 'verbose'],
    }),
  });

  // Aviso visible (una sola vez, sin valores) de las variables que usan su defecto
  const defaultsNotice = buildEnvDefaultsNotice();
  if (defaultsNotice) Logger.warn(defaultsNotice, 'Main');

  // 1. Settings base
  setupApp(app);

  // Al recibir SIGTERM/SIGINT (reinicio de PM2) Nest cierra los módulos: se vacía el pool de Postgres
  app.enableShutdownHooks();

  // 2. AppConfig (una sola vez)
  const appConfig = app.get(AppConfigService);

  // 3. Swagger
  if (['local', 'development'].includes(appConfig.env)) {
    setupSwagger(app, app.get(SwaggerConfigService));
  }

  // 4. Global setup
  setupGlobalFilters(app);
  setupGlobalInterceptors(app);
  setupGlobalPipes(app);

  // 5. Listen
  const port = appConfig.port ?? DEFAULT_PORT;
  await app.listen(port);

  Logger.log(`🚀 Server running on port ${port}`);
}

bootstrap().catch((error) => {
  Logger.error('❌ Error starting server', error);
});
