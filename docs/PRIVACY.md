# Derechos del titular: acceso y supresión (Ley 1581 de 2012)

Decisión de producto: **la persona sabe y decide**. Si pide eliminar sus datos, se le informa con claridad, tiene que
confirmarlo escribiendo una frase. **Desde ese momento la cuenta queda desactivada** y sus datos permanecen **como máximo
30 días** en el sistema antes del borrado permanente. Durante ese plazo puede volver a entrar solo para cancelar y reactivarla.
Los respaldos se vacían hasta 14 días después del borrado.

## Endpoints (autenticados, módulo `privacy`)

| Método | Ruta | Qué hace |
|---|---|---|
| `GET` | `/privacy/export` | **Acceso**: devuelve todos sus datos en JSON (3 por minuto) |
| `GET` | `/privacy/deletion` | Estado: `requested`, `requestedAt`, `scheduledAt`, `daysLeft` |
| `POST` | `/privacy/deletion` | **Supresión**: `{ "confirmation": "ELIMINAR MI CUENTA" }` desactiva la cuenta y programa el borrado (30 días como máximo) |
| `DELETE` | `/privacy/deletion` | Cancela la solicitud y **reactiva la cuenta** antes del borrado permanente |

Al solicitar: se cierran todas sus sesiones (`token_version` + tokens de refresco revocados) y la cuenta queda
**desactivada**. Mientras `users.deletion_requested_at` no sea nulo:

- Toda petición autenticada responde `403` con `error: "AccountDisabled"`, el mensaje «Tu cuenta está desactivada porque
  pediste eliminarla. Puedes reactivarla hasta el {fecha}.» y `deletionScheduledAt`. Lo aplica `AccountDisabledInterceptor`
  (global), que lee los datos que `JwtStrategy` ya cargaba en cada petición: **cero consultas adicionales**.
- Lista blanca (`@AllowPendingDeletion()`): `GET /privacy/deletion`, `DELETE /privacy/deletion`, `POST /auth/logout` y
  `GET /users/me` (el panel lo usa al recargar para saber quién es y mostrar el aviso). No se permite nada más, ni siquiera
  la exportación; para ese trámite se cancela primero. `POST /auth/refresh` no pasa por el filtro (no usa token de acceso).
- El inicio de sesión (`/auth/signin`, `/auth/google`) y la renovación siguen funcionando para poder cancelar. Sus
  respuestas, y `GET /users/me`, añaden `accountStatus` (`ACTIVE` | `DELETION_PENDING`) y `deletionScheduledAt`.
- No se conectan a las notificaciones en tiempo real, y las tareas programadas la ignoran: no se cierran sus presupuestos
  ni se crea el del mes siguiente (`budget.service`, cierre mensual) y no se le registran intereses (`interest-cron`).
- Al cancelar se limpian las dos fechas y todo vuelve a funcionar con normalidad (las sesiones se abren de nuevo con un
  inicio de sesión; la cancelación usa el token que la persona ya tiene).

**Bloqueo:** quien organiza un grupo con otras personas activas recibe `409` y debe traspasar la organización o eliminar
el grupo antes. No se decide por las demás personas.

## Qué contiene la exportación
Cuenta (sin contraseña), perfil, configuración, evidencia de consentimiento, sesiones (sin hash de token), cuentas,
ingresos, presupuestos y sus ingresos/ahorros/gastos planificados, movimientos, metas e historial, facturas, deudas y
cuentas por cobrar (con sus pagos/cobros), amistades, notificaciones, puntuaciones de salud y su participación en grupos.
**De otras personas solo se incluye el identificador interno**, nunca su correo ni su nombre.

## Qué pasa en el borrado permanente
Una tarea diaria (`AccountPurgeCron`, 03:30) borra las cuentas cuyo plazo venció, cada una en **una transacción** (si algo
falla, se deshace y se reintenta al día siguiente).

El esquema casi no tiene llaves foráneas hacia `users` (11 tablas guardan el identificador sin restricción), así que borrar
la fila de `users` **no basta**. El orden, comprobado contra la base real (102 columnas uuid revisadas, 0 registros restantes):

1. Grupos que organizaba: si queda otra persona activa, se **traspasa la organización** (primero co-organizadores, luego el
   miembro más antiguo); si no, se borra el grupo con todo lo que cuelga de él.
2. Lo **compartido con otras personas** (gastos de un grupo, aportes, reparto de gastos de viaje) se reasigna al usuario
   «**Persona eliminada**» (`00000000-0000-4000-8000-000000000000`): las cuentas de los demás no cambian y no quedan huérfanos.
3. Sale de los grupos y de los presupuestos compartidos (`budgets.partner_id`).
4. Se borran las tablas sin llave foránea (puntuaciones de salud, historial de metas, sesiones, configuración) y las
   dependencias **sin cascada** (movimientos y ahorros planificados, que PostgreSQL revisa en medio de la cascada).
5. Se borra `users`: cuentas, presupuestos, metas, facturas, deudas, amistades, notificaciones y consentimientos caen en cascada.
6. Con acceso por Google se borra también el registro de Firebase (mejor esfuerzo; si falla se registra sin el correo).

«Persona eliminada» no puede iniciar sesión (contraseña vacía, marcada como eliminada).

## Variables
| Variable | Defecto | Efecto |
|---|---|---|
| `ACCOUNT_DELETION_RETENTION_DAYS` | `30` | Días antes del borrado permanente (1 a 30). **Un valor mayor a 30 impide arrancar** (la validación de la configuración lo rechaza con un mensaje claro) |
| `ACCOUNT_PURGE_CRON` | `30 3 * * *` | Programación de la tarea de borrado |

## Pendiente de decisión legal (importante)
- **El plazo de 30 días frente a los plazos de la ley.** La Ley 1581 da 15 días hábiles para resolver un reclamo de supresión.
  Conservar los datos hasta 30 días tras la solicitud es una decisión de producto (permite arrepentirse) que **debe validar el
  abogado**; si no la acepta, basta bajar `ACCOUNT_DELETION_RETENTION_DAYS` (por ejemplo, a 15) o borrar de inmediato.
- **Evidencia de consentimiento:** se borra con la cuenta (`ON DELETE CASCADE`). El abogado decide si conservar un registro mínimo.
- **Respaldos:** los datos eliminados dejan de existir en las copias, a más tardar, 14 días después del borrado (14 días
  locales y 14 días en la copia externa cifrada; ver `docs/BACKUPS.md`). No se restauran salvo por un desastre y, si ocurre,
  se vuelve a ejecutar el borrado de las cuentas vencidas antes de reabrir el servicio. Debe constar en la política.
- **`audit_logs`** conserva la IP y el administrador que actuó (seguridad); su plazo está por definir.

## Límites conocidos
- El borrado del registro de Firebase usa el SDK de administración y **no se probó contra Firebase real** (solo con pruebas unitarias).
- La interfaz (botón de descarga, solicitud con advertencias y aviso de cuenta programada) va en un PR aparte del dashboard.
- Si una persona es la única organizadora y los demás miembros se van durante el plazo, el grupo se borra al vencer el plazo.
