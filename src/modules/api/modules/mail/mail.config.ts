import * as Joi from 'joi';

/**
 * Correo saliente (docs/BETA-ACCESS.md). MAIL_ENABLED apagado por defecto: sin él solo se registra que
 * se habría enviado un correo. MAIL_FROM no tiene valor por defecto a propósito: el remitente aún no se decide.
 */
export interface MailConfig {
  enabled: boolean;
  apiKey: string;
  from: string;
  fromName: string;
  replyTo: string | null;
  supportEmail: string | null;
  linkBaseUrl: string;
}

const clean = (value: string | undefined): string => (value ?? '').trim();

export const getMailConfig = (
  env: Record<string, string | undefined> = process.env,
): MailConfig => ({
  enabled: clean(env.MAIL_ENABLED).toLowerCase() === 'true',
  apiKey: clean(env.RESEND_API_KEY),
  from: clean(env.MAIL_FROM),
  fromName: clean(env.MAIL_FROM_NAME) || 'Mi Comodoro',
  replyTo: clean(env.MAIL_REPLY_TO) || null,
  supportEmail: clean(env.MAIL_SUPPORT_EMAIL) || null,
  linkBaseUrl: clean(env.MAIL_LINK_BASE_URL).replace(/\/+$/, ''),
});

/** Mismo enlace que arma el dashboard (`/?invite=<token>`), sobre MAIL_LINK_BASE_URL. */
export const buildInviteLink = (baseUrl: string, token: string): string =>
  `${baseUrl.replace(/\/+$/, '')}/?invite=${encodeURIComponent(token)}`;

const whenEnabled = (schema: Joi.StringSchema) =>
  schema.when('MAIL_ENABLED', {
    is: true,
    then: Joi.required(),
    otherwise: Joi.optional().allow(''),
  });

/** Validación Joi: con el interruptor apagado no se exige nada. */
export const mailEnvValidation = {
  MAIL_ENABLED: Joi.boolean().default(false),
  RESEND_API_KEY: whenEnabled(Joi.string().trim().min(1)),
  MAIL_FROM: whenEnabled(Joi.string().trim().min(1)),
  MAIL_LINK_BASE_URL: whenEnabled(
    Joi.string()
      .trim()
      .uri({ scheme: ['http', 'https'] }),
  ),
  MAIL_FROM_NAME: Joi.string().optional().allow(''),
  MAIL_REPLY_TO: Joi.string().optional().allow(''),
  MAIL_SUPPORT_EMAIL: Joi.string().optional().allow(''),
};
