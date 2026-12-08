import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { subDays } from 'date-fns';
import { IsNull, MoreThan, Repository } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';
import { RefreshTokenEntity } from '@/modules/api/modules/auth/infrastructure/database/entities/refresh-token.entity';
import { BudgetEntity } from '@/modules/api/modules/budgets/infrastructure/database/entities/budget.entity';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserProfileEntity } from '@/modules/api/modules/user-profile/infrastructure/database/entities/user-profile.entity';
import { UserRole } from '@/modules/api/modules/users/domain/user-role.enum';
import { UserEntity } from '@/modules/api/modules/users/infrastructure/database/user.entity';

import type {
  AdminStatsDto,
  AdminUserDetailDto,
  PaginationDto,
  UpdateUserAdminDto,
} from '../infrastructure/dto/admin.dto';
import { AuditLogService } from './audit-log.service';

@Injectable()
export class AdminUsersService {
  private readonly context: string = AdminUsersService.name;

  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(UserProfileEntity)
    private readonly profileRepo: Repository<UserProfileEntity>,
    @InjectRepository(BudgetEntity)
    private readonly budgetRepo: Repository<BudgetEntity>,
    @InjectRepository(TransactionEntity)
    private readonly transactionRepo: Repository<TransactionEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokenRepo: Repository<RefreshTokenEntity>,
    private readonly logger: LoggerProviderService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async findAll(dto: PaginationDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    this.logger.info(this.context, `Listing users — page ${page}, limit ${limit}`);

    const [rows, total] = await this.userRepo.findAndCount({
      where: { nulledAt: IsNull() },
      relations: { userProfile: true },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const users = rows.map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.userProfile?.displayName ?? u.userProfile?.name ?? '',
      role: u.role,
      createdAt: u.createdAt,
      isActive: u.userProfile?.isActive ?? false,
    }));

    return {
      users,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findById(id: string): Promise<AdminUserDetailDto> {
    this.logger.info(this.context, `Getting user ${id}`);
    const user = await this.userRepo.findOne({
      where: { id, nulledAt: IsNull() },
      relations: { userProfile: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    return this.toDetail(user);
  }

  /** Lista explícita de campos: lo que no se nombra aquí nunca sale en la respuesta */
  private toDetail(user: UserEntity): AdminUserDetailDto {
    const profile = user.userProfile;
    return {
      id: user.id,
      email: user.email,
      displayName: profile?.displayName ?? profile?.name ?? '',
      name: profile?.name ?? '',
      role: user.role,
      accountType: profile?.accountType,
      isActive: profile?.isActive ?? false,
      country: profile?.country ?? null,
      phone: profile?.phone ?? null,
      createdAt: user.createdAt,
    };
  }

  async update(
    id: string,
    dto: UpdateUserAdminDto,
    adminId: string,
    adminHandle: string,
    ip?: string | null,
    adminRole?: string,
  ) {
    this.logger.info(this.context, `Updating user ${id}`);
    const user = await this.userRepo.findOne({
      where: { id, nulledAt: IsNull() },
      relations: { userProfile: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.assertCanManage(adminRole, user.role, dto.role);

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};

    if (dto.role !== undefined) {
      before.role = user.role;
      after.role = dto.role;
      await this.userRepo.update(id, { role: dto.role });
      await this.invalidateSessions(id);
    }

    if (dto.isActive !== undefined && user.userProfile) {
      before.isActive = user.userProfile.isActive;
      after.isActive = dto.isActive;
      await this.profileRepo.update(user.userProfile.id, { isActive: dto.isActive });
      if (!dto.isActive) await this.invalidateSessions(id);
    }

    if (Object.keys(after).length > 0) {
      await this.auditLogService.log({
        adminId,
        adminHandle,
        action: dto.role !== undefined ? 'USER_ROLE_CHANGED' : 'PLAN_CHANGED',
        targetId: id,
        targetType: 'user',
        before,
        after,
        ip: ip ?? null,
      });
    }

    return this.findById(id);
  }

  async softDelete(
    id: string,
    adminId: string,
    adminHandle: string,
    ip?: string | null,
    adminRole?: string,
  ): Promise<void> {
    this.logger.info(this.context, `Soft deleting user ${id}`);
    const user = await this.userRepo.findOne({ where: { id, nulledAt: IsNull() } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.assertCanManage(adminRole, user.role);
    await this.userRepo.update(id, { nulledAt: new Date() });
    await this.invalidateSessions(id);
    await this.auditLogService.log({
      adminId,
      adminHandle,
      action: 'USER_DELETED',
      targetId: id,
      targetType: 'user',
      before: { role: user.role },
      after: { nulledAt: new Date().toISOString() },
      ip: ip ?? null,
    });
  }

  /** Los tokens ya emitidos dejan de valer: el rol o el estado de la cuenta cambió */
  private async invalidateSessions(userId: string) {
    await this.userRepo.increment({ id: userId }, 'tokenVersion', 1);
    await this.refreshTokenRepo.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /** Solo un super_admin otorga ese rol o modifica y elimina a quien lo tiene */
  private assertCanManage(actorRole: string | undefined, targetRole: string, newRole?: string) {
    const touchesSuperAdmin =
      targetRole === UserRole.SUPER_ADMIN || newRole === UserRole.SUPER_ADMIN;
    if (touchesSuperAdmin && actorRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Solo un super administrador puede hacer este cambio.');
    }
  }

  async getStats(): Promise<AdminStatsDto> {
    this.logger.info(this.context, 'Getting admin stats');
    const now = new Date();
    const [
      totalUsers,
      activeUsers,
      totalBudgets,
      totalTransactions,
      newUsersLast30Days,
      newUsersLast7Days,
    ] = await Promise.all([
      this.userRepo.count({ where: { nulledAt: IsNull() } }),
      this.userRepo
        .createQueryBuilder('u')
        .innerJoin('budgets', 'b', 'b.owner_id = u.id AND b.nulled_at IS NULL')
        .where('u.nulled_at IS NULL')
        .getCount(),
      this.budgetRepo.count(),
      this.transactionRepo.count({ where: { nulledAt: IsNull() } }),
      this.userRepo.count({ where: { nulledAt: IsNull(), createdAt: MoreThan(subDays(now, 30)) } }),
      this.userRepo.count({ where: { nulledAt: IsNull(), createdAt: MoreThan(subDays(now, 7)) } }),
    ]);
    return {
      totalUsers,
      activeUsers,
      totalBudgets,
      totalTransactions,
      newUsersLast30Days,
      newUsersLast7Days,
    };
  }
}
