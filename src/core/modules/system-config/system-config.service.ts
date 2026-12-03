import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import { SystemConfigEntity } from './system-config.entity';
import {
  CONFIG_KEY_REGEX,
  isProtectedConfigKey,
  normalizeConfigValue,
  PROTECTED_CONFIG_KEYS,
  SYSTEM_CONFIG_TYPES,
  SystemConfigType,
} from './system-config.types';
import { SystemConfigHistoryEntity } from './system-config-history.entity';

interface CacheEntry {
  value: string;
  expiresAt: number;
}

export interface CreateConfigInput {
  key: string;
  value: string;
  type: SystemConfigType;
  description?: string | null;
}

export interface UpdateConfigInput {
  value: string;
  type?: SystemConfigType;
  description?: string | null;
}

export interface ConfigChange {
  before: SystemConfigEntity | null;
  after: SystemConfigEntity | null;
}

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class SystemConfigService {
  private readonly context = SystemConfigService.name;
  /** Caché en memoria por proceso; set/create/delete la invalidan. Con varias instancias, cada una se pone al día en el TTL. */
  private readonly cache = new Map<string, CacheEntry>();
  private readonly TTL = 5 * 60 * 1000;

  constructor(
    @InjectRepository(SystemConfigEntity)
    private readonly repo: Repository<SystemConfigEntity>,
    @InjectRepository(SystemConfigHistoryEntity)
    private readonly historyRepo: Repository<SystemConfigHistoryEntity>,
    private readonly logger: LoggerProviderService,
  ) {}

  async findAll(): Promise<SystemConfigEntity[]> {
    return this.repo.find({ order: { key: 'ASC' } });
  }

  async findOne(key: string): Promise<SystemConfigEntity> {
    const config = await this.repo.findOne({ where: { key } });
    if (!config) throw new NotFoundException(`La variable "${key}" no existe.`);
    return config;
  }

  async get(key: string, defaultValue?: string): Promise<string> {
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const config = await this.repo.findOne({ where: { key } });
    const value = config?.value ?? defaultValue ?? '';
    this.cache.set(key, { value, expiresAt: Date.now() + this.TTL });
    return value;
  }

  async getNumber(key: string, defaultValue: number): Promise<number> {
    const raw = await this.get(key, String(defaultValue));
    const parsed = Number(raw);
    return isNaN(parsed) ? defaultValue : parsed;
  }

  async getBoolean(key: string, defaultValue: boolean): Promise<boolean> {
    const raw = await this.get(key, String(defaultValue));
    return raw === 'true';
  }

  async create(input: CreateConfigInput, adminId: string): Promise<SystemConfigEntity> {
    const { key } = input;
    if (!CONFIG_KEY_REGEX.test(key)) {
      throw new BadRequestException(
        'La clave debe tener de 3 a 64 caracteres y solo puede usar minúsculas, números, guion bajo, punto y guion.',
      );
    }
    if (!SYSTEM_CONFIG_TYPES.includes(input.type)) {
      throw new BadRequestException(`El tipo debe ser uno de: ${SYSTEM_CONFIG_TYPES.join(', ')}.`);
    }
    const normalized = normalizeConfigValue(input.type, input.value);
    if (!normalized.ok) throw new BadRequestException(normalized.reason);

    try {
      const created = await this.repo.manager.transaction(async (manager) => {
        if (await manager.exists(SystemConfigEntity, { where: { key } })) {
          throw new ConflictException(`La variable "${key}" ya existe.`);
        }
        const row = await manager.save(
          manager.create(SystemConfigEntity, {
            key,
            value: normalized.value,
            type: input.type,
            description: input.description ?? null,
            updatedBy: adminId,
          }),
        );
        await this.appendHistory(manager, {
          key,
          changeType: 'created',
          oldValue: null,
          newValue: row.value,
          oldType: null,
          newType: row.type,
          changedBy: adminId,
        });
        return row;
      });
      this.cache.delete(key);
      this.logger.info(
        this.context,
        `Variable de configuración creada: ${key} por admin ${adminId}`,
      );
      return created;
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new ConflictException(`La variable "${key}" ya existe.`);
      }
      throw error;
    }
  }

  async update(key: string, input: UpdateConfigInput, adminId: string): Promise<ConfigChange> {
    const result = await this.repo.manager.transaction(async (manager) => {
      const current = await manager.findOne(SystemConfigEntity, {
        where: { key },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) {
        throw new NotFoundException(
          `La variable "${key}" no existe. Créala primero con POST /admin/config.`,
        );
      }

      const newType = input.type ?? current.type;
      if (!SYSTEM_CONFIG_TYPES.includes(newType)) {
        throw new BadRequestException(
          `El tipo debe ser uno de: ${SYSTEM_CONFIG_TYPES.join(', ')}.`,
        );
      }
      if (newType !== current.type && isProtectedConfigKey(key)) {
        throw new ConflictException(
          `La variable "${key}" es del sistema y su tipo (${PROTECTED_CONFIG_KEYS[key]}) no se puede cambiar.`,
        );
      }
      const normalized = normalizeConfigValue(newType, input.value);
      if (!normalized.ok) throw new BadRequestException(normalized.reason);

      const before = { ...current };
      current.value = normalized.value;
      current.type = newType;
      if (input.description !== undefined) current.description = input.description;
      current.updatedBy = adminId;
      const after = await manager.save(current);

      if (before.value !== after.value || before.type !== after.type) {
        await this.appendHistory(manager, {
          key,
          changeType: 'updated',
          oldValue: before.value,
          newValue: after.value,
          oldType: before.type,
          newType: after.type,
          changedBy: adminId,
        });
      }
      return { before, after } as ConfigChange;
    });
    this.cache.delete(key);
    this.logger.info(
      this.context,
      `Variable de configuración actualizada: ${key} por admin ${adminId}`,
    );
    return result;
  }

  async remove(key: string, adminId: string): Promise<SystemConfigEntity> {
    if (isProtectedConfigKey(key)) {
      throw new ConflictException(
        `La variable "${key}" es del sistema: el código la lee y no se puede borrar.`,
      );
    }
    const removed = await this.repo.manager.transaction(async (manager) => {
      const current = await manager.findOne(SystemConfigEntity, {
        where: { key },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current) throw new NotFoundException(`La variable "${key}" no existe.`);
      await manager.delete(SystemConfigEntity, { key });
      await this.appendHistory(manager, {
        key,
        changeType: 'deleted',
        oldValue: current.value,
        newValue: null,
        oldType: current.type,
        newType: null,
        changedBy: adminId,
      });
      return current;
    });
    this.cache.delete(key);
    this.logger.info(
      this.context,
      `Variable de configuración borrada: ${key} por admin ${adminId}`,
    );
    return removed;
  }

  async getHistory(key: string, page = 1, limit = 20) {
    const take = Math.min(Math.max(limit, 1), 100);
    const current = Math.max(page, 1);
    const [data, total] = await this.historyRepo.findAndCount({
      where: { key },
      order: { changedAt: 'DESC', id: 'DESC' },
      skip: (current - 1) * take,
      take,
    });
    if (total === 0 && !(await this.repo.exists({ where: { key } }))) {
      throw new NotFoundException(`La variable "${key}" no existe ni tiene historial.`);
    }
    return { data, total, page: current, limit: take };
  }

  private async appendHistory(
    manager: EntityManager,
    entry: Omit<SystemConfigHistoryEntity, 'id' | 'changedAt'>,
  ): Promise<void> {
    await manager.insert(SystemConfigHistoryEntity, entry);
  }
}
