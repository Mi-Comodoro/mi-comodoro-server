export type MailKind = 'beta_invitation';

export type MailResult = 'sent' | 'failed' | 'skipped';

export interface MailMessage {
  /** Tipo de correo: es lo único que se registra en los logs junto con el destinatario enmascarado. */
  kind: MailKind;
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** Puerto de salida de correo. Nunca lanza: informa el resultado para que quien lo use decida. */
export interface MailSender {
  send(message: MailMessage): Promise<MailResult>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');
