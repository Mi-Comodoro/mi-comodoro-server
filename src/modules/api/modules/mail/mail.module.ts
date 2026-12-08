import { Module } from '@nestjs/common';

import { LoggerProviderService } from '@/core/providers';

import { MAIL_SENDER } from './domain/mail-sender.port';
import { LogOnlyMailSender } from './infrastructure/adapters/log-only-mail-sender';
import { ResendMailSender } from './infrastructure/adapters/resend-mail-sender';
import { getMailConfig } from './mail.config';

/** Con MAIL_ENABLED=true usa Resend; en cualquier otro caso solo registra (no envía nada). */
@Module({
  providers: [
    LoggerProviderService,
    LogOnlyMailSender,
    {
      provide: MAIL_SENDER,
      inject: [LoggerProviderService, LogOnlyMailSender],
      useFactory: (logger: LoggerProviderService, logOnly: LogOnlyMailSender) => {
        const config = getMailConfig();
        return config.enabled ? new ResendMailSender(config, logger) : logOnly;
      },
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
