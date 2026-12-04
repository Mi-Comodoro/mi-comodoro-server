import { User } from '../../domain/user.entity';

/** Estado de la cuenta para el cliente: solo se añaden campos, el contrato existente no cambia */
export const accountStatusFields = (
  user: Pick<User, 'deletionRequestedAt' | 'deletionScheduledAt'>,
): { accountStatus: 'ACTIVE' | 'DELETION_PENDING'; deletionScheduledAt: Date | null } => ({
  accountStatus: user.deletionRequestedAt ? 'DELETION_PENDING' : 'ACTIVE',
  deletionScheduledAt: user.deletionRequestedAt ? (user.deletionScheduledAt ?? null) : null,
});

export class UserMapper {
  static toClient(user: User): Omit<User, 'password'> & { createdAt: Date } {
    const data = {
      id: user.id,
      email: user.email,
      provider: user.provider,
      onboarding: user.onboarding,
      timezone: user.timezone,
      userProfile: user.userProfile,
      finances: user.finances,
      createdAt: user.createdAt!,
      ...accountStatusFields(user),
    };
    return data;
  }
}
