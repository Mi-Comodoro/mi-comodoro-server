# Variables con valor por defecto

Si una de estas variables falta (o está vacía), la API arranca igual con el defecto y lo avisa con **un solo WARN** al iniciar (solo los nombres, nunca los valores). El valor real se carga en el `.env` del entorno (ver `.env.example`).

| Variable         | Defecto                                                                                                  | Dónde cargar el real                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `APP_NAME`       | `mi-comodoro-server`                                                                                     | `.env` del entorno                                                       |
| `APP_URL`        | `http://localhost:<APP_PORT>`                                                                            | `.env` del entorno (solo se expone en la configuración; no arma enlaces) |
| `SWAGGER_URL`    | `<APP_URL>/api-docs`                                                                                     | `.env` del entorno                                                       |
| `JWT_EXPIRES_IN` | `15m` (formato `15m`, `1h`, `7d`; uno inválido impide arrancar)                                          | `.env` del entorno                                                       |
| `FRONTEND_URL`   | `http://localhost:3000` solo fuera de producción; **en producción es obligatoria** y sin ella no arranca | `.env` del entorno                                                       |

Sin defecto (siguen obligatorias): `APP_PORT`, `NODE_ENV`, `JWT_SECRET`, `DB_HOST`, `DB_USER`, `DB_NAME`, `DB_PASSWORD`, `FB_*` y, con `MAIL_ENABLED=true`, `RESEND_API_KEY`, `MAIL_FROM` y `MAIL_LINK_BASE_URL`.

Código: `src/core/config/env-defaults.ts`.
