import { SetMetadata } from '@nestjs/common';

export const AUDITED_BY_SERVICE_KEY = 'admin:audited-by-service';
export const AUDIT_READ_KEY = 'admin:audit-read';

/**
 * Marca un handler cuyo servicio ya registra a mano su éxito en la auditoría.
 * El interceptor automático no duplica la fila de éxito, pero sí registra los intentos fallidos
 * (que el registro manual no cubre).
 */
export const AuditedByService = () => SetMetadata(AUDITED_BY_SERVICE_KEY, true);

/**
 * Incluye en la auditoría una lectura (GET) sensible, por ejemplo el detalle de un usuario.
 * Los GET sin esta marca (listados, métricas) no se auditan.
 */
export const AuditRead = () => SetMetadata(AUDIT_READ_KEY, true);
