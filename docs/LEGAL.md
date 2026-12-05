# Autorización de tratamiento de datos (Ley 1581 de 2012)

El servidor guarda la **evidencia** de que cada persona aceptó la Política de Tratamiento de Datos: qué versión,
cuándo, desde qué IP y con qué dispositivo. El texto de la política y de la casilla está en Notion
(«BORRADOR v2 — Política de Tratamiento de Datos»); este documento solo cubre el código.

## Interruptor

| Variable | Defecto | Efecto |
|---|---|---|
| `LEGAL_CONSENT_REQUIRED` | `false` | Si es `true`, no se crea una cuenta (por correo ni con Google) sin la versión vigente aceptada, y las personas con cuenta deben aceptarla al entrar |
| `LEGAL_POLICY_VERSION` | `2.0` | Versión vigente. Al cambiarla, todos deben volver a aceptar |

Mientras `LEGAL_CONSENT_REQUIRED` sea `false` **nada cambia para las personas usuarias**: el servidor graba la
evidencia si llega una versión válida, pero no exige nada y el frontend muestra la pantalla de siempre.

## Cómo activarlo (en este orden, a la vez)
1. Completar y revisar la política v2 (puntos pendientes en Notion) y publicarla en `/privacy` del dashboard.
2. Desplegar servidor y dashboard con este cambio.
3. Poner `LEGAL_CONSENT_REQUIRED=true` en el `.env` del servidor y reiniciar. La casilla aparece en el registro y
   las personas existentes ven un aviso que deben aceptar para seguir.

Publicar la política y activar la casilla **a la vez** evita que la autorización apunte a un texto que no existe.

## Endpoints
- `GET /legal/versions` (público): `{ policyVersion, consentRequired }`.
- `GET /legal/consent` (autenticado): estado de la persona (`accepted`, `acceptedVersion`, `needsAcceptance`).
- `POST /legal/consent { version }` (autenticado): acepta la versión vigente. Idempotente; rechaza versiones viejas.
- `POST /auth/signup` y `POST /auth/google` aceptan `acceptedPolicyVersion`. Con el interruptor encendido, una cuenta
  nueva sin la versión vigente recibe `400` con `error: "ConsentRequired"` (código estable que usa el frontend).

## Datos guardados (`user_consents`)
Usuario, tipo (`privacy_policy`), versión, fecha y hora, IP (máx. 64), agente de usuario (máx. 255) y fecha de
revocación (reservada). La clave foránea es `ON DELETE CASCADE`: **al eliminar una cuenta se borra también su
evidencia**. Qué conservar tras una supresión es una decisión para el abogado.

## Limitaciones conocidas
- **La IP guardada es la que ve el servidor.** Mientras el BFF de Nuxt no reenvíe la IP real del cliente
  (`X-Forwarded-For`) y `TRUST_PROXY` no esté configurado para esa cadena de proxies, la IP de la evidencia será
  la del BFF y no la de la persona. Es el mismo pendiente del límite de tasa por IP.
- El flujo de **Google** (cuenta nueva) pide la casilla después del popup y reutiliza las mismas credenciales
  de Google; no se ha probado de punta a punta porque requiere un token real de Firebase.
- Aún no hay revocación desde la aplicación: se hace por correo (procedimiento en Notion).
- Los **Términos y Condiciones** no existen todavía y no tienen su propia aceptación.

## Aceptaciones del registro (tabla `consents`)

Independiente del interruptor `LEGAL_CONSENT_REQUIRED`: **siempre** se exigen, al crear la cuenta por correo
(`POST /auth/signup`) y al crearla con Google (`POST /auth/google`, solo cuando el usuario no existe), dos
aceptaciones. Quien ya existe en Google inicia sesión sin enviar nada.

| Campo del cuerpo | Tipo | Regla |
|---|---|---|
| `acceptedDataProcessing` | boolean | debe ser exactamente `true` |
| `dataProcessingVersion` | string | debe ser la vigente (`CONSENT_DATA_PROCESSING_VERSION`, por defecto `2.0`) |
| `acceptedAdultAndTerms` | boolean | debe ser exactamente `true` |
| `adultAndTermsVersion` | string | debe ser la vigente (`CONSENT_ADULT_TERMS_VERSION`, por defecto `1.0`) |

En Google van dentro de `data`, junto a `idToken` y `name`. Las versiones vigentes salen de la configuración (ver abajo) y las expone `GET /legal/versions`. Errores 400, todos en español: faltan casillas
(`error: "ConsentsRequired"` o `"BadRequest"` si lo rechaza el DTO) y versión desactualizada
(`error: "ConsentVersionOutdated"`: el cliente debe recargar los textos).

Se guarda una fila por aceptación en `consents`: usuario, tipo (`data_processing`, `adult_and_terms`), versión,
momento (`signup_email`, `signup_google`, `reaceptacion`), fecha UTC puesta por la base de datos, IP y agente de
usuario y entorno (`environment`). Las filas nunca se editan.

**`consents` no tiene llave foránea a `users` y el borrado de cuenta NO la toca**: qué evidencia se conserva tras
eliminar la cuenta lo decide el abogado. No agregarla a `AccountDeletionService.purgeUser` sin esa decisión.

### Interruptor `CONSENTS_REQUIRED` (aceptaciones del registro)

| Valor | Efecto |
|---|---|
| falta, vacío o cualquiera distinto de `false` | **Encendido** (es el valor por defecto: producción nunca queda sin exigirlas). Los cuatro campos son obligatorios |
| `false` | Los cuatro campos son **opcionales**. Si no llega ninguno el registro pasa y no se guarda nada. Si llega alguno se valida TODO igual que encendido (los dos `true` y las dos versiones vigentes; si no, 400) y se guardan las dos filas en `consents` |

Con el interruptor apagado los campos siguen declarados en los DTO (por `forbidNonWhitelisted`) y `acceptedAt`
sigue prohibido. Se valida con Joi (boolean) al arrancar. Sirve solo para el orden de despliegue servidor →
dashboard: apagarlo mientras el dashboard no envía las casillas y volver a encenderlo (o quitar la variable) al
desplegarlo.

**Dónde se cambia en app-dev (según el repo):** el servidor lee el `.env` de su carpeta de despliegue,
`/var/www/intranet/mi-comodoro-server/.env` (`deploy-develop.yaml` lo copia a la carpeta de trabajo para migrar
y la app lo carga desde `process.cwd()`); `ecosystem.config.js` solo fija `NODE_ENV`. No hay variables ni
secretos de GitHub involucrados. Para cambiarla hay que editar ese archivo en el servidor y reiniciar PM2
(`pm2 restart mi-comodoro-server --update-env`, o un nuevo despliegue, que hace `pm2 delete` + `pm2 start`). El
repo no permite saber quién tiene acceso al servidor ni si hay otra forma de editarlo.

### Versiones y entorno configurables

| Variable | Por defecto | Efecto |
|---|---|---|
| `CONSENT_DATA_PROCESSING_VERSION` | `2.0` | Versión vigente de la autorización de datos (texto no vacío, máx. 20) |
| `CONSENT_ADULT_TERMS_VERSION` | `1.0` | Versión vigente de mayoría de edad y términos (texto no vacío, máx. 20) |
| `APP_ENVIRONMENT` | `production` si `NODE_ENV=production`; `dev` en otro caso | `dev` o `production`; se guarda en `consents.environment` |

Sin definir ninguna, el comportamiento es el de siempre. `policyVersion` (`LEGAL_POLICY_VERSION`) es otro
mecanismo y no cambia.

- **Fallo al arrancar:** con `APP_ENVIRONMENT=production` (o sin la variable y `NODE_ENV=production`), si alguna
  de las dos versiones empieza por «borrador» (sin importar mayúsculas) la app no arranca y lo dice en español.
- **Aviso:** en `dev` con versiones de borrador se escribe un `warn` en el log (sin datos personales).
- **`consents.environment`:** `dev`, `production` o `NULL`. Las filas anteriores a la migración
  `20260610000017` no llevan marcador (`NULL`) y se identifican por `created_at` anterior al despliegue de este
  cambio.

**app-dev:** en el `.env` del servidor (`/var/www/intranet/mi-comodoro-server/.env`) poner
`CONSENT_DATA_PROCESSING_VERSION=borrador-dev`, `CONSENT_ADULT_TERMS_VERSION=borrador-dev` y
`APP_ENVIRONMENT=dev`, y reiniciar con `pm2 restart mi-comodoro-server --update-env`. El dashboard debe leer
las versiones de `GET /legal/versions`.

**Antes de la primera invitación**, las filas de pruebas deben borrarse o invalidarse (el borrado de cuenta no
las toca). Consulta de apoyo, sin ejecutarla a ciegas: revisar primero con
`SELECT environment, count(*) FROM consents GROUP BY 1;` y, para las de prueba, filtrar por
`environment = 'dev'` o por `environment IS NULL AND created_at < '<fecha del despliegue>'`. Qué se borra o
se conserva lo decide el abogado.
