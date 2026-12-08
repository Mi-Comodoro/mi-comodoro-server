import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { LoggerProviderService } from '@/core/providers';

import { AuditLogService } from './audit-log.service';

@Injectable()
export class AuditLogRetentionCron {
  private readonly context = AuditLogRetentionCron.name;

  constructor(
    private readonly service: AuditLogService,
    private readonly logger: LoggerProviderService,
  ) {}

  @Cron('30 4 * * *')
  async run(): Promise<void> {
    try {
      const count = await this.service.anonymizeExpired();
      if (count) this.logger.info(this.context, `${count} registros de auditoría anonimizados`);
    } catch (error) {
      this.logger.error(this.context, 'Falló la anonimización de la auditoría', String(error));
    }
  }
}
