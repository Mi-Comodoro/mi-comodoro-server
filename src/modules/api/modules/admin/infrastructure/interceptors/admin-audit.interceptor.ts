import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

import type { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { LoggerProviderService } from '@/core/providers';

import { AuditLogService } from '../../application/audit-log.service';
import { AUDIT_READ_KEY, AUDITED_BY_SERVICE_KEY } from '../decorators/audit.decorator';
import { AuditAction, AuditTargetType } from '../dto/audit-log.dto';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ADMIN_ROUTE = /(^|\/)admin(\/|$)/;
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,50}$/;
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const MAX_FIELDS = 20;

const TARGET_TYPES: Record<string, AuditTargetType> = {
  users: 'user',
  config: 'config',
  announcements: 'announcement',
  'beta-access': 'beta_request',
};

/**
 * Auditoría automática de las rutas de administración (cualquier ruta bajo `admin/` con un
 * usuario admin o super_admin).
 *
 * Qué registra: quién (id y correo del admin, rol), método, ruta normalizada (la plantilla de la
 * ruta, con `:id` y no el valor), código HTTP, éxito o fallo, IP, el id del recurso afectado y los
 * NOMBRES de los campos enviados.
 *
 * Qué NO registra nunca: cuerpos de petición o respuesta, valores de campos, query string,
 * cabeceras ni tokens.
 *
 * Qué se audita: peticiones que modifican (POST, PUT, PATCH, DELETE) y las lecturas marcadas con
 * `@AuditRead()`. Los GET de listados y métricas no. Si el servicio ya registra el éxito a mano
 * (`@AuditedByService()`), solo se añade la fila de los intentos fallidos. Los rechazos del guard
 * (401/403) ocurren antes del interceptor y no pasan por aquí.
 *
 * Un fallo al escribir la auditoría nunca altera la respuesta.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  private readonly context = AdminAuditInterceptor.name;

  constructor(
    private readonly reflector: Reflector,
    private readonly auditLogService: AuditLogService,
    private readonly logger: LoggerProviderService,
  ) {}

  intercept<T>(context: ExecutionContext, next: CallHandler<T>): Observable<T> {
    if (context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest<Request>();
    const route = this.routeTemplate(req);
    const user = req.user as JwtPayload | undefined;
    const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
    if (!isAdmin || !user?.userId || !ADMIN_ROUTE.test(route)) return next.handle();

    const handler = context.getHandler();
    const isMutation = MUTATING_METHODS.has(req.method);
    const isSensitiveRead = this.reflector.get<boolean>(AUDIT_READ_KEY, handler) === true;
    if (!isMutation && !isSensitiveRead) return next.handle();

    const auditedByService = this.reflector.get<boolean>(AUDITED_BY_SERVICE_KEY, handler) === true;
    const res = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      tap({
        next: () => {
          if (auditedByService) return;
          void this.record(req, user, route, res.statusCode, true, isMutation);
        },
        error: (err: unknown) => {
          const status = err instanceof HttpException ? err.getStatus() : 500;
          void this.record(req, user, route, status, false, isMutation);
        },
      }),
    );
  }

  private async record(
    req: Request,
    user: JwtPayload,
    route: string,
    status: number,
    success: boolean,
    isMutation: boolean,
  ): Promise<void> {
    try {
      const action: AuditAction = !success
        ? 'ADMIN_ACTION_FAILED'
        : isMutation
          ? 'ADMIN_ACTION'
          : 'ADMIN_DATA_READ';
      const fields = isMutation ? this.fieldNames(req.body) : [];

      await this.auditLogService.log({
        adminId: user.userId,
        adminHandle: user.email,
        action,
        targetId: this.targetId(req.params),
        targetType: this.targetType(route),
        before: null,
        after: {
          method: req.method,
          route,
          status,
          success,
          role: user.role ?? null,
          ...(fields.length > 0 ? { fields } : {}),
        },
        ip: req.ip ?? null,
      });
    } catch (err) {
      // La auditoría es de mejor esfuerzo: nunca rompe la petición
      this.logger.warn(this.context, `No se pudo registrar la auditoría: ${String(err)}`);
    }
  }

  /** Plantilla de la ruta (`/api/v1/admin/users/:id`), nunca la URL con valores ni query. */
  private routeTemplate(req: Request): string {
    const path: unknown = req.route?.path;
    return typeof path === 'string' ? path : '';
  }

  private targetType(route: string): AuditTargetType | null {
    const segment = route.split('/').filter(Boolean);
    const idx = segment.indexOf('admin');
    return (idx >= 0 && TARGET_TYPES[segment[idx + 1]]) || null;
  }

  private targetId(params: Request['params'] | undefined): string | null {
    const value = params?.id ?? params?.key;
    return typeof value === 'string' && SAFE_ID.test(value) ? value : null;
  }

  /** Solo los nombres de los campos; los valores no se leen. */
  private fieldNames(body: unknown): string[] {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
    return Object.keys(body)
      .filter((k) => SAFE_NAME.test(k))
      .slice(0, MAX_FIELDS);
  }
}
