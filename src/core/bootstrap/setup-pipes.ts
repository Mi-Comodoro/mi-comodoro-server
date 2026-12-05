import { INestApplication, ValidationPipe } from '@nestjs/common';

import { validationExceptionFactory } from './validation-messages';

export const setupGlobalPipes = (app: INestApplication) => {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
};
