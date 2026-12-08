import { LoggerProviderService } from '@/core/providers';

import {
  CONSENT_MESSAGES,
  getAppEnvironment,
  getConsentConfigError,
  getCurrentConsentVersions,
  getDraftConsentVersions,
} from '../../../consents.constants';
import { ConsentVersionOutdatedException } from '../../../domain/consents-required.exception';
import { ConsentService } from '../consent.service';
import { SignupConsentsService } from '../signup-consents.service';

const KEYS = [
  'CONSENT_DATA_PROCESSING_VERSION',
  'CONSENT_ADULT_TERMS_VERSION',
  'APP_ENVIRONMENT',
  'CONSENTS_REQUIRED',
] as const;

describe('versiones de consentimiento configurables', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() =>
    KEYS.forEach((k) => {
      saved[k] = process.env[k];
      delete process.env[k];
    }),
  );
  afterEach(() =>
    KEYS.forEach((k) => {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }),
  );

  const logger = { info: jest.fn(), warn: jest.fn() } as unknown as LoggerProviderService;
  const repository = {
    saveMany: jest.fn(
      async (rows: object[]) => rows.map((r, i) => ({ id: `${i}`, ...r })) as never,
    ),
  };

  it('sin variables valen 2.0 y 1.0 (comportamiento actual)', () => {
    const defaults = { data_processing: '2.0', adult_and_terms: '1.0' };
    expect(getCurrentConsentVersions({})).toEqual(defaults);
    expect(getCurrentConsentVersions({ CONSENT_DATA_PROCESSING_VERSION: '  ' })).toEqual(defaults);
  });

  it('GET /legal/versions expone las versiones configuradas', () => {
    process.env.CONSENT_DATA_PROCESSING_VERSION = 'borrador-dev';
    process.env.CONSENT_ADULT_TERMS_VERSION = '3.1';
    const service = new ConsentService({} as never, logger);
    expect(service.getVersions()).toMatchObject({
      dataProcessingVersion: 'borrador-dev',
      adultAndTermsVersion: '3.1',
    });
  });

  it('la validación de versión vigente usa los valores personalizados', () => {
    process.env.CONSENT_DATA_PROCESSING_VERSION = 'borrador-dev';
    process.env.CONSENT_ADULT_TERMS_VERSION = 'borrador-dev';
    const service = new SignupConsentsService(repository, logger);
    const base = { acceptedDataProcessing: true, acceptedAdultAndTerms: true };
    expect(
      service.assertAccepted({
        ...base,
        dataProcessingVersion: 'borrador-dev',
        adultAndTermsVersion: 'borrador-dev',
      }),
    ).toBe(true);
    const old = { ...base, dataProcessingVersion: '2.0', adultAndTermsVersion: '1.0' };
    expect(() => service.assertAccepted(old)).toThrow(ConsentVersionOutdatedException);
    expect(() => service.assertAccepted(old)).toThrow(CONSENT_MESSAGES.dataProcessingOutdated);
  });

  it('guarda el entorno en las dos filas y la versión configurada', async () => {
    process.env.CONSENT_DATA_PROCESSING_VERSION = 'borrador-dev';
    process.env.APP_ENVIRONMENT = 'dev';
    const service = new SignupConsentsService(repository, logger);
    await service.record('u-1', 'signup_email');
    const rows = repository.saveMany.mock.calls.at(-1)![0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.environment)).toEqual(['dev', 'dev']);
    expect(rows[0].version).toBe('borrador-dev');
    expect(rows[1].version).toBe('1.0');

    process.env.APP_ENVIRONMENT = 'production';
    await service.record('u-2', 'signup_google');
    const prod = repository.saveMany.mock.calls.at(-1)![0] as Array<Record<string, unknown>>;
    expect(prod.map((r) => r.environment)).toEqual(['production', 'production']);
  });

  describe('getAppEnvironment', () => {
    it.each([
      [{ APP_ENVIRONMENT: 'dev', NODE_ENV: 'production' }, 'dev'],
      [{ APP_ENVIRONMENT: ' PRODUCTION ', NODE_ENV: 'development' }, 'production'],
      [{ NODE_ENV: 'production' }, 'production'],
      [{ NODE_ENV: 'development' }, 'dev'],
      [{ APP_ENVIRONMENT: 'otro', NODE_ENV: 'production' }, 'production'],
      [{}, 'dev'],
    ])('%p -> %s', (env, expected) => {
      expect(getAppEnvironment(env)).toBe(expected);
    });
  });

  describe('fallo de arranque', () => {
    it.each([
      [{ CONSENT_DATA_PROCESSING_VERSION: 'borrador-dev' }, 'CONSENT_DATA_PROCESSING_VERSION'],
      [{ CONSENT_ADULT_TERMS_VERSION: 'Borrador 2' }, 'CONSENT_ADULT_TERMS_VERSION'],
      [{ CONSENT_ADULT_TERMS_VERSION: '  BORRADOR' }, 'CONSENT_ADULT_TERMS_VERSION'],
    ])('en producción rechaza %p', (versions, name) => {
      const error = getConsentConfigError({ APP_ENVIRONMENT: 'production', ...versions });
      expect(error).toContain('No se puede arrancar en producción');
      expect(error).toContain(name);
    });

    it('también rechaza con NODE_ENV=production sin APP_ENVIRONMENT', () => {
      expect(
        getConsentConfigError({
          NODE_ENV: 'production',
          CONSENT_ADULT_TERMS_VERSION: 'borrador-x',
        }),
      ).not.toBeNull();
    });

    it('permite borradores en dev y versiones finales en producción', () => {
      const drafts = {
        CONSENT_DATA_PROCESSING_VERSION: 'borrador-dev',
        CONSENT_ADULT_TERMS_VERSION: 'borrador-dev',
      };
      expect(getConsentConfigError({ APP_ENVIRONMENT: 'dev', ...drafts })).toBeNull();
      expect(getConsentConfigError({ APP_ENVIRONMENT: 'production' })).toBeNull();
      expect(
        getConsentConfigError({
          APP_ENVIRONMENT: 'production',
          CONSENT_DATA_PROCESSING_VERSION: '3.0',
        }),
      ).toBeNull();
      expect(getDraftConsentVersions(drafts)).toHaveLength(2);
    });

    it('en dev con borradores avisa sin datos personales; en otro caso no avisa', () => {
      const warn = logger.warn as jest.Mock;
      warn.mockClear();
      const service = new SignupConsentsService(repository, logger);
      service.onModuleInit();
      expect(warn).not.toHaveBeenCalled();

      process.env.APP_ENVIRONMENT = 'dev';
      process.env.CONSENT_DATA_PROCESSING_VERSION = 'borrador-dev';
      service.onModuleInit();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
