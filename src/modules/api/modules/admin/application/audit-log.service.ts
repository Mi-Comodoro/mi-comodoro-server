import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Not, Repository } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';
import { UserEntity } from '@/modules/api/modules/users/infrastructure/database/user.entity';

import { AuditLogEntity } from '../infrastructure/database/entities/audit-log.entity';
import { AuditLogQueryDto, CreateAuditLogDto } from '../infrastructure/dto/audit-log.dto';

export const AUDIT_ANONYMIZE_AFTER_MONTHS = 12;
// Claves de before/after con correo o texto libre; el resto son roles, estados, fechas e ids.
export const AUDIT_PERSONAL_KEYS = "'{email,title,value}'::text[]";

@Injectable()
export class AuditLogService {
  private readonly context = AuditLogService.name;

  constructor(
    @InjectRepository(AuditLogEntity)
    private readonly repo: Repository<AuditLogEntity>,
    private readonly logger: LoggerProviderService,
  ) {}

  async log(dto: CreateAuditLogDto): Promise<void> {
    try {
      const entity = this.repo.create({
        adminId: dto.adminId,
        adminHandle: dto.adminHandle,
        action: dto.action,
        targetId: dto.targetId ?? null,
        targetType: dto.targetType ?? null,
        before: dto.before ?? null,
        after: dto.after ?? null,
        ip: dto.ip ?? null,
      });
      await this.repo.save(entity);
    } catch (err) {
      this.logger.error(this.context, `Failed to write audit log: ${String(err)}`);
    }
  }

  async findAll(query: AuditLogQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);

    const qb = this.repo.createQueryBuilder('al').orderBy('al.createdAt', 'DESC');

    if (query.action) {
      qb.andWhere('al.action = :action', { action: query.action });
    }
    if (query.targetType) {
      qb.andWhere('al.targetType = :targetType', { targetType: query.targetType });
    }
    if (query.userId) {
      qb.andWhere('(al.adminId = :userId OR al.targetId = :userId)', { userId: query.userId });
    }
    if (query.from) {
      qb.andWhere('al.createdAt >= :from', { from: new Date(query.from) });
    }
    if (query.to) {
      qb.andWhere('al.createdAt <= :to', { to: new Date(query.to) });
    }

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data: await this.withVisibleNames(data), total, page, limit };
  }

  /** Pasado el plazo solo queda el id del administrador: sin correo ni IP. */
  async anonymizeExpired(now = new Date()): Promise<number> {
    const before = new Date(now);
    before.setMonth(before.getMonth() - AUDIT_ANONYMIZE_AFTER_MONTHS);
    const { affected } = await this.repo.update(
      { createdAt: LessThan(before), adminHandle: Not('') },
      { adminHandle: '', ip: null },
    );
    await this.repo.query(
      `UPDATE audit_logs
          SET before = before - ${AUDIT_PERSONAL_KEYS}, after = after - ${AUDIT_PERSONAL_KEYS}
        WHERE created_at < $1`,
      [before],
    );
    return affected ?? 0;
  }

  // El nombre de una fila anonimizada se resuelve al consultar y no se vuelve a guardar.
  private async withVisibleNames(rows: AuditLogEntity[]): Promise<AuditLogEntity[]> {
    const ids = [...new Set(rows.filter((r) => r.adminHandle === '').map((r) => r.adminId))];
    if (!ids.length) return rows;

    const users = await this.repo.manager.find(UserEntity, {
      select: { id: true, email: true },
      where: { id: In(ids) },
    });
    const emails = new Map(users.map((u) => [u.id, u.email]));

    return rows.map((r) =>
      r.adminHandle === ''
        ? { ...r, adminHandle: emails.get(r.adminId) ?? `Administrador eliminado (${r.adminId})` }
        : r,
    );
  }
}
