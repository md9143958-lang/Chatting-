# Start a throwaway PostgreSQL and load the stub + migration. TESTING ONLY.
set -e
D=/tmp/scpg; B=/usr/lib/postgresql/16/bin
R() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else sh -c "$*"; fi; }
[ -d $D ] && R "$B/pg_ctl -D $D/data stop -m fast" >/dev/null 2>&1 || true
rm -rf $D; mkdir -p $D; [ "$(id -u)" = 0 ] && chown postgres $D
R "$B/initdb -D $D/data -U postgres --auth=trust -E UTF8 --locale=C.UTF-8" >/dev/null
R "$B/pg_ctl -D $D/data -o '-p 55432 -k $D' -l $D/log start" >/dev/null
P="psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 55432 -U postgres"
$P -f tests/supabase-stub.sql >/dev/null
$P -f supabase/migrations/001_init.sql >/dev/null
