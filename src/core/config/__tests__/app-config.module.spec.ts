const MANAGED = [
  'APP_NAME',
  'APP_URL',
  'APP_PORT',
  'SWAGGER_URL',
  'JWT_EXPIRES_IN',
  'FRONTEND_URL',
  'NODE_ENV',
  'APP_ENVIRONMENT',
  'CONSENT_DATA_PROCESSING_VERSION',
  'CONSENT_ADULT_TERMS_VERSION',
];

/**
 * ConfigModule.forRoot es asíncrono y valida al importar el módulo: se importa en un entorno aislado
 * y se devuelve la promesa de validación (rechazada = el arranque falla).
 */
let usedDefaults: () => string[] = () => [];

const loadModule = (): Promise<unknown> => {
  let result: Promise<unknown> = Promise.resolve();
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ConfigModule } = require('@nestjs/config');
    const original = ConfigModule.forRoot.bind(ConfigModule);
    ConfigModule.forRoot = (options: unknown) => {
      result = original(options);
      result.catch(() => undefined);
      return result;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../app/config.module');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    usedDefaults = require('../env-defaults').getUsedEnvDefaults;
  });
  return result;
};

describe('AppConfigModule (variables de entorno)', () => {
  const original = { ...process.env };

  beforeEach(() => {
    MANAGED.forEach((name) => delete process.env[name]);
    usedDefaults = () => [];
  });
  afterEach(() => {
    process.env = { ...original };
  });

  it('arranca sin las variables con defecto y las registra para el aviso', async () => {
    process.env.NODE_ENV = 'development';
    process.env.APP_PORT = '9000';
    await expect(loadModule()).resolves.toBeDefined();
    expect(process.env.APP_NAME).toBe('mi-comodoro-server');
    expect(process.env.JWT_EXPIRES_IN).toBe('15m');
    expect(process.env.APP_URL).toBe('http://localhost:9000');
    expect(usedDefaults()).toEqual(
      expect.arrayContaining([
        'APP_NAME',
        'APP_URL',
        'SWAGGER_URL',
        'JWT_EXPIRES_IN',
        'FRONTEND_URL',
      ]),
    );
  });

  it('no usa defectos cuando todo está definido', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'development',
      APP_NAME: 'a',
      APP_URL: 'https://api.example.com',
      SWAGGER_URL: 'https://api.example.com/api-docs',
      JWT_EXPIRES_IN: '1h',
      FRONTEND_URL: 'https://app.example.com',
      APP_PORT: '9000',
    });
    await loadModule();
    expect(process.env.JWT_EXPIRES_IN).toBe('1h');
    expect(usedDefaults()).toEqual([]);
  });

  it('sin APP_PORT no arranca (obligatoria, sin defecto)', async () => {
    process.env.NODE_ENV = 'development';
    await expect(loadModule()).rejects.toThrow(/APP_PORT/);
  });

  it('producción sin FRONTEND_URL falla con un mensaje claro', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'production',
      APP_PORT: '9000',
      APP_ENVIRONMENT: 'production',
      CONSENT_DATA_PROCESSING_VERSION: '2.0',
      CONSENT_ADULT_TERMS_VERSION: '1.0',
    });
    await expect(loadModule()).rejects.toThrow(/FRONTEND_URL es obligatoria en producción/);
  });

  it('un JWT_EXPIRES_IN con formato inválido impide arrancar', async () => {
    process.env.NODE_ENV = 'development';
    process.env.APP_PORT = '9000';
    process.env.JWT_EXPIRES_IN = 'siempre';
    await expect(loadModule()).rejects.toThrow(/JWT_EXPIRES_IN debe ser una duración válida/);
  });
});
