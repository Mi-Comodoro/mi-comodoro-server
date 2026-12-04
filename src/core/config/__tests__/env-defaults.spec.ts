import {
  applyEnvDefaults,
  buildEnvDefaultsNotice,
  DEFAULT_JWT_EXPIRES_IN,
  getJwtExpiresIn,
  getUsedEnvDefaults,
  resetUsedEnvDefaults,
} from '../env-defaults';

describe('env-defaults', () => {
  beforeEach(() => resetUsedEnvDefaults());

  it('aplica los defectos cuando no hay variables', () => {
    const env = applyEnvDefaults({ NODE_ENV: 'development' });
    expect(env).toMatchObject({
      APP_NAME: 'mi-comodoro-server',
      APP_URL: 'http://localhost:9000',
      SWAGGER_URL: 'http://localhost:9000/api-docs',
      JWT_EXPIRES_IN: '15m',
      FRONTEND_URL: 'http://localhost:3000',
    });
    expect(getUsedEnvDefaults().sort()).toEqual(
      ['APP_NAME', 'APP_URL', 'APP_PORT', 'FRONTEND_URL', 'JWT_EXPIRES_IN', 'SWAGGER_URL'].sort(),
    );
  });

  it('APP_URL y SWAGGER_URL siguen a APP_PORT', () => {
    const env = applyEnvDefaults({ NODE_ENV: 'local', APP_PORT: '4905' });
    expect(env.APP_URL).toBe('http://localhost:4905');
    expect(env.SWAGGER_URL).toBe('http://localhost:4905/api-docs');
  });

  it('no toca las variables definidas y no avisa de ellas', () => {
    const given = {
      NODE_ENV: 'development',
      APP_NAME: 'x',
      APP_PORT: '9000',
      APP_URL: 'https://api.example.com',
      SWAGGER_URL: 'https://api.example.com/docs',
      JWT_EXPIRES_IN: '1h',
      FRONTEND_URL: 'https://app.example.com',
    };
    expect(applyEnvDefaults(given)).toEqual(given);
    expect(getUsedEnvDefaults()).toEqual([]);
    expect(buildEnvDefaultsNotice()).toBeNull();
  });

  it('trata una variable vacía como ausente', () => {
    const env = applyEnvDefaults({ NODE_ENV: 'development', JWT_EXPIRES_IN: '  ' });
    expect(env.JWT_EXPIRES_IN).toBe('15m');
  });

  it('en producción FRONTEND_URL no tiene defecto', () => {
    const env = applyEnvDefaults({ NODE_ENV: 'production' });
    expect(env.FRONTEND_URL).toBeUndefined();
    expect(getUsedEnvDefaults()).not.toContain('FRONTEND_URL');
  });

  it('el aviso es un solo mensaje con los nombres, sin valores', () => {
    applyEnvDefaults({ NODE_ENV: 'production' });
    const notice = buildEnvDefaultsNotice() as string;
    expect(notice).toContain('APP_NAME');
    expect(notice).toContain('JWT_EXPIRES_IN');
    expect(notice).not.toContain('localhost');
    expect(notice).not.toContain('15m');
  });

  describe('getJwtExpiresIn', () => {
    it('usa 15m si falta', () => {
      expect(getJwtExpiresIn({})).toBe(DEFAULT_JWT_EXPIRES_IN);
      expect(DEFAULT_JWT_EXPIRES_IN).toBe('15m');
    });
    it('respeta un valor válido', () => {
      expect(getJwtExpiresIn({ JWT_EXPIRES_IN: '2h' })).toBe('2h');
    });
    it('un formato inválido vuelve a 15m', () => {
      expect(getJwtExpiresIn({ JWT_EXPIRES_IN: 'para siempre' })).toBe('15m');
    });
  });
});
