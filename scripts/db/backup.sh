#!/usr/bin/env bash
# Respaldo lógico de PostgreSQL (pg_dump, formato custom, comprimido) con copia externa CIFRADA.
#
# Flujo: pg_dump -> verificación -> (si hay copia externa) cifrado con age -> checksum del cifrado ->
# subida con rclone -> retención local y externa -> aviso al monitor.
#
# La copia externa NUNCA sube un dump sin cifrar: si BACKUP_OFFSITE_DEST está definido y falta
# AGE_RECIPIENT (o age no está instalado), el script falla ANTES de hacer nada. Solo se usa la clave
# PÚBLICA (AGE_RECIPIENT). La clave privada no está en el servidor: la guarda solo el propietario.
#
# Conexión: variables estándar de libpq (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) o las DB_*
# del .env de la aplicación. La contraseña se recomienda en ~/.pgpass (chmod 600) en vez de en el
# entorno. Nunca se imprime.
#
# Variables:
#   BACKUP_DIR              destino local (por defecto ~/backups/mi-comodoro, sin necesitar sudo)
#   RETENTION_DAYS          días que se conservan los respaldos locales (por defecto 14)
#   BACKUP_OFFSITE_DEST     destino rclone (p. ej. "r2:nombre-bucket/db"); activa la copia externa
#   AGE_RECIPIENT           clave PÚBLICA age ("age1..."); obligatoria si hay copia externa
#   OFFSITE_RETENTION_DAYS  días que se conservan los respaldos externos (por defecto 14)
#   BACKUP_PING_URL         URL a la que se avisa al terminar bien (healthchecks.io o similar); opcional
#
# Uso: scripts/db/backup.sh
set -euo pipefail

PGHOST="${PGHOST:-${DB_HOST:-localhost}}"
PGPORT="${PGPORT:-${DB_PORT:-5432}}"
PGUSER="${PGUSER:-${DB_USER:-postgres}}"
PGDATABASE="${PGDATABASE:-${DB_NAME:?Falta PGDATABASE o DB_NAME}}"
[ -n "${DB_PASSWORD:-}" ] && [ -z "${PGPASSWORD:-}" ] && export PGPASSWORD="$DB_PASSWORD"
export PGHOST PGPORT PGUSER PGDATABASE

BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/mi-comodoro}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
OFFSITE_RETENTION_DAYS="${OFFSITE_RETENTION_DAYS:-14}"
BACKUP_OFFSITE_DEST="${BACKUP_OFFSITE_DEST:-}"
AGE_RECIPIENT="${AGE_RECIPIENT:-}"

log() { printf '%s [backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() { log "ERROR: $*"; exit 1; }

case "$RETENTION_DAYS$OFFSITE_RETENTION_DAYS" in
  *[!0-9]*) fail "RETENTION_DAYS y OFFSITE_RETENTION_DAYS deben ser números enteros" ;;
esac

# Comprobaciones previas de la copia externa: se falla antes de volcar nada
if [ -n "$BACKUP_OFFSITE_DEST" ]; then
  [ -n "$AGE_RECIPIENT" ] || fail "hay copia externa (BACKUP_OFFSITE_DEST) pero falta AGE_RECIPIENT: no se sube nada sin cifrar"
  case "$AGE_RECIPIENT" in
    age1*) ;;
    AGE-SECRET-KEY-*) fail "AGE_RECIPIENT parece una clave PRIVADA. Usa solo la pública (empieza por age1); la privada no debe estar en el servidor" ;;
    *) fail "AGE_RECIPIENT no es una clave pública age válida (debe empezar por age1)" ;;
  esac
  command -v age >/dev/null 2>&1 || fail "age no está instalado (ver docs/BACKUPS.md, sección 2)"
  command -v rclone >/dev/null 2>&1 || fail "BACKUP_OFFSITE_DEST está definido pero rclone no está instalado"
fi

# Los respaldos contienen datos financieros y personales: solo el dueño puede leerlos
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="${PGDATABASE}-${stamp}.dump"
final="$BACKUP_DIR/$name"
partial="${final}.partial"
encrypted="${final}.age"
trap 'rm -f "$partial" "${encrypted}.partial"' EXIT

log "Iniciando respaldo de ${PGDATABASE} en ${PGHOST}:${PGPORT}"
started=$(date +%s)
pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$partial"

# El archivo debe poder leerse como respaldo válido antes de darlo por bueno
tables=$(pg_restore --list "$partial" | grep -c ' TABLE DATA ' || true)
if [ "$tables" -lt 1 ]; then
  fail "el respaldo no contiene datos de tablas; se descarta"
fi

mv "$partial" "$final"
(cd "$BACKUP_DIR" && sha256sum "$name" > "$name.sha256")
size=$(du -h "$final" | cut -f1)
log "OK ${name} (${size}, ${tables} tablas con datos, $(( $(date +%s) - started )) s)"

# Copia fuera del servidor: un respaldo en el mismo disco no protege contra la pérdida del disco.
# Solo sale del servidor el archivo CIFRADO con la clave pública.
offsite_failed=0
if [ -n "$BACKUP_OFFSITE_DEST" ]; then
  age -r "$AGE_RECIPIENT" -o "${encrypted}.partial" "$final"
  # age escribe siempre esta cabecera: si no está, lo subido no sería un archivo cifrado
  head -c 21 "${encrypted}.partial" | grep -q '^age-encryption.org/v1' || fail "el archivo cifrado no tiene el formato age esperado; no se sube"
  [ -s "${encrypted}.partial" ] || fail "el archivo cifrado quedó vacío; no se sube"
  mv "${encrypted}.partial" "$encrypted"
  (cd "$BACKUP_DIR" && sha256sum "$name.age" > "$name.age.sha256")
  log "Cifrado OK (${name}.age, $(du -h "$encrypted" | cut -f1))"

  dest="${BACKUP_OFFSITE_DEST%/}"
  rclone copyto "$encrypted" "$dest/$name.age" --log-level ERROR
  rclone copyto "${encrypted}.sha256" "$dest/$name.age.sha256" --log-level ERROR
  # Confirma que el archivo existe en destino con el mismo tamaño (rclone ya valida el hash al subir)
  local_bytes=$(wc -c < "$encrypted" | tr -d ' ')
  remote_bytes=$(rclone size "$dest/$name.age" --json --log-level ERROR 2>/dev/null | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')
  [ "$local_bytes" = "$remote_bytes" ] || fail "la copia externa no coincide en tamaño con el archivo local"
  log "Copia externa OK (cifrada)"

  # Retención externa: borra lo que supere OFFSITE_RETENTION_DAYS. Esto NO sustituye a la regla de
  # ciclo de vida del bucket (docs/BACKUPS.md): esa cubre también versiones y fallos de este script.
  if rclone delete "$dest" --min-age "${OFFSITE_RETENTION_DAYS}d" \
       --include "${PGDATABASE}-*.dump.age" --include "${PGDATABASE}-*.dump.age.sha256" --log-level ERROR; then
    log "Retención externa ${OFFSITE_RETENTION_DAYS} días aplicada"
  else
    log "ERROR: no se pudo aplicar la retención externa; los respaldos viejos pueden seguir en el bucket"
    offsite_failed=1
  fi
else
  log "AVISO: sin copia externa (BACKUP_OFFSITE_DEST no definido); el respaldo solo vive en este servidor"
fi

# Retención local (incluye los .age y los .sha256)
removed=$(find "$BACKUP_DIR" -maxdepth 1 -name "${PGDATABASE}-*.dump*" -mtime +"$RETENTION_DAYS" -print -delete | wc -l | tr -d ' ')
log "Retención local ${RETENTION_DAYS} días: ${removed} archivos antiguos eliminados"

# Sin aviso al monitor si algo falló: así la alerta salta por ausencia
if [ "$offsite_failed" -ne 0 ]; then
  exit 1
fi

if [ -n "${BACKUP_PING_URL:-}" ]; then
  curl -fsS -m 10 --retry 3 "$BACKUP_PING_URL" >/dev/null && log "Aviso enviado"
fi
