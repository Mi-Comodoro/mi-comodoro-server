import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of, throwError } from 'rxjs';

import { AUDIT_READ_KEY, AUDITED_BY_SERVICE_KEY } from '../../decorators/audit.decorator';
import { AdminAuditInterceptor } from '../admin-audit.interceptor';

const flush = () => new Promise((r) => setImmediate(r));

const handler = () => undefined;

const build = (opts: {
  method?: string;
  routePath?: string;
  user?: unknown;
  body?: unknown;
  params?: Record<string, string>;
  meta?: Record<string, boolean>;
  statusCode?: number;
}) => {
  const req = {
    method: opts.method ?? 'PATCH',
    route: { path: opts.routePath ?? '/api/v1/admin/users/:id' },
    user: 'user' in opts ? opts.user : { userId: 'a1', email: 'a@x.com', role: 'admin' },
    body: opts.body,
    params: opts.params ?? { id: '11111111-1111-1111-1111-111111111111' },
    ip: '1.2.3.4',
    headers: { authorization: 'Bearer secret' },
  };
  const ctx = {
    getType: () => 'http',
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({ statusCode: opts.statusCode ?? 200 }),
    }),
  } as unknown as ExecutionContext;
  const reflector = {
    get: jest.fn((key: string) => opts.meta?.[key]),
  } as unknown as Reflector;
  return { ctx, reflector };
};

describe('AdminAuditInterceptor', () => {
  let audit: { log: jest.Mock };
  let logger: { warn: jest.Mock };

  const make = (reflector: Reflector) =>
    new AdminAuditInterceptor(reflector, audit as never, logger as never);

  beforeEach(() => {
    audit = { log: jest.fn().mockResolvedValue(undefined) };
    logger = { warn: jest.fn() };
  });

  it('registra una modificación exitosa con ruta normalizada y solo nombres de campos', async () => {
    const { ctx, reflector } = build({
      body: { role: 'admin', password: 'hunter2', 'bad key!': 1 },
    });
    await firstValueFrom(make(reflector).intercept(ctx, { handle: () => of('ok') }));
    await flush();

    expect(audit.log).toHaveBeenCalledTimes(1);
    const dto = audit.log.mock.calls[0][0];
    expect(dto).toMatchObject({
      adminId: 'a1',
      adminHandle: 'a@x.com',
      action: 'ADMIN_ACTION',
      targetId: '11111111-1111-1111-1111-111111111111',
      targetType: 'user',
      before: null,
      ip: '1.2.3.4',
    });
    expect(dto.after).toEqual({
      method: 'PATCH',
      route: '/api/v1/admin/users/:id',
      status: 200,
      success: true,
      role: 'admin',
      fields: ['role', 'password'],
    });
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('secret');
  });

  it('registra un fallo con el código HTTP de la excepción', async () => {
    const { ctx, reflector } = build({ method: 'DELETE' });
    await expect(
      firstValueFrom(
        make(reflector).intercept(ctx, {
          handle: () => throwError(() => new NotFoundException()),
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await flush();

    const dto = audit.log.mock.calls[0][0];
    expect(dto.action).toBe('ADMIN_ACTION_FAILED');
    expect(dto.after).toMatchObject({ status: 404, success: false });
  });

  it('usa 500 para errores que no son HttpException', async () => {
    const { ctx, reflector } = build({});
    await expect(
      firstValueFrom(
        make(reflector).intercept(ctx, { handle: () => throwError(() => new Error('boom')) }),
      ),
    ).rejects.toThrow('boom');
    await flush();
    expect(audit.log.mock.calls[0][0].after.status).toBe(500);
  });

  it('un error al auditar no rompe la petición y deja un warn', async () => {
    audit.log.mockRejectedValue(new Error('db caída'));
    const { ctx, reflector } = build({});
    const result = await firstValueFrom(
      make(reflector).intercept(ctx, { handle: () => of('ok') }),
    );
    await flush();
    expect(result).toBe('ok');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('con @AuditedByService no duplica el éxito pero sí registra el fallo', async () => {
    const meta = { [AUDITED_BY_SERVICE_KEY]: true };
    const ok = build({ meta });
    await firstValueFrom(make(ok.reflector).intercept(ok.ctx, { handle: () => of(1) }));
    await flush();
    expect(audit.log).not.toHaveBeenCalled();

    const bad = build({ meta });
    await expect(
      firstValueFrom(
        make(bad.reflector).intercept(bad.ctx, {
          handle: () => throwError(() => new ForbiddenException()),
        }),
      ),
    ).rejects.toBeDefined();
    await flush();
    expect(audit.log.mock.calls[0][0].action).toBe('ADMIN_ACTION_FAILED');
  });

  it('no audita GET de listados, pero sí lecturas marcadas con @AuditRead', async () => {
    const list = build({ method: 'GET' });
    await firstValueFrom(make(list.reflector).intercept(list.ctx, { handle: () => of(1) }));
    await flush();
    expect(audit.log).not.toHaveBeenCalled();

    const read = build({ method: 'GET', meta: { [AUDIT_READ_KEY]: true } });
    await firstValueFrom(make(read.reflector).intercept(read.ctx, { handle: () => of(1) }));
    await flush();
    const dto = audit.log.mock.calls[0][0];
    expect(dto.action).toBe('ADMIN_DATA_READ');
    expect(dto.after.fields).toBeUndefined();
  });

  it('ignora rutas que no son de admin y usuarios sin rol admin', async () => {
    const other = build({ routePath: '/api/v1/budgets/:id' });
    await firstValueFrom(make(other.reflector).intercept(other.ctx, { handle: () => of(1) }));
    const plain = build({ user: { userId: 'u', email: 'u@x.com', role: 'user' } });
    await firstValueFrom(make(plain.reflector).intercept(plain.ctx, { handle: () => of(1) }));
    const anon = build({ user: undefined });
    await firstValueFrom(make(anon.reflector).intercept(anon.ctx, { handle: () => of(1) }));
    await flush();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('descarta ids con formato sospechoso y no guarda el query string', async () => {
    const { ctx, reflector } = build({
      routePath: '/api/v1/admin/plans/:id',
      params: { id: 'x y<script>' },
    });
    await firstValueFrom(make(reflector).intercept(ctx, { handle: () => of(1) }));
    await flush();
    const dto = audit.log.mock.calls[0][0];
    expect(dto.targetId).toBeNull();
    expect(dto.targetType).toBeNull();
  });
});
