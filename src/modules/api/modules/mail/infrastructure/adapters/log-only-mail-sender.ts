import { Injectable } from '@nestjs/common';

import { LoggerProviderService } from '@/core/providers';

import { maskEmail } from '../../application/mask-email';
import type { MailMessage, MailResult, MailSender } from '../../domain/mail-sender.port';

/** No envía nada: solo deja constancia del tipo de correo y del destinatario enmascarado. */
@Injectable()
export class LogOnlyMailSender implements MailSender {
  private readonly context = LogOnlyMailSender.name;

  constructor(private readonly logger: LoggerProviderService) {}

  send(message: MailMessage): Promise<MailResult> {
    this.logger.info(
      this.context,
      `Correo ${message.kind} no enviado (MAIL_ENABLED apagado) para ${maskEmail(message.to)}`,
    );
    return Promise.resolve('skipped');
  }
}
