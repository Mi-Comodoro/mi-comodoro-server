import { MIGRATIONS } from '../migrations.registry';
import {
  SHORTEN_PENDING_DELETIONS_SQL,
  ShortenPendingAccountDeletions20260610000015,
} from '../migrations/20260610000015-ShortenPendingAccountDeletions';

describe('ShortenPendingAccountDeletions', () => {
  const sql = SHORTEN_PENDING_DELETIONS_SQL.replace(/\s+/g, ' ').trim();

  it('está en el registro de migraciones', () => {
    expect(MIGRATIONS).toContain(ShortenPendingAccountDeletions20260610000015);
  });

  it('acorta a 30 días desde ahora solo las solicitudes pendientes que pasan de 30 días', () => {
    expect(sql).toBe(
      "UPDATE users SET deletion_scheduled_at = LEAST(deletion_scheduled_at, now() + interval '30 days') " +
        "WHERE deletion_requested_at IS NOT NULL AND deletion_scheduled_at > now() + interval '30 days'",
    );
  });

  it('up ejecuta la consulta y down no toca nada (las fechas anteriores no se pueden restaurar)', async () => {
    const queryRunner = { query: jest.fn() };
    const migration = new ShortenPendingAccountDeletions20260610000015();

    await migration.up(queryRunner as never);
    expect(queryRunner.query).toHaveBeenCalledWith(SHORTEN_PENDING_DELETIONS_SQL);

    await migration.down();
    expect(queryRunner.query).toHaveBeenCalledTimes(1);
  });
});
