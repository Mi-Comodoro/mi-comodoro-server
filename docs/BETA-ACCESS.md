# Acceso a la beta cerrada

La beta es por invitación. Una persona pide acceso desde la landing, un admin lo aprueba en el panel y recibe un enlace de un solo uso para registrarse.

## Flujo

1. **Solicitud** (`POST /beta-access/requests`, público). Guarda correo, versión de la política y la fecha que pone la base de datos. No guarda IP ni nombre. Responde siempre `202 { received: true }`, también si el correo ya había pedido (no revela quién pidió). Un campo trampa (`website`) descarta bots sin avisarles. Límite de 5 solicitudes por minuto por IP.
2. **Aprobación** (admin, `POST /admin/beta-access/:id/approve`). Genera un token de 32 bytes, guarda solo su hash SHA-256 y devuelve el token **una vez**. Vence a los 14 días (`beta_invite_days`). Volver a aprobar una solicitud ya aprobada emite un token nuevo y deja sin valor el anterior; no consume cupo. Queda registro en la auditoría (sin el correo). Después de guardar la aprobación se envía la invitación por correo (ver «Correo de invitación»); si el envío falla, la aprobación sigue valiendo y el admin aún recibe el token para copiarlo a mano.
3. **Registro** con `inviteToken` en `POST /auth/signup` o `POST /auth/google` (cuenta nueva). La invitación debe estar aprobada, vigente y emitida para ese mismo correo. Al crearse la cuenta la solicitud pasa a `registered`, **se borra el correo de la solicitud** y se guarda el id de la cuenta.
4. `GET /beta-access/invitations/:token` (público) devuelve el correo para precargar el registro; un token inválido, vencido o usado responde siempre `404`.

## Interruptor

`BETA_INVITE_REQUIRED` (por defecto `false`). Apagado, el registro funciona como siempre (y una invitación válida igual se marca como usada). Encendido, sin invitación el registro responde `403` con `error: "BetaInviteRequired"`. Activarlo **solo cuando el dashboard (registro con invitación) y la landing (formulario) estén desplegados**; si no, nadie podría registrarse.

## Cupo

`beta_max_users` en Admin > Configuración (por defecto 10) limita las aprobaciones: cuentan las solicitudes `approved` y `registered`. Aprobar con el cupo lleno responde `409`. `GET /admin/beta-access/summary` devuelve los conteos.

## Retención y privacidad

Finalidad única: gestionar el acceso a la beta. Un cron diario (04:00) borra:

| Estado | Se borra |
|---|---|
| Rechazada | a los 30 días de la decisión |
| Pendiente sin respuesta | a los 12 meses |
| Aprobada con invitación vencida y sin usar | 30 días después de vencer |
| Registrada | no tiene correo; se borra con la cuenta (`AccountDeletionService`) |

La solicitud de una persona registrada entra en «descargar mis datos» como `betaAccess` (versión, fechas), sin correo. Ver `docs/PRIVACY.md` y `docs/LEGAL.md`. Los plazos son una propuesta pendiente de revisión legal y viven en `RETENTION_DAYS` (`beta-access.config.ts`).

## Endpoints de admin

Solo `admin` y `super_admin` (`AdminGuard`): `GET /admin/beta-access?status=`, `GET /admin/beta-access/summary`, `POST /admin/beta-access/:id/approve`, `POST /admin/beta-access/:id/reject`. Ninguna respuesta de listado incluye el hash ni el token.

## Correo de invitación

Módulo `src/modules/api/modules/mail`: puerto `MailSender` (`send` devuelve `sent | failed | skipped` y nunca lanza) con dos adaptadores. `LogOnlyMailSender` no envía nada y registra el tipo de correo y el destinatario enmascarado (`a***@e***.com`); es el que se usa si `MAIL_ENABLED` no es `true`. `ResendMailSender` llama a `POST https://api.resend.com/emails` con `fetch` nativo (tiempo máximo 10 s); ante un error solo registra el código HTTP. Nunca se registran la clave, el token ni el cuerpo.

Variables (solo nombres en `.env.example`): `MAIL_ENABLED` (apagado por defecto), `RESEND_API_KEY`, `MAIL_FROM` (sin valor por defecto), `MAIL_LINK_BASE_URL` (los tres obligatorios con `MAIL_ENABLED=true`, validados al arrancar), `MAIL_FROM_NAME` (por defecto «Mi Comodoro»), `MAIL_REPLY_TO` y `MAIL_SUPPORT_EMAIL` (opcionales; sin soporte la plantilla omite la línea de contacto).

La plantilla (`application/templates/beta-invitation.template.ts`) es una función pura `(datos) => { subject, html, text }` que escapa todo dato dinámico. Los días de vigencia salen de `beta_invite_days`. El enlace es `MAIL_LINK_BASE_URL/?invite=<token>`, igual que el que arma el dashboard.

Cada aprobación (o reaprobación) hace un solo intento y guarda en `beta_access_requests` el resultado: `invite_email_status` (`sent`, `failed`, `skipped` o nulo) e `invite_email_sent_at` (fecha del último intento, sea cual sea el resultado). No se guarda el cuerpo ni el token. Ambos campos salen en `GET /admin/beta-access` y en la respuesta de `POST /admin/beta-access/:id/approve` (`inviteEmailStatus`, `inviteEmailSentAt`).

## Pendiente

- Elegir el remitente (`MAIL_FROM`) y un dominio propio con su verificación en el proveedor; hasta entonces `MAIL_ENABLED` queda apagado y el admin copia el enlace a mano.
- Botón de reenvío y estado del correo en el panel de administración del dashboard.
- Correos de recuperar contraseña, cuenta de Google y contraseña cambiada (Fase 2).
