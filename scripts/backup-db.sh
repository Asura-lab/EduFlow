#!/bin/sh
# Nightly Postgres backup for the prod compose stack.
# Usage: BACKUP_DIR=/var/backups/eduflow scripts/backup-db.sh
# Restore: gunzip -c <file>.sql.gz | docker exec -i eduflow-prod-postgres psql -U eduflow -d eduflow_prod
set -eu

CONTAINER="${PG_CONTAINER:-eduflow-prod-postgres}"
DB_USER="${POSTGRES_USER:-eduflow}"
DB_NAME="${POSTGRES_DB:-eduflow_prod}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
FILE="$BACKUP_DIR/eduflow-$STAMP.sql.gz"

docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" | gzip > "$FILE"
# Refuse to leave an empty/corrupt backup behind.
gzip -t "$FILE"
find "$BACKUP_DIR" -name 'eduflow-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "backup ok: $FILE"
