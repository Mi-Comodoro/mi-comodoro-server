import { NestFactory } from '@nestjs/core';

import { AccountDeletionService } from '../modules/api/modules/privacy/application/services/account-deletion.service';
import { AppModule } from '../modules/app.module';

/**
 * Borrado permanente de las cuentas cuyo plazo de eliminación ya venció.
 *
 * Es la misma lógica de la tarea diaria (AccountPurgeCron -> AccountDeletionService.purgeDue), pero
 * ejecutada a demanda. Se usa DESPUÉS de restaurar un respaldo y ANTES de reabrir el servicio
 * (docs/BACKUPS.md, sección 4): un respaldo puede traer cuentas que ya se habían borrado.
 *
 * purgeDue procesa un máximo de 50 cuentas por llamada, así que se repite hasta que no quede ninguna.
 * Termina con código distinto de 0 si alguna cuenta no se pudo borrar.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  let purged = 0;
  let failed = 0;
  try {
    const service = app.get(AccountDeletionService, { strict: false });
    for (;;) {
      const result = await service.purgeDue();
      purged += result.purged;
      failed += result.failed;
      // Sin avances no se repite: evita un ciclo infinito si una cuenta falla siempre
      if (result.purged === 0) break;
    }
  } finally {
    await app.close();
  }
  console.log(`Borrado permanente: ${purged} cuentas borradas, ${failed} con error`);
  process.exit(failed > 0 ? 1 : 0);
}

bootstrap().catch((error) => {
  console.error('Falló el borrado permanente:', String(error));
  process.exit(1);
});
