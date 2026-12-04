# Respaldos y restauración de la base de datos

La base de datos guarda datos financieros y personales de las personas usuarias. Perderla, o no poder
recuperarla, es el peor incidente posible. Este documento define cómo se respalda, cómo se comprueba que
el respaldo sirve y qué hacer si hay que restaurar.

> Estado: los scripts (respaldo cifrado, subida a Cloudflare R2, restauración semanal y mensual) están probados
> en local con `scripts/db/selftest.sh`: claves de prueba, base temporal y un destino rclone local en lugar de R2.
> **Falta instalarlos y probarlos en el servidor y contra el bucket real** (secciones 2 y 5): hasta que se ejecute
> la primera prueba allí, no hay evidencia de que los respaldos de producción funcionen.

## 1. Objetivos

| Objetivo | Valor | Significado |
|---|---|---|
| **RPO** (cuántos datos se pueden perder) | ≤ 24 h | respaldo diario |
| **RTO** (cuánto tarda volver a operar) | medido en cada prueba | `restore-test.sh` imprime el tiempo de restauración y el total |
| Retención local | 14 días | `RETENTION_DAYS` |
| Retención en la copia externa | 14 días | `OFFSITE_RETENTION_DAYS` + regla de ciclo de vida del bucket (sección 2, paso 7) |
| Copia fuera del servidor | obligatoria, **siempre cifrada** | un respaldo en el mismo disco no protege si el disco falla |

24 horas de RPO es razonable para la beta. Cuando haya usuarios que registran movimientos a diario y
miles de ellos, el siguiente paso es archivado continuo de WAL con recuperación a un punto en el tiempo
(PITR), normalmente con Postgres administrado. Los respaldos lógicos de este documento seguirán siendo
útiles para migrar y para recuperar tablas concretas.

### Cómo funciona

```
pg_dump → verificación → [local: .dump, permisos 600]
                       → cifrado con age (clave PÚBLICA) → .dump.age + .sha256
                       → rclone → bucket privado de Cloudflare R2
```

- **Cifrado con age.** En el servidor solo está la clave **pública** (`AGE_RECIPIENT`, empieza por `age1`). Con ella se
  puede cifrar pero **no descifrar**. La clave **privada** la guarda solo el propietario: nunca en el servidor, nunca en
  el repositorio, nunca en un chat. Si se pierde la privada, **los respaldos de la copia externa son irrecuperables**.
- **El servidor nunca sube un dump sin cifrar.** Si hay copia externa (`BACKUP_OFFSITE_DEST`) y falta `AGE_RECIPIENT`,
  `backup.sh` falla antes de volcar nada. También rechaza una clave que parezca privada.
- **La copia local no está cifrada**: es un `.dump` con permisos `600` en una carpeta `700`, en el mismo disco que la
  base (la misma exposición que la propia base). Permite la prueba semanal sin tener la clave privada en el servidor.

## 2. Guía paso a paso para el propietario (una sola vez)

Todo en el servidor se hace con el usuario que corre el runner y la aplicación (`jarvis`) y **no necesita `sudo`**:
los respaldos viven en `~/backups/mi-comodoro` y el cron es el del propio usuario. La única excepción posible es
`pg_dump`, si no estuviera instalado: lo instala una sola vez alguien con `sudo`.

### Paso 1. Crear el bucket privado en Cloudflare R2

1. En el panel de Cloudflare: **R2 Object Storage → Create bucket**. Nombre, por ejemplo, `mi-comodoro-respaldos`.
2. Déjalo **privado**: no actives el acceso público (`r2.dev`) ni dominios personalizados.
3. Anota el **Account ID** (aparece en la página de R2). No es secreto, pero tampoco lo pegues en chats ni en el repo.

### Paso 2. Crear un token S3 limitado a ESE bucket

1. **R2 → Manage R2 API Tokens → Create API token**.
2. Permiso **Object Read & Write**, y en *Specify bucket(s)* elige **solo** `mi-comodoro-respaldos`.
   Nada de «Admin» ni de «todos los buckets».
3. Al crearlo se muestran una sola vez el **Access Key ID** y el **Secret Access Key**. Cópialos directamente en el
   paso 6; no los guardes en notas, correos ni chats. Si se exponen, **revoca el token** en el panel y crea otro.
4. Opcional y recomendado para la prueba mensual en otra máquina: un segundo token **Object Read only** sobre el mismo
   bucket, para que esa máquina pueda bajar pero no borrar.

### Paso 3. Instalar `age` y `rclone` sin sudo (binarios en `~/bin`)

```bash
export PATH="$HOME/bin:$PATH"
mkdir -p ~/bin && cd "$(mktemp -d)"

# rclone: comprueba el checksum contra el archivo SHA256SUMS de la misma versión
V="$(curl -fsSL https://downloads.rclone.org/version.txt | awk '{print $2}')"
curl -fsSLO "https://downloads.rclone.org/$V/rclone-$V-linux-amd64.zip"
curl -fsSLO "https://downloads.rclone.org/$V/SHA256SUMS"
grep "rclone-$V-linux-amd64.zip" SHA256SUMS | sha256sum -c -
unzip -o "rclone-$V-linux-amd64.zip" && cp "rclone-$V-linux-amd64/rclone" ~/bin/ && chmod +x ~/bin/rclone

# age: bajar de https://github.com/FiloSottile/age/releases (archivo age-vX.Y.Z-linux-amd64.tar.gz)
# y comprobar su SHA-256 con el «digest» que muestra GitHub junto al archivo en esa página
tar xzf age-v*-linux-amd64.tar.gz && cp age/age age/age-keygen ~/bin/ && chmod +x ~/bin/age ~/bin/age-keygen

rclone version | head -1 && age --version
```

Si el servidor es ARM, usa los archivos `linux-arm64`. `age-keygen` solo hace falta en la máquina del propietario
(paso 4); en el servidor basta `age`.

### Paso 4. Generar la clave age (en TU máquina, no en el servidor)

```bash
age-keygen -o mi-comodoro-age.key
# Imprime: «Public key: age1...»  ← esta es la ÚNICA parte que va al servidor
```

- El archivo `mi-comodoro-age.key` contiene la clave **privada** (línea `AGE-SECRET-KEY-...`).
- **Guarda la privada fuera del servidor**: en el gestor de contraseñas (como nota segura o adjunto) **y** una copia
  en papel (imprime o copia a mano la línea `AGE-SECRET-KEY-...`) en un lugar físico seguro. Dos copias independientes:
  si pierdes ambas, no hay forma de recuperar los respaldos cifrados.
- Después de guardarla, borra el archivo de tu disco si no lo necesitas a mano (`shred -u` o equivalente), o déjalo
  solo en un volumen cifrado.
- Anota la **clave pública** (`age1...`): es la que se pone en el servidor. La pública no es secreta.
- Prueba antes de confiar: `echo hola | age -r age1... | age -d -i mi-comodoro-age.key` debe imprimir `hola`.

### Paso 5. Poner SOLO la pública en el servidor y la carpeta de respaldos

```bash
mkdir -p ~/backups/mi-comodoro && chmod 700 ~/backups/mi-comodoro
mkdir -p ~/.config/mi-comodoro && chmod 700 ~/.config/mi-comodoro
cat > ~/.config/mi-comodoro/backup.env <<'EOF'
PGHOST=127.0.0.1
PGUSER=USUARIO
PGDATABASE=NOMBRE_BASE
BACKUP_OFFSITE_DEST=r2:mi-comodoro-respaldos/db
AGE_RECIPIENT=age1...SOLO_LA_PUBLICA
BACKUP_PING_URL=https://hc-ping.com/TU-UUID
EOF
chmod 600 ~/.config/mi-comodoro/backup.env

# Contraseña de Postgres fuera del entorno: ~/.pgpass  (host:puerto:base:usuario:contraseña)
echo "127.0.0.1:5432:NOMBRE_BASE:USUARIO:CONTRASEÑA" >> ~/.pgpass && chmod 600 ~/.pgpass
```

`backup.env` no contiene secretos de R2 ni la clave privada; `BACKUP_PING_URL` sí es semiprivada (cualquiera con la
URL puede enviar avisos), por eso el `600`. **No subas este archivo al repositorio.**

### Paso 6. Configurar el remoto rclone (las credenciales solo en el servidor)

```bash
rclone config
#  n) New remote → nombre: r2 → tipo: s3 → provider: Cloudflare
#  access_key_id / secret_access_key: los del paso 2 (se teclean aquí, no en un chat ni en un script)
#  endpoint: https://<ACCOUNT_ID>.r2.cloudflarestorage.com
#  region: auto
chmod 600 ~/.config/rclone/rclone.conf
```

Como el token está limitado a un bucket y no puede crear buckets, añade `no_check_bucket = true` al remoto en
`~/.config/rclone/rclone.conf` (si no, rclone intenta crear el bucket y falla con «access denied»). Las credenciales
viven **solo** en ese archivo del servidor. Comprueba: `rclone lsd r2:` puede dar error de permisos (el token no lista
buckets); lo que importa es `rclone lsf r2:mi-comodoro-respaldos` y que el primer respaldo suba.

### Paso 7. Regla de ciclo de vida de 14 días en el bucket

`backup.sh` ya borra de la copia externa lo que supere 14 días (`rclone delete --min-age 14d`), pero eso depende de
que el script corra. Hace falta además una regla del propio bucket que actúe aunque el script falle:

1. **R2 → tu bucket → Settings → Object lifecycle rules → Add rule**.
2. Acción: eliminar objetos **14 días** después de subirse, para todo el bucket (sin prefijo).
3. Si el bucket tuviera **versiones** de objetos, la regla debe incluir también las versiones no vigentes. Comprueba
   en el panel si esa opción existe para tu bucket: no lo doy por hecho.

**Esta regla no está creada todavía**: hasta que la crees y verifiques en el panel, la retención externa depende solo
del script. Anótalo en Notion cuando esté hecha.

### Paso 8. Monitor con healthchecks.io

1. Crea un chequeo con periodo de **1 día** y gracia de **2 horas**, con aviso a tu correo o móvil.
2. Copia su URL de ping en `BACKUP_PING_URL` (paso 5). `backup.sh` avisa **solo si todo salió bien**: si el aviso no
   llega, el monitor alerta.

### Paso 9. Primera prueba a mano y programación

Los scripts viajan con cada despliegue a `/var/www/intranet/mi-comodoro-server/scripts/db/`, así que el cron siempre
usa la versión desplegada.

```bash
cd /var/www/intranet/mi-comodoro-server
set -a; . ~/.config/mi-comodoro/backup.env; set +a
export PATH="$HOME/bin:$PATH"
bash scripts/db/backup.sh                    # debe terminar en «Copia externa OK (cifrada)»
bash scripts/db/restore-test.sh --modo semanal   # debe terminar en «RESTAURACIÓN OK»
```

Después la **prueba mensual desde cero** (sección 3) y, solo entonces, el cron del usuario (`crontab -e`, sin sudo):

```cron
PATH=/home/jarvis/bin:/usr/local/bin:/usr/bin:/bin
# Respaldo diario 03:00 y prueba de restauración semanal los domingos 04:00 (hora del servidor)
0 3 * * *  cd /var/www/intranet/mi-comodoro-server && set -a && . $HOME/.config/mi-comodoro/backup.env && set +a && bash scripts/db/backup.sh >> $HOME/backups/mi-comodoro-backup.log 2>&1
0 4 * * 0  cd /var/www/intranet/mi-comodoro-server && set -a && . $HOME/.config/mi-comodoro/backup.env && set +a && bash scripts/db/restore-test.sh --modo semanal >> $HOME/backups/mi-comodoro-backup.log 2>&1
```

Nota: cron usa `/bin/sh`; si `set -a` / `.` fallan en tu servidor, pon `SHELL=/bin/bash` al inicio del crontab.

### Datos que debe confirmar del servidor antes de empezar

1. Versión de Postgres y de `pg_dump` (`psql --version`, `pg_dump --version`): `pg_dump` debe ser igual o mayor que el servidor.
2. Tamaño de la base (`SELECT pg_size_pretty(pg_database_size(current_database()))`): da el tamaño aproximado del respaldo y el RTO esperado.
3. Si el cron del usuario está disponible y si `rclone` y `age` ya están instalados (`command -v rclone age`).
4. Espacio libre en disco (`df -h ~`): caben 14 respaldos locales más el cifrado temporal.
5. Salida a Internet estable hacia `*.r2.cloudflarestorage.com` y `hc-ping.com`.

## 3. Qué hace cada script

- `scripts/db/backup.sh`: `pg_dump` en formato custom comprimido → archivo temporal → comprueba que es un respaldo
  legible y que contiene datos → lo renombra y escribe su `.sha256`. Con `BACKUP_OFFSITE_DEST`: cifra con `age`
  (`AGE_RECIPIENT`), escribe el checksum del archivo cifrado, lo sube con rclone, comprueba el tamaño en destino y borra
  de la copia externa lo que supere `OFFSITE_RETENTION_DAYS` (14). Borra los locales con más de `RETENTION_DAYS` (14) y
  avisa al monitor solo si todo salió bien. Permisos `600` en archivos y `700` en la carpeta. No imprime contraseñas, la
  URL del monitor, claves ni el destino del bucket. Falla con código distinto de 0 si algo sale mal.
- `scripts/db/restore-test.sh`: restaura en `restore_test_<fecha>`, compara conteos de tablas clave con el origen, mide
  el tiempo (restauración y total) y borra la base temporal y los archivos descifrados. **Nunca toca la base de producción.**
  - `--modo semanal` (por defecto): usa el último respaldo **local** (`.dump`), verifica su checksum y el del `.age`
    del mismo día. No necesita la clave privada, así que corre sin problema en el cron del servidor.
  - `--modo mensual`: «desde cero». Baja el último `.dump.age` **del bucket**, verifica su checksum, lo descifra con la
    clave privada y lo restaura. Hay que correrlo en **otra máquina** (la del propietario o una de prueba), nunca en el
    servidor, para demostrar que la copia externa más la clave privada bastan para recuperarse:

    ```bash
    # En OTRA máquina con age, rclone, psql y un Postgres local de prueba
    rclone config                         # remoto r2 (de preferencia con el token de solo lectura)
    PGHOST=127.0.0.1 PGUSER=... \
    BACKUP_OFFSITE_DEST="r2:mi-comodoro-respaldos/db" \
    AGE_IDENTITY_FILE=/ruta/a/mi-comodoro-age.key \
      bash scripts/db/restore-test.sh --modo mensual
    ```

    `AGE_IDENTITY_FILE` es una **ruta**: el script lee el archivo pero no lo copia ni lo imprime. En otra máquina no hay
    base de origen: la prueba exige que la restauración tenga tablas y la tabla `users`, y muestra los conteos. Tras la
    prueba, borra la clave de esa máquina si no es tu equipo habitual.
- `scripts/db/selftest.sh`: autoprueba local de todo lo anterior (claves de prueba, base temporal, destino rclone local,
  dump dañado, falta de `AGE_RECIPIENT`, retención). Córrelo después de tocar los scripts: `bash scripts/db/selftest.sh`.

## 4. Restaurar de verdad (incidente)

1. **Parar escrituras**: `pm2 stop mi-comodoro-server` (y el frontend si se quiere mostrar mantenimiento).
2. **Elegir el respaldo**: el más reciente en `~/backups/mi-comodoro` (`.dump`) o, si el disco se perdió, bajar el
   `.dump.age` y su `.sha256` del bucket (`rclone copy r2:mi-comodoro-respaldos/db/ARCHIVO.dump.age ~/backups/mi-comodoro/`),
   verificar `sha256sum -c` y descifrar con la clave privada **desde una máquina de confianza**:
   `age -d -i /ruta/a/mi-comodoro-age.key -o ARCHIVO.dump ARCHIVO.dump.age`. Si hay que descifrar en el servidor nuevo,
   copia la clave privada solo mientras dura el paso y bórrala después.
3. **Si la base original sigue existiendo**, conservarla renombrada antes de tocar nada:
   `psql -d postgres -c 'ALTER DATABASE NOMBRE_BASE RENAME TO NOMBRE_BASE_viejo'` (requiere que no haya conexiones).
4. **Restaurar** en una base nueva con el mismo nombre:
   ```bash
   psql -d postgres -c 'CREATE DATABASE NOMBRE_BASE'
   pg_restore --no-owner --no-privileges --exit-on-error --dbname=NOMBRE_BASE ~/backups/mi-comodoro/ARCHIVO.dump
   ```
5. **Aplicar migraciones pendientes** si el respaldo es anterior a un despliegue: `pnpm migration:run`.
6. **Reborrar las cuentas eliminadas (obligatorio, ANTES de reabrir el servicio).** Un respaldo trae cuentas que se
   borraron después de haberse hecho. Con el servicio parado, ejecuta el borrado permanente de las cuentas cuyo plazo ya
   venció, con la misma lógica de la tarea diaria (`AccountPurgeCron` → `AccountDeletionService.purgeDue`):
   ```bash
   cd /var/www/intranet/mi-comodoro-server      # con el .env de la aplicación (base y credenciales de Firebase)
   pnpm purge:accounts:prod                     # = node dist/src/scripts/purge-due-accounts.js
   ```
   (En desarrollo: `pnpm purge:accounts`.) Repite el borrado por tandas de 50 hasta que no quede ninguna y termina con
   código distinto de 0 si alguna falló: en ese caso **no abras el servicio** hasta resolverlo (la salida del error
   aparece en el log). Qué cubre y qué no:
   - Cubre las cuentas cuya solicitud de eliminación **ya estaba en el respaldo** y cuyo plazo venció (incluidas las que
     se purgaron después del respaldo): siguen marcadas en `users.deletion_scheduled_at` y se borran. También borra su
     registro de Firebase si entraron con Google.
   - **No cubre** las solicitudes de eliminación hechas **después** del respaldo: no están en la base restaurada. Búscalas
     en los logs de la aplicación (mensaje «Eliminación programada para el usuario …», ver `docs/LOGS.md`) o en los
     reclamos recibidos y vuelve a aplicarlas antes de reabrir.
   - Las cuentas con plazo todavía vigente siguen desactivadas (no pueden iniciar sesión salvo para cancelar) y las
     borra la tarea diaria cuando venza.
   - No hay otro punto de entrada interno (endpoint o comando) para esto: el script `src/scripts/purge-due-accounts.ts`
     existe para este paso. Si falla en el servidor, el paso manual equivalente es llamar a `purgeDue()` desde un
     contexto de la aplicación, no borrar filas a mano: el esquema casi no tiene llaves foráneas hacia `users` y un
     `DELETE` directo dejaría datos huérfanos.
7. **Arrancar** `pm2 start mi-comodoro-server` y comprobar `/api/v1/health` y un inicio de sesión.
8. **Registrar el incidente**: causa, hora, datos perdidos (diferencia entre la hora del respaldo y la del fallo) y decisiones.
   Si hubo pérdida o exposición de datos personales, activa el plan de incidentes (ver la revisión legal).

## 5. Qué hay que verificar y quién lo hace

| Qué | Cuándo | Evidencia |
|---|---|---|
| Crear bucket, token limitado, claves age, remoto rclone y regla de 14 días (sección 2) | antes de abrir la beta | el propietario; anotar en Notion |
| Primera prueba de restauración en el servidor (`--modo semanal`) | antes de abrir la beta | salida `RESTAURACIÓN OK` + RTO medido |
| Primera prueba mensual desde cero en otra máquina (`--modo mensual`) | antes de abrir la beta y luego cada mes | salida `RESTAURACIÓN OK` + RTO total |
| Prueba semanal automática (cron) | cada domingo | línea en `~/backups/mi-comodoro-backup.log` |
| Alerta si falta el respaldo diario | continua | monitor (healthchecks.io o similar) |
| `bash scripts/db/selftest.sh` | al cambiar los scripts | 29 pruebas correctas |
| Prueba manual completa de la sección 4 en un servidor de prueba (incluye el reborrado) | cada 6 meses | acta breve en Notion |

## 6. Pendiente / límites conocidos

- **Retención y eliminación de datos (Ley 1581).** Los datos de una cuenta eliminada dejan de existir en las copias, a más
  tardar, **14 días después del borrado**: local por `RETENTION_DAYS=14`, externa por `OFFSITE_RETENTION_DAYS=14` y por la
  regla de ciclo de vida del bucket (que el propietario debe crear, sección 2, paso 7). No se promete un plazo menor ni
  que existan copias fuera de estas. Tras una restauración se reborran las cuentas vencidas (sección 4, paso 6).
  Esto debe constar en la política de privacidad (`docs/PRIVACY.md`).
- Los respaldos **externos** están cifrados con age (la privada solo la tiene el propietario). La copia **local** no está
  cifrada (ver «Cómo funciona»): depende de los permisos `600/700` y de que el servidor esté protegido.
- Perder la clave privada age deja sin valor los respaldos externos: por eso hay dos copias (gestor y papel).
- El respaldo es lógico y diario (RPO 24 h); no hay recuperación a un punto en el tiempo.
- La retención externa depende de `rclone delete` y de la regla del bucket. Hasta que el propietario cree y verifique la
  regla, solo existe la del script.
- Un respaldo restaurado en otra máquina trae los datos reales: tratar esa máquina con el mismo cuidado que producción
  y borrar de allí la base temporal, los descifrados y la clave privada al terminar.
