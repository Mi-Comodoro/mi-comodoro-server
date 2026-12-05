import { UnauthorizedException } from '@nestjs/common';

import { UserRepository } from '@/modules/api/modules/users/domain/user.repository';

import { JwtStrategy } from '../jwt.strategy';

describe('JwtStrategy', () => {
  const userRepository = { findAuthById: jest.fn() } as unknown as jest.Mocked<UserRepository>;
  const originalSecret = process.env.JWT_SECRET;
  let strategy: JwtStrategy;

  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
  });

  afterAll(() => {
    process.env.JWT_SECRET = originalSecret;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(userRepository);
  });

  it('rechaza tokens de WebSocket como token de acceso a la API', async () => {
    await expect(
      strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 0, typ: 'ws' }),
    ).rejects.toThrow(UnauthorizedException);
    expect(userRepository.findAuthById).not.toHaveBeenCalled();
  });

  it('acepta un access token vigente', async () => {
    userRepository.findAuthById.mockResolvedValue({ id: 'u1', tokenVersion: 1 } as never);
    const result = await strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 });
    expect(result.userId).toBe('u1');
  });

  it('marca la eliminación pendiente en el usuario de la petición, sin consultas adicionales', async () => {
    const scheduled = new Date('2027-01-05T00:00:00.000Z');
    userRepository.findAuthById.mockResolvedValue({
      id: 'u1',
      tokenVersion: 1,
      timezone: 'America/Bogota',
      deletionRequestedAt: new Date('2026-12-06T00:00:00.000Z'),
      deletionScheduledAt: scheduled,
    } as never);

    const result = await strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 });

    expect(result.deletionRequestedAt).toBeInstanceOf(Date);
    expect(result.deletionScheduledAt).toEqual(scheduled);
    expect(userRepository.findAuthById).toHaveBeenCalledTimes(1);
  });

  it('tras cancelar la eliminación el mismo token ya no lleva la marca', async () => {
    userRepository.findAuthById.mockResolvedValue({
      id: 'u1',
      tokenVersion: 1,
      deletionRequestedAt: null,
      deletionScheduledAt: null,
    } as never);
    const result = await strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 });
    expect(result.deletionRequestedAt).toBeNull();
  });

  it('rechaza un access token con tokenVersion obsoleto', async () => {
    userRepository.findAuthById.mockResolvedValue({ id: 'u1', tokenVersion: 2 } as never);
    await expect(
      strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rechaza un token de una cuenta eliminada', async () => {
    userRepository.findAuthById.mockResolvedValue({
      id: 'u1',
      tokenVersion: 1,
      nulledAt: new Date(),
    } as never);
    await expect(
      strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rechaza un token de una cuenta desactivada', async () => {
    userRepository.findAuthById.mockResolvedValue({
      id: 'u1',
      tokenVersion: 1,
      userProfile: { isActive: false },
    } as never);
    await expect(
      strategy.validate({ userId: 'u1', email: 'a@b.c', tokenVersion: 1 }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
