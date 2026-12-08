import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_DELETION_KEY = 'allowPendingDeletion';

/**
 * Permite que una cuenta con la eliminación pendiente (desactivada) use esta ruta. Por defecto toda
 * ruta autenticada la rechaza (AccountDisabledInterceptor); úsalo solo en lo imprescindible para ver
 * el estado, cancelar la eliminación o cerrar sesión.
 */
export const AllowPendingDeletion = () => SetMetadata(ALLOW_PENDING_DELETION_KEY, true);
