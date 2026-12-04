import * as Joi from 'joi';

import { maskEmail } from '../application/mask-email';
import { renderBetaInvitation } from '../application/templates/beta-invitation.template';
import { LogOnlyMailSender } from '../infrastructure/adapters/log-only-mail-sender';
import {
  RESEND_TIMEOUT_MS,
  RESEND_URL,
  ResendMailSender,
} from '../infrastructure/adapters/resend-mail-sender';
import { buildInviteLink, getMailConfig, mailEnvValidation } from '../mail.config';

const TOKEN = 'tok_secreto-123';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const message = {
  kind: 'beta_invitation' as const,
  to: 'persona@ejemplo.com',
  subject: 'Asunto',
  html: `<a href="https://x.com/?invite=${TOKEN}">x</a>`,
  text: `https://x.com/?invite=${TOKEN}`,
};
const allLogs = () => JSON.stringify([...logger.info.mock.calls, ...logger.warn.mock.calls]);

describe('maskEmail', () => {
  it('enmascara local y dominio', () => {
    expect(maskEmail('ana@ejemplo.com')).toBe('a***@e***.com');
    expect(maskEmail('invalido')).toBe('***');
  });
});

describe('renderBetaInvitation', () => {
  const data = {
    link: `https://app.com/?invite=${TOKEN}`,
    expiresInDays: 14,
    supportEmail: 'ayuda@x.co',
  };

  it('trae asunto aprobado, enlace completo en texto y los días de la configuración', () => {
    const { subject, text } = renderBetaInvitation(data);
    expect(subject).toBe('Tu invitación a Mi Comodoro');
    expect(text).toContain(data.link);
    expect(text).toContain('vence en 14 días');
    expect(text).toContain('Si no pediste acceso, ignora este correo.');
    expect(text).toContain('¿Dudas? Escríbenos a ayuda@x.co');
    expect(renderBetaInvitation({ ...data, expiresInDays: 7 }).text).toContain('vence en 7 días');
  });

  it('el HTML lleva el botón y el enlace en texto plano debajo', () => {
    const { html } = renderBetaInvitation(data);
    expect(html).toContain('Crear mi cuenta');
    expect(html.split(data.link).length - 1).toBeGreaterThanOrEqual(2);
  });

  it('escapa todo dato dinámico en el HTML', () => {
    const { html } = renderBetaInvitation({
      link: 'https://a.com/?x="><script>alert(1)</script>&y=1',
      expiresInDays: 14,
      supportEmail: '<b>soporte</b>@x.co',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>soporte');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;y=1');
  });

  it('sin correo de soporte omite la línea de contacto', () => {
    const { html, text } = renderBetaInvitation({ ...data, supportEmail: null });
    expect(text).not.toContain('Dudas');
    expect(html).not.toContain('Dudas');
  });
});

describe('LogOnlyMailSender', () => {
  beforeEach(() => jest.clearAllMocks());

  it('no envía nada, devuelve skipped y registra solo el tipo y el correo enmascarado', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const result = await new LogOnlyMailSender(logger as never).send(message);
    expect(result).toBe('skipped');
    expect(fetchSpy).not.toHaveBeenCalled();
    const logged = allLogs();
    expect(logged).toContain('beta_invitation');
    expect(logged).toContain('p***@e***.com');
    expect(logged).not.toContain('persona@ejemplo.com');
    expect(logged).not.toContain(TOKEN);
    fetchSpy.mockRestore();
  });
});

describe('ResendMailSender', () => {
  const config = {
    apiKey: 'KEY-SECRETA',
    from: 'no-responder@dominio.test',
    fromName: 'Mi Comodoro',
    replyTo: null,
  };
  const sender = () => new ResendMailSender(config, logger as never);
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    fetchMock.mockRestore();
    jest.useRealTimers();
  });

  it('éxito: POST a Resend con Bearer y devuelve sent', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 } as Response);

    await expect(sender().send(message)).resolves.toBe('sent');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(RESEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer KEY-SECRETA');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      from: 'Mi Comodoro <no-responder@dominio.test>',
      to: ['persona@ejemplo.com'],
    });
    expect(body.reply_to).toBeUndefined();
    expect(allLogs()).not.toContain('KEY-SECRETA');
    expect(allLogs()).not.toContain(TOKEN);
    expect(allLogs()).not.toContain('persona@ejemplo.com');
  });

  it.each([422, 429, 500, 503])(
    'HTTP %i: devuelve failed y registra solo el código',
    async (status) => {
      fetchMock.mockResolvedValue({ ok: false, status } as Response);

      await expect(sender().send(message)).resolves.toBe('failed');

      expect(allLogs()).toContain(`HTTP ${status}`);
      expect(allLogs()).not.toContain('KEY-SECRETA');
      expect(allLogs()).not.toContain(TOKEN);
    },
  );

  it('error de red: failed sin lanzar', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed KEY-SECRETA'));
    await expect(sender().send(message)).resolves.toBe('failed');
    expect(allLogs()).not.toContain('KEY-SECRETA');
  });

  it('tiempo agotado: aborta la petición y devuelve failed', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
        }),
    );

    const promise = sender().send(message);
    await jest.advanceTimersByTimeAsync(RESEND_TIMEOUT_MS + 1);

    await expect(promise).resolves.toBe('failed');
    expect(allLogs()).toContain('tiempo agotado');
  });

  it('con reply-to lo envía', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 } as Response);
    await new ResendMailSender({ ...config, replyTo: 'r@x.co' }, logger as never).send(message);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).reply_to).toBe('r@x.co');
  });
});

describe('configuración de correo', () => {
  const schema = Joi.object(mailEnvValidation).unknown(true);

  it('apagado por defecto y sin exigir nada', () => {
    const { error, value } = schema.validate({});
    expect(error).toBeUndefined();
    expect(value.MAIL_ENABLED).toBe(false);
    expect(getMailConfig({}).enabled).toBe(false);
    expect(getMailConfig({}).from).toBe('');
    expect(getMailConfig({}).fromName).toBe('Mi Comodoro');
  });

  it('con MAIL_ENABLED=true exige clave, remitente y URL de enlaces', () => {
    const missing = schema.validate({ MAIL_ENABLED: 'true' }, { abortEarly: false });
    expect(missing.error?.details.map((d) => d.path[0]).sort()).toEqual([
      'MAIL_FROM',
      'MAIL_LINK_BASE_URL',
      'RESEND_API_KEY',
    ]);
    const ok = schema.validate({
      MAIL_ENABLED: 'true',
      RESEND_API_KEY: 'k',
      MAIL_FROM: 'a@b.co',
      MAIL_LINK_BASE_URL: 'https://app.test',
    });
    expect(ok.error).toBeUndefined();
  });

  it('MAIL_ENABLED=false con variables vacías es válido', () => {
    const result = schema.validate({ MAIL_ENABLED: 'false', MAIL_FROM: '', RESEND_API_KEY: '' });
    expect(result.error).toBeUndefined();
  });

  it('el enlace usa la URL base sin barra final', () => {
    expect(buildInviteLink('https://app.test/', 'a b')).toBe('https://app.test/?invite=a%20b');
  });
});
