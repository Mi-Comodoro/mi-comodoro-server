import { registerAs } from '@nestjs/config';

import { DEFAULT_PORT } from '../../../common/constants';
import { DEFAULT_APP_NAME } from '../env-defaults';

export interface SwaggerConfig {
  title: string;
  description: string;
  version: string;
  envName: string;
  url: string;
  tag: string;
  path: string;
}

export default registerAs<SwaggerConfig>('swagger', () => ({
  title: process.env.APP_NAME ?? DEFAULT_APP_NAME,
  description: 'Finanzas personales',
  version: 'v1.0',
  envName: process.env.NODE_ENV ?? 'development',
  url:
    process.env.SWAGGER_URL ?? `http://localhost:${process.env.APP_PORT ?? DEFAULT_PORT}/api-docs`,
  tag: process.env.APP_NAME ?? DEFAULT_APP_NAME,
  path: 'api-docs',
}));
