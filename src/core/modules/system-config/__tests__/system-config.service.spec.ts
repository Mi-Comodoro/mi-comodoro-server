import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';

import { SystemConfigEntity } from '../system-config.entity';
import { SystemConfigService } from '../system-config.service';
import { normalizeConfigValue, parseConfigValue } from '../system-config.types';
import { SystemConfigHistoryEntity } from '../system-config-history.entity';

const mockManager = {
  exists: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn((_e: unknown, v: unknown) => ({ ...(v as object) })),
  save: jest.fn((v: unknown) => Promise.resolve(v)),
  insert: jest.fn(),
  delete: jest.fn(),
};
const mockRepo = {
  find: jest.fn(),
  findOne: jest.fn(),
  exists: jest.fn(),
  manager: {
    transaction: (cb: (m: typeof mockManager) => unknown) => cb(mockManager),
  },
};
const mockHistory = { findAndCount: jest.fn() };
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

describe('SystemConfigService', () => {
  let service: SystemConfigService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SystemConfigService,
        { provide: getRepositoryToken(SystemConfigEntity), useValue: mockRepo },
        { provide: getRepositoryToken(SystemConfigHistoryEntity), useValue: mockHistory },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<SystemConfigService>(SystemConfigService);
    jest.clearAllMocks();
    mockManager.save.mockReset().mockImplementation((v: unknown) => Promise.resolve(v));
    mockManager.exists.mockReset();
    mockManager.findOne.mockReset();
    // Clear the internal cache between tests
    (service as unknown as Record<string, unknown>).cache = new Map();
  });

  // ─── findAll ───────────────────────────────────────────────────────────────
  describe('findAll', () => {
    it('returns all config entries ordered by key', async () => {
      mockRepo.find.mockResolvedValue([{ key: 'a' }, { key: 'b' }]);
      const result = await service.findAll();
      expect(result).toHaveLength(2);
      expect(mockRepo.find).toHaveBeenCalledWith({ order: { key: 'ASC' } });
    });
  });

  // ─── get ──────────────────────────────────────────────────────────────────
  describe('get', () => {
    it('returns value from DB when not cached', async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'refresh_days', value: '14' });
      const result = await service.get('refresh_days');
      expect(result).toBe('14');
    });

    it('returns defaultValue when key not found in DB', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await service.get('unknown_key', 'fallback');
      expect(result).toBe('fallback');
    });

    it('returns empty string when key not found and no default', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await service.get('missing_key');
      expect(result).toBe('');
    });

    it('returns cached value without hitting DB on second call', async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'my_key', value: 'cached' });
      await service.get('my_key');
      await service.get('my_key');
      expect(mockRepo.findOne).toHaveBeenCalledTimes(1);
    });
  });

  // ─── getNumber ────────────────────────────────────────────────────────────
  describe('getNumber', () => {
    it('parses string value as number', async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'timeout', value: '30' });
      const result = await service.getNumber('timeout', 10);
      expect(result).toBe(30);
    });

    it('returns defaultValue when value is not a valid number', async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'bad_key', value: 'not_a_number' });
      const result = await service.getNumber('bad_key', 7);
      expect(result).toBe(7);
    });

    it('returns defaultValue when key not found in DB', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await service.getNumber('missing', 5);
      expect(result).toBe(5);
    });
  });

  // ─── getBoolean ───────────────────────────────────────────────────────────
  describe('getBoolean', () => {
    it("returns true when value is 'true'", async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'feature_flag', value: 'true' });
      const result = await service.getBoolean('feature_flag', false);
      expect(result).toBe(true);
    });

    it("returns false when value is 'false'", async () => {
      mockRepo.findOne.mockResolvedValue({ key: 'feature_flag', value: 'false' });
      const result = await service.getBoolean('feature_flag', true);
      expect(result).toBe(false);
    });

    it('returns false when key not found and default is false', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await service.getBoolean('missing', false);
      expect(result).toBe(false);
    });
  });

  // ─── escritura ────────────────────────────────────────────────────────────
  describe('create', () => {
    const input = { key: 'banner_on', value: 'TRUE', type: 'boolean' as const };

    it('rechaza claves con formato inválido', async () => {
      for (const key of ['ab', 'Mayus_Cula', 'con espacio', 'x'.repeat(65)]) {
        await expect(service.create({ ...input, key }, 'a1')).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });

    it('rechaza un valor que no cumple el tipo', async () => {
      await expect(
        service.create({ ...input, type: 'number', value: 'abc' }, 'a1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('responde 409 si la clave ya existe', async () => {
      mockManager.exists.mockResolvedValue(true);
      await expect(service.create(input, 'a1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('responde 409 ante una violación de unicidad concurrente', async () => {
      mockManager.exists.mockResolvedValue(false);
      mockManager.save.mockRejectedValue({ code: '23505' });
      await expect(service.create(input, 'a1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('guarda el valor normalizado, registra el historial e invalida la caché', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await service.get('banner_on', 'x');
      mockManager.exists.mockResolvedValue(false);
      await service.create(input, 'a1');
      expect(mockManager.create).toHaveBeenCalledWith(
        SystemConfigEntity,
        expect.objectContaining({ key: 'banner_on', value: 'true', type: 'boolean' }),
      );
      expect(mockManager.insert).toHaveBeenCalledWith(
        SystemConfigHistoryEntity,
        expect.objectContaining({ changeType: 'created', newValue: 'true', oldValue: null }),
      );
      mockRepo.findOne.mockResolvedValue({ value: 'true' });
      expect(await service.get('banner_on')).toBe('true');
    });
  });

  describe('update', () => {
    const current = () => ({ key: 'k_one', value: '5', type: 'number', description: null });

    it('404 si la clave no existe', async () => {
      mockManager.findOne.mockResolvedValue(null);
      await expect(service.update('nope', { value: '1' }, 'a1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('400 si el valor no cumple el tipo y no escribe nada', async () => {
      mockManager.findOne.mockResolvedValue(current());
      await expect(service.update('k_one', { value: 'x' }, 'a1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(mockManager.save).not.toHaveBeenCalled();
      expect(mockManager.insert).not.toHaveBeenCalled();
    });

    it('409 al cambiar el tipo de una clave protegida', async () => {
      mockManager.findOne.mockResolvedValue({ ...current(), key: 'beta_max_users' });
      await expect(
        service.update('beta_max_users', { value: '5', type: 'string' }, 'a1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('guarda historial con valor anterior y nuevo, e invalida la caché', async () => {
      mockRepo.findOne.mockResolvedValue({ value: '5' });
      await service.get('k_one');
      mockManager.findOne.mockResolvedValue(current());
      const { before, after } = await service.update('k_one', { value: '7' }, 'a1');
      expect(before?.value).toBe('5');
      expect(after?.value).toBe('7');
      expect(mockManager.insert).toHaveBeenCalledWith(
        SystemConfigHistoryEntity,
        expect.objectContaining({ changeType: 'updated', oldValue: '5', newValue: '7' }),
      );
      mockRepo.findOne.mockResolvedValue({ value: '7' });
      expect(await service.get('k_one')).toBe('7');
      expect(mockRepo.findOne).toHaveBeenCalledTimes(2);
    });

    it('no añade historial si no cambia nada', async () => {
      mockManager.findOne.mockResolvedValue(current());
      await service.update('k_one', { value: '5' }, 'a1');
      expect(mockManager.insert).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it.each(['trial_duration_days', 'savings_default_pct', 'beta_max_users', 'beta_invite_days'])(
      '409 al borrar la clave protegida %s',
      async (key) => {
        await expect(service.remove(key, 'a1')).rejects.toBeInstanceOf(ConflictException);
        expect(mockManager.delete).not.toHaveBeenCalled();
      },
    );

    it('404 si no existe', async () => {
      mockManager.findOne.mockResolvedValue(null);
      await expect(service.remove('nope', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('borra, registra el historial y limpia la caché', async () => {
      mockManager.findOne.mockResolvedValue({ key: 'tmp_flag', value: 'true', type: 'boolean' });
      await service.remove('tmp_flag', 'a1');
      expect(mockManager.delete).toHaveBeenCalled();
      expect(mockManager.insert).toHaveBeenCalledWith(
        SystemConfigHistoryEntity,
        expect.objectContaining({ changeType: 'deleted', oldValue: 'true', newValue: null }),
      );
    });
  });

  describe('getHistory', () => {
    it('pagina y limita a 100', async () => {
      mockHistory.findAndCount.mockResolvedValue([[{ id: '1' }], 1]);
      const r = await service.getHistory('k_one', 2, 500);
      expect(mockHistory.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 100, take: 100 }),
      );
      expect(r).toEqual({ data: [{ id: '1' }], total: 1, page: 2, limit: 100 });
    });

    it('404 si no hay historial ni clave', async () => {
      mockHistory.findAndCount.mockResolvedValue([[], 0]);
      mockRepo.exists.mockResolvedValue(false);
      await expect(service.getHistory('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('devuelve vacío si la clave existe sin cambios', async () => {
      mockHistory.findAndCount.mockResolvedValue([[], 0]);
      mockRepo.exists.mockResolvedValue(true);
      expect((await service.getHistory('k_one')).total).toBe(0);
    });
  });
});

describe('normalizeConfigValue / parseConfigValue', () => {
  it('valida y normaliza por tipo', () => {
    expect(normalizeConfigValue('number', ' 14 ')).toEqual({ ok: true, value: '14' });
    expect(normalizeConfigValue('number', '1e3').ok).toBe(false);
    expect(normalizeConfigValue('boolean', 'True')).toEqual({ ok: true, value: 'true' });
    expect(normalizeConfigValue('boolean', 'si').ok).toBe(false);
    expect(normalizeConfigValue('json', '{ "a": 1 }')).toEqual({ ok: true, value: '{"a":1}' });
    expect(normalizeConfigValue('json', '{a').ok).toBe(false);
    expect(normalizeConfigValue('string', '   ').ok).toBe(false);
  });

  it('devuelve el valor tipado', () => {
    expect(parseConfigValue('number', '14')).toBe(14);
    expect(parseConfigValue('boolean', 'true')).toBe(true);
    expect(parseConfigValue('json', '{"a":1}')).toEqual({ a: 1 });
    expect(parseConfigValue('number', 'x')).toBeNull();
    expect(parseConfigValue('string', 'hola')).toBe('hola');
  });
});
