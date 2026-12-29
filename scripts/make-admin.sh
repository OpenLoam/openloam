#!/usr/bin/env bash
# Makes a registered account an admin (first admin on a new installation).
#
#   bash scripts/make-admin.sh you@example.com            # local (supabase start)
#   bash scripts/make-admin.sh you@example.com --remote   # linked project (supabase link)
#
# Register the account on the site first. Runs public.make_admin(), which only
# service_role/postgres may call. The same thing in the SQL Editor:
#   SELECT public.make_admin('you@example.com');
set -euo pipefail

email=${1:-}
target=${2:-}
if [[ ! "$email" =~ ^[^[:space:]\'\"\\]+@[^[:space:]\'\"\\]+\.[^[:space:]\'\"\\]+$ ]]; then
  echo "Usage: bash scripts/make-admin.sh <email> [--remote]" >&2
  exit 2
fi
if [[ -n "$target" && "$target" != "--remote" ]]; then
  echo "Unknown argument: $target (only --remote)" >&2
  exit 2
fi

# The email is validated above: no quotes, backslashes or whitespace.
supabase db query ${target:+--remote} "SELECT public.make_admin('$email') AS admin_id"
