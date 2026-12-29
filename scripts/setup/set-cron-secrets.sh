#!/usr/bin/env bash
# Writes the Vault entries cron_secret and project_url that cron.sql reads. Idempotent: if the
# entry exists it is updated, otherwise it is created.
#
#   export SUPABASE_DB_URL='postgresql://…'          # session pooler or direct connection
#   export PROJECT_URL='https://<ref>.supabase.co'
#   export CRON_SECRET="$(openssl rand -hex 32 | tr -d '\n')"   # same value as the edge function secret
#   bash scripts/setup/set-cron-secrets.sh
#
# The values are read only from the environment and reach psql via stdin (psql variables with \set), never as
# arguments, so they are not visible in `ps`. The database URL is split into PGHOST/PGUSER/PGPASSWORD/…
# in the psql process environment for the same reason. The queries are plain SELECTs (not DO blocks): Postgres
# then normalises the constants to $1 in pg_stat_statements, so the secret is not stored
# verbatim there. The script prints only the length and a fingerprint (first 12 characters of
# SHA-256) of CRON_SECRET, which should match the Digest in the list of edge function secrets.
# Save CRON_SECRET in the password manager before you continue.
set -euo pipefail

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is missing}"
: "${PROJECT_URL:?PROJECT_URL is missing}"
: "${CRON_SECRET:?CRON_SECRET is missing}"

# Strict format: prevents anything from being interpreted as an SQL/psql command, and catches a line break in the secret
if [[ ! "$CRON_SECRET" =~ ^[A-Za-z0-9_-]{16,}$ ]]; then
  echo "CRON_SECRET must be at least 16 characters of A-Z a-z 0-9 _ - (no line break). Create it with: openssl rand -hex 32 | tr -d '\\n'" >&2
  exit 2
fi
if [[ ! "$PROJECT_URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
  echo "PROJECT_URL must be https://<ref>.supabase.co, without a trailing slash." >&2
  exit 2
fi

# Split the URL: postgresql://user:password@host:port/database[?sslmode=…]
re='^postgres(ql)?://([^:@/]+)(:([^@]*))?@([^:/?]+)(:([0-9]+))?(/([^?]*))?(\?(.*))?$'
if [[ ! "$SUPABASE_DB_URL" =~ $re ]]; then
  echo "SUPABASE_DB_URL has the wrong format (postgresql://user:password@host:port/database)." >&2
  exit 2
fi
urldecode() { local s="$1"; printf '%b' "${s//%/\\x}"; }
export PGUSER PGHOST PGPASSWORD PGPORT PGDATABASE PGSSLMODE
PGUSER=$(urldecode "${BASH_REMATCH[2]}")
PGPASSWORD=$(urldecode "${BASH_REMATCH[4]}")
PGHOST="${BASH_REMATCH[5]}"
PGPORT="${BASH_REMATCH[7]:-5432}"
PGDATABASE=$(urldecode "${BASH_REMATCH[9]:-postgres}")
[[ "${BASH_REMATCH[11]}" =~ sslmode=([a-z-]+) ]] && PGSSLMODE="${BASH_REMATCH[1]}"

# SETUP_PSQL can point to a shell that takes psql flags (local testing via docker exec)
PSQL=${SETUP_PSQL:-psql}
command -v "$PSQL" >/dev/null || { echo "psql is missing (install the PostgreSQL client)." >&2; exit 2; }

$PSQL -X -q -o /dev/null -v ON_ERROR_STOP=1 <<SQL
\set cron_secret '${CRON_SECRET}'
\set project_url '${PROJECT_URL}'
SELECT vault.create_secret(:'cron_secret', 'cron_secret')
  WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_secret');
SELECT vault.update_secret(id, :'cron_secret') FROM vault.secrets WHERE name = 'cron_secret';
SELECT vault.create_secret(:'project_url', 'project_url')
  WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'project_url');
SELECT vault.update_secret(id, :'project_url') FROM vault.secrets WHERE name = 'project_url';
SQL

fingerprint=$(printf '%s' "$CRON_SECRET" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-12)
echo "Vault updated: cron_secret (${#CRON_SECRET} characters, fingerprint ${fingerprint}), project_url."
echo "Set the same value as the edge function secret CRON_SECRET (Dashboard -> Edge Functions -> Secrets, or the CLI)."
