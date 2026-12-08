import { LoggerProviderService } from '@/core/providers';

import {
  CONSENT_MESSAGES,
  DEFAULT_ADULT_AND_TERMS_VERSION,
  DEFAULT_DATA_PROCESSING_VERSION,
  getAppEnvironment,
  isConsentsRequired,
} from '../../../consents.constants';
import {
  ConsentsRequiredException,
  ConsentVersionOutdatedException,
} from '../../../domain/consents-required.exception';
import { SignupConsentsService } from '../signup-consents.service';

const valid = {
  acceptedDataProcessing: true,
  dataProcessingVersion: DEFAULT_DATA_PROCESSING_VERSION,
  acceptedAdultAndTerms: true,
  adultAndTermsVersion: DEFAULT_ADULT_AND_TERMS_VERSION,
};

describe('SignupConsentsService', () => {
  const repository = { saveMany: jest.fn() };
  const logger = { info: jest.fn() } as unknown as LoggerProviderService;
  let service: SignupConsentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    repository.saveMany.mockImplementation(async (rows) =>
      rows.map((row: object, i: number) => ({ id: `c-${i}`, acceptedAt: new Date(), ...row })),
    );
    service = new SignupConsentsService(repository, logger);
  });

  describe('assertAccepted', () => {
    it('acepta las dos casillas con las versiones vigentes', () => {
      expect(() => service.assertAccepted(valid)).not.toThrow();
    });

    it.each([
      ['sin nada', {}],
      ['con las casillas en false', { ...valid, acceptedDataProcessing: false }],
      ['con la casilla de edad en false', { ...valid, acceptedAdultAndTerms: false }],
      ['con "true" como texto', { ...valid, acceptedDataProcessing: 'true' as unknown as boolean }],
      ['con 1 en lugar de true', { ...valid, acceptedAdultAndTerms: 1 as unknown as boolean }],
    ])('rechaza %s', (_name, input) => {
      expect(() => service.assertAccepted(input)).toThrow(ConsentsRequiredException);
    });

    it('nombra en español cada casilla que falta', () => {
      expect(() => service.assertAccepted({})).toThrow(
        `${CONSENT_MESSAGES.dataProcessingRequired} ${CONSENT_MESSAGES.adultAndTermsRequired}`,
      );
      expect(() => service.assertAccepted({ ...valid, acceptedAdultAndTerms: false })).toThrow(
        CONSENT_MESSAGES.adultAndTermsRequired,
      );
    });

    it('rechaza con 400 una versión que no es la vigente y pide recargar', () => {
      const attempt = () => service.assertAccepted({ ...valid, dataProcessingVersion: '1.0' });
      expect(attempt).toThrow(ConsentVersionOutdatedException);
      expect(attempt).toThrow(CONSENT_MESSAGES.dataProcessingOutdated);
      expect(CONSENT_MESSAGES.dataProcessingOutdated).toContain('Recarga');
    });

    it('rechaza una versión ausente o la de los términos desactualizada', () => {
      expect(() => service.assertAccepted({ ...valid, dataProcessingVersion: undefined })).toThrow(
        ConsentVersionOutdatedException,
      );
      expect(() => service.assertAccepted({ ...valid, adultAndTermsVersion: '0.9' })).toThrow(
        CONSENT_MESSAGES.adultAndTermsOutdated,
      );
    });

    it('las casillas faltantes se reportan antes que las versiones', () => {
      expect(() =>
        service.assertAccepted({
          ...valid,
          acceptedDataProcessing: false,
          adultAndTermsVersion: 'x',
        }),
      ).toThrow(ConsentsRequiredException);
    });

    it('los errores son 400', () => {
      expect(new ConsentsRequiredException('x').getStatus()).toBe(400);
      expect(new ConsentVersionOutdatedException('x').getStatus()).toBe(400);
    });
  });

  describe('record', () => {
    it('guarda UNA fila por aceptación, con la versión vigente, el momento, la IP y el agente', async () => {
      await service.record('u-1', 'signup_email', { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' });

      const rows = repository.saveMany.mock.calls[0][0];
      expect(rows).toHaveLength(2);
      expect(rows).toEqual([
        {
          userId: 'u-1',
          consentType: 'data_processing',
          version: DEFAULT_DATA_PROCESSING_VERSION,
          moment: 'signup_email',
          environment: getAppEnvironment(),
          ip: '203.0.113.9',
          userAgent: 'Mozilla/5.0',
        },
        {
          userId: 'u-1',
          consentType: 'adult_and_terms',
          version: DEFAULT_ADULT_AND_TERMS_VERSION,
          moment: 'signup_email',
          environment: getAppEnvironment(),
          ip: '203.0.113.9',
          userAgent: 'Mozilla/5.0',
        },
      ]);
    });

    it('nunca envía la fecha: la pone el servidor (la base de datos)', async () => {
      await service.record('u-1', 'signup_google');
      for (const row of repository.saveMany.mock.calls[0][0]) {
        expect(row).not.toHaveProperty('acceptedAt');
        expect(row.moment).toBe('signup_google');
      }
    });

    it('recorta IP y agente a la longitud de la columna y tolera que falten', async () => {
      await service.record('u-1', 'signup_email', {
        ip: 'i'.repeat(100),
        userAgent: 'u'.repeat(400),
      });
      const [first] = repository.saveMany.mock.calls[0][0];
      expect(first.ip).toHaveLength(64);
      expect(first.userAgent).toHaveLength(255);

      repository.saveMany.mockClear();
      await service.record('u-2', 'signup_email', {});
      expect(repository.saveMany.mock.calls[0][0][0]).toMatchObject({ ip: null, userAgent: null });
    });

    it('no escribe la IP ni el agente en los logs', async () => {
      await service.record('u-1', 'signup_email', { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' });
      const logged = (logger.info as jest.Mock).mock.calls.map((c) => c.join(' ')).join(' ');
      expect(logged).not.toContain('203.0.113.9');
      expect(logged).not.toContain('Mozilla');
    });
  });
});

describe('SignupConsentsService con CONSENTS_REQUIRED', () => {
  const original = process.env.CONSENTS_REQUIRED;
  const service = new SignupConsentsService({ saveMany: jest.fn() }, {
    info: jest.fn(),
  } as unknown as LoggerProviderService);

  afterEach(() => {
    if (original === undefined) delete process.env.CONSENTS_REQUIRED;
    else process.env.CONSENTS_REQUIRED = original;
  });

  it.each([undefined, '', 'true', 'TRUE', '1', 'cualquier cosa'])(
    'encendido por defecto (valor %p): sin campos se rechaza',
    (value) => {
      if (value === undefined) delete process.env.CONSENTS_REQUIRED;
      else process.env.CONSENTS_REQUIRED = value;
      expect(isConsentsRequired()).toBe(true);
      expect(() => service.assertAccepted({})).toThrow(ConsentsRequiredException);
    },
  );

  it('encendido: con todo válido devuelve true', () => {
    delete process.env.CONSENTS_REQUIRED;
    expect(service.assertAccepted(valid)).toBe(true);
  });

  describe('apagado (false)', () => {
    beforeEach(() => {
      process.env.CONSENTS_REQUIRED = ' False ';
    });

    it('sin ningún campo deja pasar y no hay nada que guardar', () => {
      expect(isConsentsRequired()).toBe(false);
      expect(service.assertAccepted({})).toBe(false);
    });

    it('con todo válido devuelve true para que se guarde', () => {
      expect(service.assertAccepted(valid)).toBe(true);
    });

    it('si llega un valor inválido se rechaza igual', () => {
      expect(() => service.assertAccepted({ ...valid, acceptedDataProcessing: false })).toThrow(
        ConsentsRequiredException,
      );
      expect(() => service.assertAccepted({ ...valid, dataProcessingVersion: '1.0' })).toThrow(
        ConsentVersionOutdatedException,
      );
    });

    it('si llega solo una parte se rechaza (no se guarda una aceptación a medias)', () => {
      expect(() => service.assertAccepted({ acceptedDataProcessing: true })).toThrow(
        ConsentsRequiredException,
      );
      expect(() =>
        service.assertAccepted({ dataProcessingVersion: '2.0' as unknown as string }),
      ).toThrow(ConsentsRequiredException);
    });

    it('una versión que no es texto da 400 y no un error interno', () => {
      expect(() =>
        service.assertAccepted({ ...valid, adultAndTermsVersion: 5 as unknown as string }),
      ).toThrow(ConsentVersionOutdatedException);
    });
  });
});
