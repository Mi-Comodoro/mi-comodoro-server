import { once } from 'node:events';

import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { AdminGuard } from '@/common/guards/admin.guard';
import { LoggerProviderService } from '@/core/providers';

import { AdminExportService } from '../../application/admin-export.service';
import { AuditRead } from '../decorators/audit.decorator';
import { ExportMetricsQueryDto, ExportUsersQueryDto } from '../dto/admin-export.dto';

const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

@ApiTags('admin')
@ApiBearerAuth('bearerAuth')
@UseGuards(AuthGuard('jwt'), AdminGuard)
@Controller('admin/export')
export class AdminExportController {
  private readonly context = AdminExportController.name;

  constructor(
    private readonly logger: LoggerProviderService,
    private readonly adminExportService: AdminExportService,
  ) {}

  @Get('users')
  @AuditRead()
  @ApiOperation({ summary: 'Exportar usuarios en CSV (respeta búsqueda, rol y estado)' })
  @ApiOkResponse({ description: 'Archivo CSV (text/csv; charset=utf-8) con BOM' })
  @ApiBadRequestResponse({ description: 'La exportación supera el máximo de filas' })
  @ApiForbiddenResponse({ description: 'Requiere rol admin' })
  async exportUsers(@Query() query: ExportUsersQueryDto, @Res() res: Response): Promise<void> {
    this.logger.info(this.context, 'Admin exportando usuarios en CSV');
    const { stream } = await this.adminExportService.exportUsers(query);

    this.setCsvHeaders(res, 'usuarios');
    for await (const chunk of stream) {
      if (!res.write(chunk)) await once(res, 'drain');
    }
    res.end();
  }

  @Get('metrics')
  @AuditRead()
  @ApiOperation({ summary: 'Exportar las métricas del dashboard admin en CSV' })
  @ApiOkResponse({ description: 'Archivo CSV (text/csv; charset=utf-8) con BOM' })
  @ApiForbiddenResponse({ description: 'Requiere rol admin' })
  async exportMetrics(@Query() query: ExportMetricsQueryDto, @Res() res: Response): Promise<void> {
    this.logger.info(this.context, 'Admin exportando métricas en CSV');
    const csv = await this.adminExportService.exportMetrics(query.period ?? '30d');

    this.setCsvHeaders(res, 'metricas');
    res.send(csv);
  }

  private setCsvHeaders(res: Response, name: string) {
    const date = new Date().toISOString().slice(0, 10);
    res.status(200);
    res.setHeader('Content-Type', CSV_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${name}-${date}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
  }
}
