#!/usr/bin/env sh
# Builds a fresh database and runs the tests and reports.
# Needs sqlcmd. Set SQLCMDSERVER, SQLCMDUSER and SQLCMDPASSWORD (or use Windows authentication).
set -eu
cd "$(dirname "$0")"
DB="${DB:-StudentManagementSystem}"
SQL="sqlcmd -b -C"
$SQL -Q "IF DB_ID('$DB') IS NOT NULL THROW 50000, 'Database $DB already exists. Drop it first or set DB.', 1; CREATE DATABASE [$DB];"
for f in sql/01_schema.sql sql/02_views.sql sql/03_procedures.sql sql/04_seed.sql sql/05_reports.sql tests/test.sql; do
    echo "--- $f"
    $SQL -d "$DB" -i "$f" -W
done
