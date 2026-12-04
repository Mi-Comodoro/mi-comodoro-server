import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';

import { ALLOW_PENDING_DELETION_KEY } from '@/common/decorators/allow-pending-deletion.decorator';
import {
  AccountDisabledException,
  accountDisabledMessage,
} from '@/common/exceptions/account-disabled.exception';

/**
 * Cuenta desactivada: con la eliminación pendiente, toda petición autenticada se rechaza con 403
 * (`error: 'AccountDisabled'`) salvo las rutas marcadas con @AllowPendingDeletion().
 *
 * Es un interceptor global (y no un guard) porque corre DESPUÉS de los guards de cada ruta: ya existe
 * `request.user`, que JwtStrategy rellenó con el usuario que ya cargaba en cada petición. No añade
 * consultas. Las rutas públicas (sin `request.user`) no se ven afectadas.
 */
@Injectable()
export class AccountDisabledInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const user = context.switchToHttp().getRequest().user as
      | { deletionRequestedAt?: Date | null; deletionScheduledAt?: Date | null; timezone?: string }
      | undefined;
    if (!user?.deletionRequestedAt) return next.handle();

    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_DELETION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed) return next.handle();

    const scheduledAt = user.deletionScheduledAt ?? null;
    throw new AccountDisabledException(
      scheduledAt,
      accountDisabledMessage(scheduledAt, user.timezone),
    );
  }
}
