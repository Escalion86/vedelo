#!/usr/bin/env bash
# Только пустая тестовая БД. Источник — полная штатная копия, без подключения к работающей БД.
set -euo pipefail
umask 077
cd /srv/vedelo-dev
test "$(id -u)" = 0
test ! -e private/restored
test ! -e private/imported
test ! -e /etc/systemd/system/vedelo-dev.service
test -r node_modules/bcryptjs/package.json
test -r node_modules/next/dist/bin/next
pid="$(systemctl show -p MainPID --value vedelo-dev-mongo)"
test "$pid" -gt 1
test "$(readlink /proc/1/ns/net)" != "$(readlink "/proc/$pid/ns/net")"
test "$(nsenter -t "$pid" -n ip -o link | wc -l)" = 1
backup="$(find /var/backups/mongo -maxdepth 1 -type f -name 'all-????????-????.archive.gz' -size +1M | sort | tail -1)"
test -s "$backup"
gzip -t "$backup"
nsenter -t "$pid" -n mongosh --quiet --norc 'mongodb://127.0.0.1:27119/admin?directConnection=true' --eval '
 db.auth("stage_admin",require("node:fs").readFileSync("private/db-admin","utf8").trim())
 for (const name of ["vedelo_dev","vedelo_import"]) {
   if (db.getSiblingDB(name).getCollectionNames().length) throw Error("non-empty staging database")
 }
 print("empty dev database confirmed")
'
scopes=()
for collection in clients events transactions services servicegroups personalitems; do
  scopes+=("--nsInclude=artistcrm.$collection")
done
if ! nsenter -t "$pid" -n nice -n 15 mongorestore --host 127.0.0.1 --port 27119 \
    --username stage_admin --authenticationDatabase admin \
    --config /srv/vedelo-dev/private/restore.yml --gzip --archive="$backup" \
    "${scopes[@]}" --nsFrom='artistcrm.*' --nsTo='vedelo_import.*' \
    --noIndexRestore --numParallelCollections=1 --numInsertionWorkersPerCollection=1 \
    --stopOnError > private/restore.log 2>&1; then
  echo 'restore failed, see private server log' >&2
  exit 1
fi
basename "$backup" > private/imported
grep -E 'document\(s\) restored successfully' private/restore.log | tail -1
cat private/imported
