#!/bin/sh
# Needs a local PostgreSQL you can administer. Usage: PGUSER=... sh tests/run.sh
set -e
cd "$(dirname "$0")/.."
dropdb --if-exists lpg_test; createdb lpg_test
psql -q -v ON_ERROR_STOP=1 -d lpg_test -f tests/supabase_stub.sql -f supabase/schema.sql -f supabase/002_reorder.sql -f supabase/003_products.sql >/dev/null
psql -d lpg_test -f tests/rules.sql
