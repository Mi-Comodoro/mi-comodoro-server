import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, ILike, IsNull, Not, Repository, UpdateResult } from 'typeorm';

import { getErrorMessage } from '@/common/helpers/error.helpers';
import { LoggerProviderService } from '@/core/providers';

import { User } from '../../domain/user.entity';
import { UserRepository } from '../../domain/user.repository';
import { UserSearchResult } from '../../domain/user-search-result';
import { UserEntity } from '../database/user.entity';
import { UserMapper } from '../mapper/users.mapper';

const SEARCH_LIMIT = 20;

/** Los comodines de LIKE que escriba el usuario se toman como texto literal */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class UserRepositoryImpl implements UserRepository {
  private readonly context: string = UserRepositoryImpl.name;
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly logger: LoggerProviderService,
  ) {}
  async findAll(): Promise<User[]> {
    try {
      return await this.userRepository.find();
    } catch (error) {
      this.logger.error(
        this.context,
        'Error al obtener todos los usuarios',
        getErrorMessage(error),
      );
      throw error;
    }
  }

  async findDistinctTimezones(): Promise<string[]> {
    const rows = await this.userRepository
      .createQueryBuilder('u')
      .select('DISTINCT u.timezone', 'timezone')
      .where('u.nulled_at IS NULL')
      // Cuenta desactivada (eliminación pendiente): no recibe cierres ni presupuestos nuevos
      .andWhere('u.deletion_requested_at IS NULL')
      .getRawMany<{ timezone: string | null }>();
    return rows.map((r) => r.timezone ?? 'America/Bogota');
  }

  async findIdsByTimezone(timezone: string): Promise<string[]> {
    const rows = await this.userRepository.find({
      select: { id: true },
      where: { timezone, nulledAt: IsNull(), deletionRequestedAt: IsNull() },
    });
    return rows.map((r) => r.id);
  }

  async save(user: Omit<User, 'userProfile'>, manager?: EntityManager): Promise<User> {
    try {
      const repository = manager ? manager.getRepository(UserEntity) : this.userRepository;
      const userData = repository.create(user);
      return await repository.save(userData);
    } catch (error) {
      this.logger.error(this.context, 'Error creating user', getErrorMessage(error));
      throw error;
    }
  }
  /** Único acceso que trae el hash de la contraseña: lo necesita el login */
  async findByEmail(email: string): Promise<User | null> {
    try {
      return await this.userRepository
        .createQueryBuilder('user')
        .addSelect('user.password')
        .leftJoinAndSelect('user.userProfile', 'userProfile')
        .leftJoinAndSelect('user.finances', 'finances')
        .where('user.email = :email', { email })
        .getOne();
    } catch (error) {
      throw error;
    }
  }
  async findAuthById(id: string): Promise<User | null> {
    try {
      return await this.userRepository.findOne({
        where: {
          id,
        },
        relations: {
          userProfile: true,
          finances: true,
        },
      });
    } catch (error) {
      throw error;
    }
  }
  async findById(id: string): Promise<(Omit<User, 'password'> & { createdAt: Date }) | null> {
    try {
      const user = await this.userRepository.findOne({
        where: {
          id,
        },
        relations: {
          userProfile: true,
          finances: true,
        },
      });
      if (!user) {
        return null;
      }
      return UserMapper.toClient(user);
    } catch (error) {
      throw error;
    }
  }

  async completeOnboarding(userId: string): Promise<UpdateResult> {
    try {
      return await this.userRepository.update(userId, { onboarding: 'COMPLETED' });
    } catch (error) {
      this.logger.error(
        this.context,
        `Error completing onboarding for user ${userId}`,
        getErrorMessage(error),
      );
      throw error;
    }
  }

  async invalidateTokens(userId: string, currentVersion: number): Promise<UpdateResult> {
    try {
      return await this.userRepository.update(userId, { tokenVersion: currentVersion + 1 });
    } catch (error) {
      this.logger.error(
        this.context,
        `Error invalidating tokens for user ${userId}`,
        getErrorMessage(error),
      );
      throw error;
    }
  }

  async updatePassword(id: string, passwordHash: string): Promise<void> {
    await this.userRepository.update(id, { password: passwordHash });
  }

  async findByHandle(handle: string): Promise<User | null> {
    try {
      return await this.userRepository.findOne({
        where: { handle },
        relations: { userProfile: true },
      });
    } catch (error) {
      throw error;
    }
  }

  async searchByHandle(query: string, excludeUserId: string): Promise<UserSearchResult[]> {
    try {
      const results = await this.userRepository.find({
        select: { id: true, handle: true, userProfile: { displayName: true, photo: true } },
        where: {
          handle: ILike(`%${escapeLike(query)}%`),
          id: Not(excludeUserId),
          nulledAt: IsNull(),
          userProfile: { isActive: true },
        },
        relations: { userProfile: true },
        order: { handle: 'ASC' },
        take: SEARCH_LIMIT,
      });
      return results
        .filter((u) => u.handle)
        .map((u) => ({
          id: u.id,
          handle: u.handle as string,
          displayName: u.userProfile?.displayName ?? (u.handle as string),
          ...(u.userProfile?.photo ? { photo: u.userProfile.photo } : {}),
        }));
    } catch (error) {
      this.logger.error(this.context, 'Error searching users by handle', String(error));
      throw error;
    }
  }

  async updateHandle(userId: string, handle: string): Promise<void> {
    try {
      await this.userRepository.update(userId, { handle });
    } catch (error) {
      this.logger.error(this.context, `Error updating handle for user ${userId}`, String(error));
      throw error;
    }
  }

  async findTimezoneById(userId: string): Promise<string | null> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: { id: true, timezone: true },
    });
    return user?.timezone ?? null;
  }

  async updateTimezone(userId: string, timezone: string): Promise<void> {
    try {
      await this.userRepository.update(userId, { timezone });
    } catch (error) {
      this.logger.error(
        this.context,
        `Error actualizando zona horaria para usuario ${userId}`,
        String(error),
      );
      throw error;
    }
  }
}
