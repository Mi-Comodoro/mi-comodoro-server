#!/usr/bin/env bash
# Prueba de restauración: restaura un respaldo en una base TEMPORAL, comprueba que los datos están y la borra.
# Un respaldo que nunca se ha restaurado no es un respaldo.
#
# Nunca toca la base de producción: crea y elimina "restore_test_<fecha>".
#
# Modos (RESTORE_MODE o --modo):
#   semanal   (por defecto) usa el último respaldo LOCAL. Es el que corre el cron en el servidor y NO necesita
#             la clave privada: prueba el .dump local (sin cifrar, permisos 600) y comprueba que el .age
#             del mismo día existe y que su checksum coincide.
#   mensual   «desde cero»: baja el último respaldo CIFRADO del bucket (BACKUP_OFFSITE_DEST), verifica su
#             checksum, lo descifra con la clave privada (AGE_IDENTITY_FILE) y lo restaura. Hay que correrlo
#             en OTRA máquina (la del propietario o una de prueba), nunca en el servidor: la clave privada no
#             debe estar allí. Mide el RTO real de una recuperación completa.
#
# Variables: las de conexión de backup.sh y
#   BACKUP_DIR            dónde buscar (por defecto ~/backups/mi-comodoro)
#   BACKUP_FILE           archivo concreto (.dump o .dump.age); también como argumento
#   COMPARE_DB            base de origen para comparar conteos (opcional; en «mensual» desde otra máquina no hay)
#   BACKUP_OFFSITE_DEST   remoto rclone (solo «mensual»)
#   AGE_IDENTITY_FILE     RUTA al archivo con la clave privada age (solo para .age). Se lee, nunca se copia ni se imprime.
#
# Uso: scripts/db/restore-test.sh [--modo semanal|mensual] [archivo]
set -euo pipefail

mode="${RESTORE_MODE:-semanal}"
file="${BACKUP_FILE:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --modo) mode="${2:?Falta el valor de --modo}"; shift 2 ;;
    -*) echo "Opción desconocida: $1" >&2; exit 2 ;;
    *) file="$1"; shift ;;
  esac
done
case "$mode" in semanal | mensual) ;; *) echo "Modo inválido: $mode (semanal o mensual)" >&2; exit 2 ;; esac

PGHOST="${PGHOST:-${DB_HOST:-localhost}}"
PGPORT="${PGPORT:-${DB_PORT:-5432}}"
PGUSER="${PGUSER:-${DB_USER:-postgres}}"
SOURCE_DB="${COMPARE_DB:-${PGDATABASE:-${DB_NAME:-}}}"
[ -n "${DB_PASSWORD:-}" ] && [ -z "${PGPASSWORD:-}" ] && export PGPASSWORD="$DB_PASSWORD"
export PGHOST PGPORT PGUSER
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/mi-comodoro}"

log() { printf '%s [restore-test:%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" "$*"; }
fail() { log "ERROR: $*"; exit 1; }

umask 077
work="$(mktemp -d)"
scratch=""
cleanup() {
  [ -n "$scratch" ] && psql -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

total_started=$(date +%s)

verify_checksum() { # $1 = archivo (junto a su .sha256)
  if [ -f "$1.sha256" ]; then
    (cd "$(dirname "$1")" && sha256sum -c "$(basename "$1").sha256" >/dev/null 2>&1) \
      && log "Checksum OK ($(basename "$1"))" || fail "el checksum no coincide, el archivo está dañado ($(basename "$1"))"
  else
    log "AVISO: no hay archivo .sha256 junto a $(basename "$1")"
  fi
}

decrypt() { # $1 = .age, $2 = salida
  [ -n "${AGE_IDENTITY_FILE:-}" ] && [ -f "$AGE_IDENTITY_FILE" ] \
    || fail "para descifrar hace falta AGE_IDENTITY_FILE con la RUTA de la clave privada (nunca se guarda en el servidor)"
  command -v age >/dev/null 2>&1 || fail "age no está instalado"
  age -d -i "$AGE_IDENTITY_FILE" -o "$2" "$1" 2>/dev/null \
    || fail "no se pudo descifrar: clave incorrecta o archivo dañado"
  log "Descifrado OK"
}

# 1) Elegir y preparar el archivo a restaurar en $dump
dump=""
if [ "$mode" = "mensual" ]; then
  [ -n "$file" ] && fail "en modo mensual el archivo se elige solo: el último del bucket"
  [ -n "${BACKUP_OFFSITE_DEST:-}" ] || fail "el modo mensual necesita BACKUP_OFFSITE_DEST"
  command -v rclone >/dev/null 2>&1 || fail "rclone no está instalado"
  dest="${BACKUP_OFFSITE_DEST%/}"
  latest="$(rclone lsf "$dest" --files-only --include '*.dump.age' --log-level ERROR | sort | tail -n1)"
  [ -n "$latest" ] || fail "no hay respaldos cifrados en el bucket"
  log "Bajando ${latest} del bucket"
  rclone copyto "$dest/$latest" "$work/$latest" --log-level ERROR
  rclone copyto "$dest/$latest.sha256" "$work/$latest.sha256" --log-level ERROR || true
  verify_checksum "$work/$latest"
  dump="$work/${latest%.age}"
  decrypt "$work/$latest" "$dump"
else
  if [ -z "$file" ]; then
    file="$(ls -1t "$BACKUP_DIR"/*.dump 2>/dev/null | head -n1 || true)"
    [ -n "$file" ] || file="$(ls -1t "$BACKUP_DIR"/*.dump.age 2>/dev/null | head -n1 || true)"
  fi
  [ -n "$file" ] && [ -f "$file" ] || fail "no hay respaldo para probar en $BACKUP_DIR"
  verify_checksum "$file"
  case "$file" in
    *.age)
      dump="$work/restored.dump"
      decrypt "$file" "$dump" ;;
    *)
      dump="$file"
      # Si junto al .dump hay su versión cifrada (la que sube a la copia externa), su checksum también debe coincidir
      [ -f "$file.age" ] && verify_checksum "$file.age" || true ;;
  esac
fi

# 2) Restaurar en una base temporal
scratch="restore_test_$(date -u +%Y%m%dT%H%M%S)"
log "Restaurando en la base temporal ${scratch}"
restore_started=$(date +%s)
psql -d postgres -qAt -c "CREATE DATABASE \"$scratch\"" >/dev/null
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$scratch" "$dump"
restore_elapsed=$(( $(date +%s) - restore_started ))

# 3) Comparar conteos
count() { psql -d "$1" -qAt -c "SELECT count(*) FROM $2" 2>/dev/null || echo "-"; }

status=0
printf '\n%-22s %12s %12s\n' "tabla" "restaurada" "origen"
for table in users budgets transactions saving_goals planned_savings expenses_planned incomes_planned user_groups migrations; do
  restored="$(count "$scratch" "\"$table\"")"
  source_count="-"
  [ -n "$SOURCE_DB" ] && source_count="$(count "$SOURCE_DB" "\"$table\"")"
  printf '%-22s %12s %12s\n' "$table" "$restored" "$source_count"
  # Si el origen tiene filas y lo restaurado está vacío o falta la tabla, la restauración falló
  if [ "$source_count" != "-" ] && [ "$source_count" != "0" ] && { [ "$restored" = "-" ] || [ "$restored" = "0" ]; }; then
    status=1
  fi
  # Con origen disponible, el conteo debe ser idéntico salvo que haya habido escrituras desde el respaldo
  if [ "$source_count" != "-" ] && [ "$restored" != "$source_count" ]; then
    log "AVISO: ${table} difiere (normal si hubo cambios después del respaldo)"
  fi
done

# Aunque no haya origen con el que comparar, la tabla de usuarios debe existir
[ "$(count "$scratch" '"users"')" != "-" ] || status=1

tables=$(psql -d "$scratch" -qAt -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
printf '\n'
total_elapsed=$(( $(date +%s) - total_started ))
if [ "$status" -eq 0 ] && [ "$tables" -gt 0 ]; then
  log "RESTAURACIÓN OK: ${tables} tablas, restauración ${restore_elapsed} s, total con descarga y descifrado ${total_elapsed} s (RTO medido para este volumen)"
else
  fail "la restauración no reprodujo los datos esperados"
fi
log "La base temporal y los archivos descifrados se borran al salir"
