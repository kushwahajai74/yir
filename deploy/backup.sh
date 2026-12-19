#!/usr/bin/env bash
# Consistent snapshot of the live SQLite database (safe while the app is running), kept outside the container.
# Usage: ./deploy/backup.sh [target-dir]      Default target: ~/yir-backups. Keeps the newest 14 snapshots.
# Cron example (daily 03:15):  15 3 * * * /home/ubuntu/yir/deploy/backup.sh >> /home/ubuntu/yir-backups/backup.log 2>&1
# Snapshots hold everyone's private notes and PIN hashes: keep them private (this script makes the folder owner-only).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-$HOME/yir-backups}"
mkdir -p "$OUT"
chmod 700 "$OUT"
STAMP="$(date +%Y%m%d-%H%M%S)"

docker compose exec -T yir node -e "
const Database = require('better-sqlite3');
const db = new Database('/data/app.db', { readonly: true });
db.backup('/data/backup.tmp').then(() => db.close()).catch((e) => { console.error(e); process.exit(1); });
"
docker cp yir:/data/backup.tmp "$OUT/yir-$STAMP.db"
docker compose exec -T yir rm -f /data/backup.tmp
chmod 600 "$OUT/yir-$STAMP.db"

ls -1t "$OUT"/yir-*.db | tail -n +15 | xargs -r rm --
echo "$(date '+%Y-%m-%d %H:%M:%S') backup written: $OUT/yir-$STAMP.db ($(du -h "$OUT/yir-$STAMP.db" | cut -f1))"
