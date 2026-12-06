#!/bin/sh
# Daily PostgreSQL backups (runs in the `backup` service; postgres client tools, superuser).
#
#   backup.sh          loop: one dump a day from BACKUP_HOUR (local TZ), old ones pruned
#   backup.sh --once   one dump now, then exit
#
# Dumps are custom-format (pg_restore), written to a temporary name, checked to be readable,
# then renamed, so a half-written file is never taken for a backup.
set -eu

BACKUP_DIR=${BACKUP_DIR:-/backups}
BACKUP_HOUR=${BACKUP_HOUR:-2}
BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-14}

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*"; }

backup_once() {
  stamp=$(date +%Y%m%d-%H%M%S)
  final="$BACKUP_DIR/gymconnect-$stamp.dump"
  partial="$BACKUP_DIR/.gymconnect-$stamp.dump.partial"
  umask 077
  log "dumping database $PGDATABASE"
  if ! pg_dump --format=custom --compress=9 --no-password --file="$partial" "$PGDATABASE"; then
    rm -f "$partial"
    log "FAILED: pg_dump"
    return 1
  fi
  if ! pg_restore --list "$partial" >/dev/null; then
    rm -f "$partial"
    log "FAILED: the dump is not readable"
    return 1
  fi
  mv "$partial" "$final"
  log "wrote $final ($(du -h "$final" | cut -f1))"
  # Keep BACKUP_RETENTION_DAYS days of dumps; never delete the one just written.
  find "$BACKUP_DIR" -maxdepth 1 -name 'gymconnect-*.dump' -mtime "+$BACKUP_RETENTION_DAYS" \
    ! -path "$final" -print -delete | sed 's/^/pruned /'
}

if [ "${1:-}" = "--once" ]; then
  backup_once
  exit $?
fi

log "started: daily at ${BACKUP_HOUR}:00 ($(date +%Z)), keeping ${BACKUP_RETENTION_DAYS} days"
while true; do
  # Checked every 10 minutes; waiting first lets a fresh deployment finish its migrations.
  sleep 600
  today=$(date +%Y%m%d)
  hour=$(date +%H | sed 's/^0//')
  if [ "${hour:-0}" -ge "$BACKUP_HOUR" ] && ! ls "$BACKUP_DIR"/gymconnect-"$today"-*.dump >/dev/null 2>&1; then
    # A failure is retried on the next check (every 10 minutes) the same day.
    backup_once || true
  fi
done
