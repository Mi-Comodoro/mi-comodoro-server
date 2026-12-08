#!/usr/bin/env bash
# Autoprueba de backup.sh y restore-test.sh. NO toca el servidor ni el bucket real: usa
#   - una base temporal propia (selftest_<pid>), que crea y borra,
#   - un par de claves age de PRUEBA en un directorio temporal, que se borra al salir,
#   - un destino rclone LOCAL (un directorio temporal) en lugar de R2.
#
# Requisitos: psql, pg_dump, pg_restore, age, age-keygen, rclone y permiso para crear bases
# (variables de conexión estándar: PGHOST, PGPORT, PGUSER, y PGPASSWORD o ~/.pgpass).
#
# Uso: bash scripts/db/selftest.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
db="selftest_$$"
passed=0
failed=0
winpath() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }   # rclone nativo en Windows necesita C:/...

cleanup() {
  psql -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$db\"" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

ok()  { printf 'PASS  %s\n' "$1"; passed=$((passed + 1)); }
bad() { printf 'FAIL  %s\n' "$1"; failed=$((failed + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
check_not() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then bad "$name"; else ok "$name"; fi; }

for tool in psql pg_dump pg_restore age age-keygen rclone; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Falta $tool"; exit 2; }
done

mkdir -p "$tmp/backups" "$tmp/dest" "$tmp/keys"
dest="$(winpath "$tmp/dest")"
age-keygen -o "$tmp/keys/ok.key" >/dev/null 2>&1
age-keygen -o "$tmp/keys/other.key" >/dev/null 2>&1
recipient="$(age-keygen -y "$tmp/keys/ok.key")"

# Base de origen con datos
psql -d postgres -qAt -c "CREATE DATABASE \"$db\"" >/dev/null || { echo "No se pudo crear la base de prueba"; exit 2; }
psql -d "$db" -q >/dev/null <<'SQL'
CREATE TABLE users (id serial PRIMARY KEY, email text);
CREATE TABLE budgets (id serial PRIMARY KEY, owner int);
CREATE TABLE transactions (id serial PRIMARY KEY, amount numeric);
CREATE TABLE migrations (id serial PRIMARY KEY, name text);
INSERT INTO users (email) SELECT 'persona' || g || '@example.test' FROM generate_series(1, 25) g;
INSERT INTO budgets (owner) SELECT g FROM generate_series(1, 10) g;
INSERT INTO transactions (amount) SELECT g * 1.5 FROM generate_series(1, 500) g;
INSERT INTO migrations (name) VALUES ('init');
SQL

export PGDATABASE="$db" BACKUP_DIR="$tmp/backups"
run_backup() { bash "$here/backup.sh"; }
run_restore() { bash "$here/restore-test.sh" "$@"; }

echo "== 1. Respaldo cifrado y subida"
BACKUP_OFFSITE_DEST="$dest" AGE_RECIPIENT="$recipient" run_backup >"$tmp/out1.log" 2>&1
check "backup.sh termina bien con clave pública y destino" test $? -eq 0
check "se subió un .dump.age" bash -c "ls '$tmp'/dest/*.dump.age"
check "se subió el checksum del cifrado" bash -c "ls '$tmp'/dest/*.dump.age.sha256"
check_not "NO hay .dump sin cifrar en el destino" bash -c "ls '$tmp'/dest/*.dump"
check "el archivo subido es un archivo age" bash -c "head -c 21 '$tmp'/dest/*.dump.age | grep -q '^age-encryption.org/v1'"
check_not "el texto de la base no aparece en claro en el cifrado" grep -aq "persona1@example.test" "$tmp"/dest/*.dump.age
check_not "la salida no imprime la clave privada" grep -q "AGE-SECRET-KEY" "$tmp/out1.log"
check_not "la salida no imprime la ruta del destino" grep -qF "$dest" "$tmp/out1.log"

echo "== 2. Sin AGE_RECIPIENT no se sube nada sin cifrar"
before="$(ls "$tmp/dest" | wc -l)"
check_not "falla con destino y sin AGE_RECIPIENT" env BACKUP_OFFSITE_DEST="$dest" AGE_RECIPIENT= bash "$here/backup.sh"
check "el destino no cambió" test "$(ls "$tmp/dest" | wc -l)" -eq "$before"
check_not "falla si AGE_RECIPIENT es una clave privada" env BACKUP_OFFSITE_DEST="$dest" AGE_RECIPIENT="$(grep AGE-SECRET-KEY "$tmp/keys/ok.key")" bash "$here/backup.sh"

echo "== 3. Restauración semanal (último respaldo local)"
sleep 1
run_restore --modo semanal >"$tmp/out3.log" 2>&1
check "restore semanal termina bien" test $? -eq 0
check "conteos restaurados presentes" grep -q "RESTAURACIÓN OK" "$tmp/out3.log"
check "conteo de transactions = 500 en restaurada y origen" grep -Eq "^transactions +500 +500" "$tmp/out3.log"

echo "== 4. Restauración mensual desde el destino con la clave privada"
BACKUP_OFFSITE_DEST="$dest" AGE_IDENTITY_FILE="$tmp/keys/ok.key" COMPARE_DB="$db" run_restore --modo mensual >"$tmp/out4.log" 2>&1
check "restore mensual termina bien" test $? -eq 0
check "mensual compara conteos idénticos" grep -Eq "^users +25 +25" "$tmp/out4.log"
check_not "mensual falla con otra clave privada" env BACKUP_OFFSITE_DEST="$dest" AGE_IDENTITY_FILE="$tmp/keys/other.key" bash "$here/restore-test.sh" --modo mensual
check_not "mensual falla sin clave privada" env BACKUP_OFFSITE_DEST="$dest" AGE_IDENTITY_FILE= bash "$here/restore-test.sh" --modo mensual
check "la salida del mensual no contiene la clave privada" bash -c "! grep -q AGE-SECRET-KEY '$tmp/out4.log'"
check "no quedan bases restore_test_ ni archivos descifrados" bash -c "[ -z \"\$(psql -d postgres -qAt -c \"SELECT datname FROM pg_database WHERE datname LIKE 'restore_test_%'\")\" ]"

echo "== 5. Archivo dañado"
latest_age="$(ls -1t "$tmp"/backups/*.dump.age | head -n1)"
cp "$latest_age" "$tmp/damaged.dump.age"
cp "$latest_age.sha256" "$tmp/damaged.dump.age.sha256"
sed -i 's/  .*$/  damaged.dump.age/' "$tmp/damaged.dump.age.sha256"
printf 'X' | dd of="$tmp/damaged.dump.age" bs=1 seek=100 conv=notrunc 2>/dev/null
check_not "un .age dañado se detecta por checksum" env AGE_IDENTITY_FILE="$tmp/keys/ok.key" bash "$here/restore-test.sh" "$tmp/damaged.dump.age"
rm -f "$tmp/damaged.dump.age.sha256"
check_not "un .age dañado sin checksum se detecta al descifrar" env AGE_IDENTITY_FILE="$tmp/keys/ok.key" bash "$here/restore-test.sh" "$tmp/damaged.dump.age"
latest_dump="$(ls -1t "$tmp"/backups/*.dump | head -n1)"
cp "$latest_dump" "$tmp/damaged.dump"
cp "$latest_dump.sha256" "$tmp/damaged.dump.sha256"
sed -i 's/  .*$/  damaged.dump/' "$tmp/damaged.dump.sha256"
printf 'X' | dd of="$tmp/damaged.dump" bs=1 seek=200 conv=notrunc 2>/dev/null
check_not "un .dump dañado se detecta por checksum" bash "$here/restore-test.sh" "$tmp/damaged.dump"

echo "== 6. Retención de 14 días (local y externa)"
touch -d "20 days ago" "$tmp/backups/${db}-20200101T000000Z.dump" "$tmp/backups/${db}-20200101T000000Z.dump.age"
touch -d "20 days ago" "$tmp/dest/${db}-20200101T000000Z.dump.age" "$tmp/dest/${db}-20200101T000000Z.dump.age.sha256"
touch -d "5 days ago" "$tmp/dest/${db}-20200102T000000Z.dump.age"
echo "no relacionado" > "$tmp/dest/otro-archivo.txt"; touch -d "30 days ago" "$tmp/dest/otro-archivo.txt"
BACKUP_OFFSITE_DEST="$dest" AGE_RECIPIENT="$recipient" run_backup >/dev/null 2>&1
check "backup con retención termina bien" test $? -eq 0
check_not "local: se borró lo de 20 días" test -e "$tmp/backups/${db}-20200101T000000Z.dump"
check_not "externa: se borró lo de 20 días (.age)" test -e "$tmp/dest/${db}-20200101T000000Z.dump.age"
check_not "externa: se borró lo de 20 días (.sha256)" test -e "$tmp/dest/${db}-20200101T000000Z.dump.age.sha256"
check "externa: se conserva lo de 5 días" test -e "$tmp/dest/${db}-20200102T000000Z.dump.age"
check "externa: no se toca un archivo ajeno a los respaldos" test -e "$tmp/dest/otro-archivo.txt"

echo
echo "Resultado: ${passed} correctas, ${failed} fallidas"
[ "$failed" -eq 0 ]
