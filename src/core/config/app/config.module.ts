import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as Joi from 'joi';

import { DEFAULT_PORT } from '../../../common/constants';
import { getEnvironmentPath } from '../../../common/helpers/environment.helpers';
import {
  APP_ENVIRONMENTS,
  DEFAULT_ADULT_AND_TERMS_VERSION,
  DEFAULT_DATA_PROCESSING_VERSION,
  getConsentConfigError,
} from '../../../modules/api/modules/legal/consents.constants';
import { mailEnvValidation } from '../../../modules/api/modules/mail/mail.config';
import { AppConfigService } from './config.service';
import appRegister from './register';

const envFilePath: string = getEnvironmentPath();
@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath,
      load: [appRegister],
      validationSchema: Joi.object({
        APP_NAME: Joi.string().required(),
        NODE_ENV: Joi.string()
          .valid('local', 'development', 'production')
          .default('development')
          .required(),
        APP_URL: Joi.string().required(),
        APP_PORT: Joi.number().default(DEFAULT_PORT).required(),
        // Plazo entre pedir la eliminación y el borrado permanente: máximo 30 días (se rechaza al arrancar)
        ACCOUNT_DELETION_RETENTION_DAYS: Joi.number()
          .integer()
          .min(1)
          .max(30)
          .default(30)
          .messages({
            'number.max': 'ACCOUNT_DELETION_RETENTION_DAYS no puede superar 30 días',
            'number.min': 'ACCOUNT_DELETION_RETENTION_DAYS debe ser de al menos 1 día',
            'number.base':
              'ACCOUNT_DELETION_RETENTION_DAYS debe ser un número de días entre 1 y 30',
            'number.integer': 'ACCOUNT_DELETION_RETENTION_DAYS debe ser un número entero de días',
          }),
        // Aceptaciones del registro (docs/LEGAL.md): encendidas por defecto; false las vuelve opcionales
        CONSENTS_REQUIRED: Joi.boolean().default(true),
        // Versiones vigentes de los textos del registro (máx. 20: columna consents.version)
        CONSENT_DATA_PROCESSING_VERSION: Joi.string()
          .trim()
          .min(1)
          .max(20)
          .default(DEFAULT_DATA_PROCESSING_VERSION),
        CONSENT_ADULT_TERMS_VERSION: Joi.string()
          .trim()
          .min(1)
          .max(20)
          .default(DEFAULT_ADULT_AND_TERMS_VERSION),
        // Entorno que se graba en `consents`. Si falta: production con NODE_ENV=production, dev en otro caso
        APP_ENVIRONMENT: Joi.string().valid(...APP_ENVIRONMENTS),
        // Obligatoria solo en producción (lista blanca CORS); en local/development se permite cualquier origen
        FRONTEND_URL: Joi.string().when('NODE_ENV', {
          is: 'production',
          then: Joi.required(),
          otherwise: Joi.optional().allow(''),
        }),
        ...mailEnvValidation,
      }).custom((env, helpers) => {
        // En producción no se arranca con versiones de consentimiento de borrador
        const error = getConsentConfigError(env);
        return error ? helpers.message({ custom: error }) : env;
      }),
    }),
  ],
  providers: [ConfigService, AppConfigService],
  exports: [ConfigService, AppConfigService],
})
export class AppConfigModule {}
