import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';

import { buildCsv, buildCsvRow, CSV_BOM } from '@/common/utils/csv.utils';
import { LoggerProviderService } from '@/core/providers';
import { UserEntity } from '@/modules/api/modules/users/infrastructure/database/user.entity';

import type { ExportUsersQueryDto } from '../infrastructure/dto/admin-export.dto';
import { AdminMetricsService } from './admin-metrics.service';

/** Tope de filas por exportación: por encima hay que acotar con filtros */
export const MAX_EXPORT_ROWS = 50_000;
const BATCH_SIZE = 1_000;

const USERS_HEADERS = [
  'ID',
  'Nombre',
  'Usuario',
  'Correo',
  'Rol',
  'Plan',
  'Estado',
  'Fecha de alta',
];

const ROLE_LABELS: Record<string, string> = {
  user: 'Usuario',
  admin: 'Administrador',
  super_admin: 'Super administrador',
};

type Period = '30d' | '90d' | '12m';

export interface UsersCsvExport {
  rowCount: number;
  stream: AsyncGenerator<string>;
}

@Injectable()
export class AdminExportService {
  private readonly context = AdminExportService.name;

  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly metricsService: AdminMetricsService,
    private readonly logger: LoggerProviderService,
  ) {}

  /**
   * Prepara la exportación de usuarios: valida el tope antes de entregar nada (la auditoría la hace
   * el interceptor con @AuditRead()). Devuelve el generador que emite el CSV por lotes.
   */
  async exportUsers(filters: ExportUsersQueryDto): Promise<UsersCsvExport> {
    const rowCount = await this.buildUsersQuery(filters).getCount();
    if (rowCount > MAX_EXPORT_ROWS) {
      throw new BadRequestException(
        `La exportación supera el máximo de ${MAX_EXPORT_ROWS} filas. Aplica filtros para reducirla.`,
      );
    }

    this.logger.info(this.context, `Exportación de usuarios en CSV — ${rowCount} filas`);

    return { rowCount, stream: this.streamUsers(filters, rowCount) };
  }

  async exportMetrics(period: Period): Promise<string> {
    const [summary, growth] = await Promise.all([
      this.metricsService.getSummary(),
      this.metricsService.getUserGrowth(period),
    ]);

    const rows: (string | number)[][] = [
      ['Resumen', 'Usuarios totales', 'Actual', summary.totalUsers, summary.deltas.totalUsers],
      [
        'Resumen',
        'Usuarios activos este mes',
        'Actual',
        summary.activeThisMonth,
        summary.deltas.activeThisMonth,
      ],
      ['Resumen', 'Usuarios en prueba', 'Actual', summary.trialUsers, summary.deltas.trialUsers],
      ['Resumen', 'Usuarios de pago', 'Actual', summary.payingUsers, summary.deltas.payingUsers],
      ['Resumen', 'Conversión a pago (%)', 'Actual', summary.conversionRate, ''],
      ['Resumen', 'Presupuestos activos', 'Actual', summary.activeBudgets, ''],
    ];

    const section = `Crecimiento (${period})`;
    rows.push([section, 'Total de nuevos usuarios', 'Período', growth.summary.total, '']);
    rows.push([
      section,
      'Crecimiento vs período anterior (%)',
      'Período',
      growth.summary.growthRate,
      '',
    ]);
    for (const point of growth.data) {
      rows.push([section, 'Nuevos usuarios', point.date.slice(0, 10), point.newUsers, '']);
      rows.push([section, 'Usuarios acumulados', point.date.slice(0, 10), point.cumulative, '']);
    }

    this.logger.info(this.context, `Exportación de métricas en CSV — período ${period}`);

    return buildCsv(['Sección', 'Métrica', 'Período', 'Valor', 'Variación vs mes anterior'], rows);
  }

  private buildUsersQuery(filters: ExportUsersQueryDto): SelectQueryBuilder<UserEntity> {
    const qb = this.userRepo
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.userProfile', 'p')
      .where('u.nulledAt IS NULL');

    const search = filters.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(
        '(u.email ILIKE :like OR u.handle ILIKE :like OR p.displayName ILIKE :like OR p.name ILIKE :like)',
        { like },
      );
    }
    if (filters.role) qb.andWhere('u.role = :role', { role: filters.role });
    if (filters.status === 'active') qb.andWhere('p.isActive = true');
    if (filters.status === 'inactive') qb.andWhere('(p.isActive = false OR p.id IS NULL)');

    return qb;
  }

  /** Lee por lotes para no cargar todos los usuarios en memoria */
  private async *streamUsers(filters: ExportUsersQueryDto, total: number): AsyncGenerator<string> {
    yield CSV_BOM + buildCsvRow(USERS_HEADERS);

    for (let offset = 0; offset < total; offset += BATCH_SIZE) {
      const batch = await this.buildUsersQuery(filters)
        .orderBy('u.createdAt', 'DESC')
        .addOrderBy('u.id', 'DESC')
        .skip(offset)
        .take(BATCH_SIZE)
        .getMany();
      if (batch.length === 0) return;

      yield batch
        .map((u) =>
          buildCsvRow([
            u.id,
            u.userProfile?.displayName ?? u.userProfile?.name ?? '',
            u.handle ?? '',
            u.email,
            ROLE_LABELS[u.role] ?? u.role,
            u.userProfile?.accountType ?? '',
            u.userProfile?.isActive ? 'Activo' : 'Inactivo',
            u.createdAt,
          ]),
        )
        .join('');
    }
  }
}
