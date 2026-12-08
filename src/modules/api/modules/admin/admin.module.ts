import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';
import { RefreshTokenEntity } from '@/modules/api/modules/auth/infrastructure/database/entities/refresh-token.entity';
import { BudgetEntity } from '@/modules/api/modules/budgets/infrastructure/database/entities/budget.entity';
import { NotificationsModule } from '@/modules/api/modules/notifications/notifications.module';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserProfileEntity } from '@/modules/api/modules/user-profile/infrastructure/database/entities/user-profile.entity';
import { UserEntity } from '@/modules/api/modules/users/infrastructure/database/user.entity';

import { AdminAnnouncementsService } from './application/admin-announcements.service';
import { AdminExportService } from './application/admin-export.service';
import { AdminMetricsService } from './application/admin-metrics.service';
import { AdminUsersService } from './application/admin-users.service';
import { AuditLogService } from './application/audit-log.service';
import { AuditLogRetentionCron } from './application/audit-log-retention.cron';
import { AdminAnnouncementsController } from './infrastructure/controller/admin-announcements.controller';
import { AdminConfigController } from './infrastructure/controller/admin-config.controller';
import { AdminExportController } from './infrastructure/controller/admin-export.controller';
import { AdminMetricsController } from './infrastructure/controller/admin-metrics.controller';
import { AdminUsersController } from './infrastructure/controller/admin-users.controller';
import { AuditLogController } from './infrastructure/controller/audit-log.controller';
import { AnnouncementEntity } from './infrastructure/database/entities/announcement.entity';
import { AuditLogEntity } from './infrastructure/database/entities/audit-log.entity';
import { AdminAuditInterceptor } from './infrastructure/interceptors/admin-audit.interceptor';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      UserProfileEntity,
      RefreshTokenEntity,
      BudgetEntity,
      TransactionEntity,
      AnnouncementEntity,
      AuditLogEntity,
    ]),
    NotificationsModule,
  ],
  providers: [
    AdminUsersService,
    AdminMetricsService,
    AdminExportService,
    AdminAnnouncementsService,
    AuditLogService,
    AuditLogRetentionCron,
    LoggerProviderService,
    { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
  ],
  controllers: [
    AdminUsersController,
    AdminMetricsController,
    AdminExportController,
    AdminConfigController,
    AdminAnnouncementsController,
    AuditLogController,
  ],
})
export class AdminModule {}
