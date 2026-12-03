import type { DataSource } from 'typeorm';

import { type DebtBurdenStrategy, getDebtBurdenStrategy } from './debt-burden.strategy';

/** Estrategia según el país del perfil de la persona. Sin país en el perfil se usa la de referencia. */
export const findUserDebtBurdenStrategy = async (
  source: Pick<DataSource, 'query'>,
  userId: string,
): Promise<DebtBurdenStrategy> => {
  const rows = await source.query<{ country: string | null }[]>(
    'SELECT country FROM user_profile WHERE user_id = $1',
    [userId],
  );
  return getDebtBurdenStrategy(rows?.[0]?.country);
};
