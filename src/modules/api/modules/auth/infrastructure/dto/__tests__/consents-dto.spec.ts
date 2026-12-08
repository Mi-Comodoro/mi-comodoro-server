import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { GoogleSignInBodyDataDto } from '../signin.dto';
import { SignUpDto } from '../signup.dto';

const base = {
  email: 'user@email.com',
  password: 'StrongPassword123!',
  name: 'Ana Prueba',
};
const accepted = {
  acceptedDataProcessing: true,
  dataProcessingVersion: '2.0',
  acceptedAdultAndTerms: true,
  adultAndTermsVersion: '1.0',
};

const messagesOf = async <T extends object>(cls: new () => T, plain: object) => {
  const instance = plainToInstance(cls, plain, { enableImplicitConversion: true });
  const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
};

describe('DTO de registro: aceptaciones', () => {
  it('SignUpDto es válido con las dos casillas en true y sus versiones', async () => {
    expect(await messagesOf(SignUpDto, { ...base, ...accepted })).toEqual([]);
  });

  it('SignUpDto las exige, con mensajes en español', async () => {
    const messages = await messagesOf(SignUpDto, base);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Debes autorizar el tratamiento de tus datos personales según la política de privacidad para crear tu cuenta.',
        'Debes confirmar que eres mayor de edad y aceptar los términos de la prueba cerrada para crear tu cuenta.',
        'Debes enviar la versión de la política de privacidad que viste.',
        'Debes enviar la versión de los términos que viste.',
      ]),
    );
  });

  it('SignUpDto rechaza false y también el texto "false" (no se convierte a true)', async () => {
    expect(
      await messagesOf(SignUpDto, { ...base, ...accepted, acceptedDataProcessing: false }),
    ).not.toEqual([]);
    expect(
      await messagesOf(SignUpDto, { ...base, ...accepted, acceptedAdultAndTerms: 'false' }),
    ).not.toEqual([]);
  });

  it('el DTO de Google no las exige (un usuario existente inicia sesión sin ellas)', async () => {
    expect(await messagesOf(GoogleSignInBodyDataDto, { idToken: 't', name: 'Ana' })).toEqual([]);
    expect(
      await messagesOf(GoogleSignInBodyDataDto, { idToken: 't', name: 'Ana', ...accepted }),
    ).toEqual([]);
  });
});

describe('DTO de registro con CONSENTS_REQUIRED=false', () => {
  const original = process.env.CONSENTS_REQUIRED;
  beforeEach(() => {
    process.env.CONSENTS_REQUIRED = 'false';
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CONSENTS_REQUIRED;
    else process.env.CONSENTS_REQUIRED = original;
  });

  it('SignUpDto no exige los campos (los valida el servicio si llegan)', async () => {
    expect(await messagesOf(SignUpDto, base)).toEqual([]);
    expect(await messagesOf(SignUpDto, { ...base, ...accepted })).toEqual([]);
  });

  it('acceptedAt sigue prohibido', async () => {
    expect(await messagesOf(SignUpDto, { ...base, acceptedAt: '2001-01-01' })).toEqual([
      'property acceptedAt should not exist',
    ]);
  });
});
