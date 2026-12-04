import { AccountType } from '@/common/enums/account-type.enum';
import { UserRole } from '@/modules/api/modules/users/domain/user-role.enum';

export interface JwtPayload {
  userId: string;
  email: string;
  role?: UserRole;
  accountType?: AccountType;
  userProfileId?: string;
  tokenVersion?: number;
  /** 'ws': token de un solo propósito para el handshake del WebSocket (vida corta). */
  typ?: 'ws';
  /** Solo los rellena JwtStrategy desde la base de datos (no viajan en el token): eliminación pendiente */
  deletionRequestedAt?: Date | null;
  deletionScheduledAt?: Date | null;
  timezone?: string;
}
