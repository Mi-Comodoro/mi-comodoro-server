import { CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';

import { AllowPendingDeletion } from '@/common/decorators/allow-pending-deletion.decorator';
import { AccountDisabledException } from '@/common/exceptions/account-disabled.exception';
import { AuthController } from '@/modules/api/modules/auth/infrastructure/controller/auth.controller';
import { PrivacyController } from '@/modules/api/modules/privacy/infrastructure/controller/privacy.controller';
import { UsersController } from '@/modules/api/modules/users/infrastructure/controller/users.controller';

import { AccountDisabledInterceptor } from '../account-disabled.interceptor';

// AuthController importa AuthService, que carga el SDK de Firebase (no se usa en esta prueba)
jest.mock('firebase-admin/app', () => ({
  getApps: () => [{}],
  initializeApp: jest.fn(),
  cert: jest.fn(),
}));
jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }));

const SCHEDULED = new Date('2027-01-05T12:00:00.000Z');
const PENDING_USER = {
  userId: 'u1',
  deletionRequestedAt: new Date('2026-12-06T12:00:00.000Z'),
  deletionScheduledAt: SCHEDULED,
  timezone: 'America/Bogota',
};
const ACTIVE_USER = { userId: 'u1', deletionRequestedAt: null, deletionScheduledAt: null };

class SomeController {
  list() {
    return [];
  }
  @AllowPendingDeletion()
  allowed() {
    return [];
  }
}

const contextFor = (
  user: unknown,
  handler: (...args: never[]) => unknown,
  controller: new (...args: never[]) => unknown = SomeController,
  type = 'http',
) =>
  ({
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => handler,
    getClass: () => controller,
  }) as never;

describe('AccountDisabledInterceptor', () => {
  const interceptor = new AccountDisabledInterceptor(new Reflector());
  const next: CallHandler = { handle: jest.fn(() => of('ok')) };

  beforeEach(() => jest.clearAllMocks());

  const run = (context: never) => lastValueFrom(interceptor.intercept(context, next));
  const prototypeOf = <T>(controller: new (...args: never[]) => T) => controller.prototype;

  it('una cuenta normal pasa en cualquier ruta', async () => {
    await expect(run(contextFor(ACTIVE_USER, SomeController.prototype.list))).resolves.toBe('ok');
  });

  it('una petición sin usuario (ruta pública) pasa', async () => {
    await expect(run(contextFor(undefined, SomeController.prototype.list))).resolves.toBe('ok');
  });

  it('una cuenta con la eliminación pendiente recibe 403 AccountDisabled con la fecha', () => {
    let error: unknown;
    try {
      interceptor.intercept(contextFor(PENDING_USER, SomeController.prototype.list), next);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AccountDisabledException);
    const exception = error as AccountDisabledException;
    expect(exception.getStatus()).toBe(403);
    expect(exception.constructor.name.replace('Exception', '')).toBe('AccountDisabled');
    expect(exception.deletionScheduledAt).toEqual(SCHEDULED);
    expect(exception.message).toBe(
      'Tu cuenta está desactivada porque pediste eliminarla. Puedes reactivarla hasta el 5 de enero de 2027.',
    );
    expect(next.handle).not.toHaveBeenCalled();
  });

  it('una cuenta pendiente pasa en una ruta marcada con @AllowPendingDeletion()', async () => {
    await expect(run(contextFor(PENDING_USER, SomeController.prototype.allowed))).resolves.toBe(
      'ok',
    );
  });

  it('la lista blanca real: estado, cancelar, cerrar sesión y /users/me', async () => {
    const allowed: [string, (...args: never[]) => unknown, new (...args: never[]) => unknown][] = [
      ['GET /privacy/deletion', prototypeOf(PrivacyController).getDeletion, PrivacyController],
      [
        'DELETE /privacy/deletion',
        prototypeOf(PrivacyController).cancelDeletion,
        PrivacyController,
      ],
      ['POST /auth/logout', prototypeOf(AuthController).logout, AuthController],
      ['GET /users/me', prototypeOf(UsersController).getCurrentUser, UsersController],
    ];
    for (const [, handler, controller] of allowed) {
      await expect(run(contextFor(PENDING_USER, handler, controller))).resolves.toBe('ok');
    }
  });

  it('el resto de rutas reales siguen bloqueadas', () => {
    const blocked: [(...args: never[]) => unknown, new (...args: never[]) => unknown][] = [
      [prototypeOf(PrivacyController).exportData, PrivacyController],
      [prototypeOf(PrivacyController).requestDeletion, PrivacyController],
      [prototypeOf(AuthController).wsToken, AuthController],
      [prototypeOf(UsersController).updateMe, UsersController],
    ];
    for (const [handler, controller] of blocked) {
      expect(() =>
        interceptor.intercept(contextFor(PENDING_USER, handler, controller), next),
      ).toThrow(AccountDisabledException);
    }
  });

  it('al cancelar la eliminación la cuenta vuelve a usarse con normalidad', async () => {
    // Tras cancelar, JwtStrategy ya no marca la eliminación: la misma ruta que antes daba 403 pasa
    expect(() =>
      interceptor.intercept(contextFor(PENDING_USER, SomeController.prototype.list), next),
    ).toThrow(AccountDisabledException);
    await expect(run(contextFor(ACTIVE_USER, SomeController.prototype.list))).resolves.toBe('ok');
  });

  it('no actúa fuera de HTTP (WebSocket)', async () => {
    await expect(
      run(contextFor(PENDING_USER, SomeController.prototype.list, SomeController, 'ws')),
    ).resolves.toBe('ok');
  });
});
