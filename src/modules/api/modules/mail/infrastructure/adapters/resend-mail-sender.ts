import type { LoggerProviderService } from '@/core/providers';

import { maskEmail } from '../../application/mask-email';
import type { MailMessage, MailResult, MailSender } from '../../domain/mail-sender.port';
import type { MailConfig } from '../../mail.config';

export const RESEND_URL = 'https://api.resend.com/emails';
export const RESEND_TIMEOUT_MS = 10_000;

/**
 * Envía con la API REST de Resend usando fetch nativo (sin dependencias). Nunca lanza, y nunca registra la
 * clave, el cuerpo ni el token: ante un error solo deja el código HTTP o el tipo de fallo.
 */
export class ResendMailSender implements MailSender {
  private readonly context = 'ResendMailSender';

  constructor(
    private readonly config: Pick<MailConfig, 'apiKey' | 'from' | 'fromName' | 'replyTo'>,
    private readonly logger: LoggerProviderService,
  ) {}

  async send(message: MailMessage): Promise<MailResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RESEND_TIMEOUT_MS);
    try {
      const response = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${this.config.fromName} <${this.config.from}>`,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(this.config.replyTo ? { reply_to: this.config.replyTo } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn(
          this.context,
          `Correo ${message.kind} para ${maskEmail(message.to)} rechazado por el proveedor (HTTP ${response.status})`,
        );
        return 'failed';
      }
      this.logger.info(this.context, `Correo ${message.kind} enviado a ${maskEmail(message.to)}`);
      return 'sent';
    } catch (error) {
      const reason =
        error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
          ? 'tiempo agotado'
          : 'sin conexión';
      this.logger.warn(
        this.context,
        `Correo ${message.kind} para ${maskEmail(message.to)} no se pudo enviar (${reason})`,
      );
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  }
}
