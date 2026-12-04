import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getMetadataArgsStorage } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import { UserEntity } from '../../database/user.entity';
import { UserRepositoryImpl } from '../user.repository.impl';

const mockRepo = {
  find: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
};

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

const makeUserEntity = (overrides = {}) => ({
  id: 'user-1',
  email: 'juan@example.com',
  password: 'hashed-pw',
  handle: 'juangarcia',
  provider: 'local',
  onboarding: 'COMPLETED',
  timezone: 'America/Mexico_City',
  tokenVersion: 1,
  createdAt: new Date('2026-01-01'),
  userProfile: { id: 'profile-1', displayName: 'Juan García' },
  finances: { id: 'finance-1' },
  ...overrides,
});

describe('UserRepositoryImpl', () => {
  let repository: UserRepositoryImpl;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserRepositoryImpl,
        { provide: getRepositoryToken(UserEntity), useValue: mockRepo },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();

    repository = module.get<UserRepositoryImpl>(UserRepositoryImpl);
    jest.clearAllMocks();
  });

  describe('findAll', () => {
    it('returns all users', async () => {
      mockRepo.find.mockResolvedValue([makeUserEntity(), makeUserEntity({ id: 'user-2' })]);
      const result = await repository.findAll();
      expect(result).toHaveLength(2);
    });

    it('logs error and rethrows on failure', async () => {
      const error = new Error('DB error');
      mockRepo.find.mockRejectedValue(error);
      await expect(repository.findAll()).rejects.toThrow('DB error');
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('save', () => {
    it('creates and saves user', async () => {
      const entity = makeUserEntity();
      mockRepo.create.mockReturnValue(entity);
      mockRepo.save.mockResolvedValue(entity);
      const result = await repository.save({
        email: 'juan@example.com',
        password: 'hashed-pw',
      } as never);
      expect(result).toMatchObject({ id: 'user-1' });
    });

    it('logs error and rethrows on save failure', async () => {
      const error = new Error('Duplicate');
      mockRepo.create.mockReturnValue({});
      mockRepo.save.mockRejectedValue(error);
      await expect(repository.save({ email: 'juan@example.com' } as never)).rejects.toThrow(
        'Duplicate',
      );
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('findByEmail', () => {
    const qb = {
      addSelect: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn(),
    };
    beforeEach(() => {
      Object.assign(mockRepo, { createQueryBuilder: jest.fn().mockReturnValue(qb) });
      qb.addSelect.mockReturnThis();
      qb.leftJoinAndSelect.mockReturnThis();
      qb.where.mockReturnThis();
    });

    it('pide el hash de la contraseña de forma explícita (el login lo necesita)', async () => {
      qb.getOne.mockResolvedValue(makeUserEntity());
      const result = await repository.findByEmail('juan@example.com');
      expect(qb.addSelect).toHaveBeenCalledWith('user.password');
      expect(result).toMatchObject({ email: 'juan@example.com', password: 'hashed-pw' });
    });

    it('returns null when not found', async () => {
      qb.getOne.mockResolvedValue(null);
      const result = await repository.findByEmail('unknown@example.com');
      expect(result).toBeNull();
    });
  });

  describe('columna password', () => {
    it('no se selecciona por defecto', () => {
      const column = getMetadataArgsStorage().columns.find(
        (c) => c.target === UserEntity && c.propertyName === 'password',
      );
      expect(column?.options.select).toBe(false);
    });
  });

  describe('findAuthById', () => {
    it('returns user with relations when found', async () => {
      mockRepo.findOne.mockResolvedValue(makeUserEntity());
      const result = await repository.findAuthById('user-1');
      expect(result).toMatchObject({ id: 'user-1' });
    });

    it('returns null when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await repository.findAuthById('unknown');
      expect(result).toBeNull();
    });
  });

  describe('findById', () => {
    it('returns mapped client user without password', async () => {
      mockRepo.findOne.mockResolvedValue(makeUserEntity());
      const result = await repository.findById('user-1');
      expect(result).toMatchObject({ id: 'user-1', email: 'juan@example.com' });
      expect(result).not.toHaveProperty('password');
    });

    it('returns null when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await repository.findById('unknown');
      expect(result).toBeNull();
    });
  });

  describe('completeOnboarding', () => {
    it('updates onboarding status to COMPLETED', async () => {
      mockRepo.update.mockResolvedValue({ affected: 1 });
      await repository.completeOnboarding('user-1');
      expect(mockRepo.update).toHaveBeenCalledWith('user-1', { onboarding: 'COMPLETED' });
    });

    it('logs error and rethrows on failure', async () => {
      const error = new Error('DB error');
      mockRepo.update.mockRejectedValue(error);
      await expect(repository.completeOnboarding('user-1')).rejects.toThrow('DB error');
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('invalidateTokens', () => {
    it('increments tokenVersion', async () => {
      mockRepo.update.mockResolvedValue({ affected: 1 });
      await repository.invalidateTokens('user-1', 1);
      expect(mockRepo.update).toHaveBeenCalledWith('user-1', { tokenVersion: 2 });
    });
  });

  describe('updatePassword', () => {
    it('updates password hash', async () => {
      mockRepo.update.mockResolvedValue(undefined);
      await repository.updatePassword('user-1', 'new-hash');
      expect(mockRepo.update).toHaveBeenCalledWith('user-1', { password: 'new-hash' });
    });
  });

  describe('findByHandle', () => {
    it('returns user when found', async () => {
      mockRepo.findOne.mockResolvedValue(makeUserEntity());
      const result = await repository.findByHandle('juangarcia');
      expect(result).toMatchObject({ handle: 'juangarcia' });
    });

    it('returns null when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await repository.findByHandle('unknown');
      expect(result).toBeNull();
    });
  });

  describe('searchByHandle', () => {
    const row = (overrides = {}) =>
      makeUserEntity({
        id: 'user-2',
        userProfile: { displayName: 'Juan García', photo: 'https://x/p.png', phone: '+57300' },
        ...overrides,
      });

    it('devuelve solo id, handle, displayName y photo', async () => {
      mockRepo.find.mockResolvedValue([row()]);
      const result = await repository.searchByHandle('juan', 'user-1');
      expect(result).toEqual([
        {
          id: 'user-2',
          handle: 'juangarcia',
          displayName: 'Juan García',
          photo: 'https://x/p.png',
        },
      ]);
    });

    it('omite photo si no hay y usa el handle si no hay displayName', async () => {
      mockRepo.find.mockResolvedValue([row({ userProfile: {} })]);
      const [r] = await repository.searchByHandle('juan', 'user-1');
      expect(r).toEqual({ id: 'user-2', handle: 'juangarcia', displayName: 'juangarcia' });
    });

    it('filtra eliminadas, desactivadas, al propio usuario y limita a 20', async () => {
      mockRepo.find.mockResolvedValue([]);
      await repository.searchByHandle('ju_an%', 'user-1');
      const args = mockRepo.find.mock.calls[0][0];
      expect(args.take).toBe(20);
      expect(args.where.nulledAt).toBeDefined();
      expect(args.where.userProfile).toEqual({ isActive: true });
      expect(args.where.id.value).toBe('user-1');
      expect(args.where.handle.value).toBe('%ju\\_an\\%%');
      expect(args.select).toEqual({
        id: true,
        handle: true,
        userProfile: { displayName: true, photo: true },
      });
    });
  });

  describe('updateHandle', () => {
    it('updates user handle', async () => {
      mockRepo.update.mockResolvedValue(undefined);
      await repository.updateHandle('user-1', 'nuevohandle');
      expect(mockRepo.update).toHaveBeenCalledWith('user-1', { handle: 'nuevohandle' });
    });
  });

  describe('updateTimezone', () => {
    it('updates user timezone', async () => {
      mockRepo.update.mockResolvedValue(undefined);
      await repository.updateTimezone('user-1', 'America/Bogota');
      expect(mockRepo.update).toHaveBeenCalledWith('user-1', { timezone: 'America/Bogota' });
    });
  });
});
