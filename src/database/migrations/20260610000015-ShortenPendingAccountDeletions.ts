import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Plazo máximo de eliminación de cuenta: 30 días (antes, 90 por defecto).
 *
 * Las solicitudes que ya estaban programadas con una fecha posterior se acortan para que ninguna
 * supere 30 días CONTADOS DESDE LA FECHA EN QUE CORRE ESTA MIGRACIÓN. Las que vencen antes no se
 * tocan. Es idempotente: una segunda ejecución no encuentra filas que acortar (la fecha ya es
 * <= now() + 30 días; solo se vuelve a acortar si el reloj avanzó, lo que mantiene el tope).
 *
 * Nota de numeración: la 000014 pertenece al PR de correo de la beta (#119). Si se fusiona después
 * de este PR, basta con ordenar ambos archivos y la lista de migrations.registry.ts.
 */
export const SHORTEN_PENDING_DELETIONS_SQL = `
  UPDATE users
     SET deletion_scheduled_at = LEAST(deletion_scheduled_at, now() + interval '30 days')
   WHERE deletion_requested_at IS NOT NULL
     AND deletion_scheduled_at > now() + interval '30 days'
`;

export class ShortenPendingAccountDeletions20260610000015 implements MigrationInterface {
  name = 'ShortenPendingAccountDeletions20260610000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(SHORTEN_PENDING_DELETIONS_SQL);
  }

  public async down(): Promise<void> {
    // Intencionalmente vacío: las fechas anteriores no se guardaron y no se pueden restaurar.
    // Revertir no alarga ningún plazo; las solicitudes siguen con la fecha ya acortada.
  }
}
