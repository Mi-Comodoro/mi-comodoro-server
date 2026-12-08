import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';

import { getEnvironmentPath } from '@/common/helpers/environment.helpers';

import { applyEnvDefaults } from '../env-defaults';
import { SwaggerConfigService } from './config.service';
import swaggerRegister from './register';
const envFilePath: string = getEnvironmentPath();
@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath,
      load: [swaggerRegister],
      // Defecto de SWAGGER_URL: <APP_URL>/api-docs (ver env-defaults.ts)
      validationSchema: Joi.object({
        SWAGGER_URL: Joi.string().allow(''),
      }).custom((env) => applyEnvDefaults(env)),
    }),
  ],
  providers: [SwaggerConfigService],
  exports: [SwaggerConfigService],
})
export class SwaggerConfigModule {}
