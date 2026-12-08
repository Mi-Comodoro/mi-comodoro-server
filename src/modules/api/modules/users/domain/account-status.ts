import type { User } from './user.entity';

/** Una cuenta eliminada o desactivada por un administrador no puede iniciar sesión ni usar tokens ya emitidos */
export const isAccountBlocked = (user: Pick<User, 'nulledAt' | 'userProfile'>): boolean =>
  Boolean(user.nulledAt) || user.userProfile?.isActive === false;
