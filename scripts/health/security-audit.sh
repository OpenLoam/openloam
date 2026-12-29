#!/usr/bin/env bash
# Runs supabase/security_audit.sql read-only and compares with an approved baseline.
# New rows (findings that did not exist when the baseline was approved) ⇒ exit 1.
#
#   SUPABASE_DB_URL=… bash scripts/health/security-audit.sh                    # compare
#   SUPABASE_DB_URL=… bash scripts/health/security-audit.sh --update-baseline  # approve the current state
#
# Writes markdown to $HEALTH_REPORT (if set) and the current result to
# $HEALTH_OUT/audit-current.tsv so it can be downloaded from the run.
set -euo pipefail

cd "$(dirname "$0")/../.."
BASELINE=scripts/health/audit-baseline.tsv
OUT_DIR=${HEALTH_OUT:-$(mktemp -d)}
REPORT=${HEALTH_REPORT:-/dev/null}
CURRENT="$OUT_DIR/audit-current.tsv"
mkdir -p "$OUT_DIR"

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is missing}"

# The audit is a single SELECT. It is put in a subquery so that line breaks in
# policy texts become spaces; otherwise the rows cannot be compared line by line.
query=$(sed -e 's/;[[:space:]]*$//' supabase/security_audit.sql)
PGOPTIONS='-c default_transaction_read_only=on' PGCONNECT_TIMEOUT=15 \
  psql "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At -F $'\t' \
    -c "SELECT check_name, object, regexp_replace(detail, '\s+', ' ', 'g') FROM ($query) a" \
  | LC_ALL=C sort -u > "$CURRENT"

if [[ "${1:-}" == "--update-baseline" ]]; then
  cp "$CURRENT" "$BASELINE"
  echo "Baseline updated: $BASELINE ($(wc -l < "$BASELINE" | tr -d ' ') rows). Review the diff and commit it."
  exit 0
fi

{
  echo
  echo "### Security audit (security_audit.sql)"
  echo
} >> "$REPORT"

if [[ ! -f "$BASELINE" ]]; then
  {
    echo "❌ No baseline yet. Review \`audit-current.tsv\` (artifact from the run) and commit it as \`$BASELINE\`,"
    echo "or run \`bash scripts/health/security-audit.sh --update-baseline\` locally."
  } >> "$REPORT"
  echo "No baseline: $BASELINE" >&2
  exit 1
fi

added=$(LC_ALL=C comm -13 "$BASELINE" "$CURRENT")
removed=$(LC_ALL=C comm -23 "$BASELINE" "$CURRENT")

if [[ -n "$removed" ]]; then
  {
    echo "ℹ️ $(wc -l <<< "$removed" | tr -d ' ') row(s) have disappeared since the baseline (usually fixed findings — update the baseline):"
    echo '```'
    cut -c1-200 <<< "$removed"
    echo '```'
  } >> "$REPORT"
fi

# A table without RLS can never be approved via the baseline
critical=$(grep '^1 CRITICAL' "$CURRENT" || true)
if [[ -n "$critical" ]]; then
  {
    echo "❌ Tables in public without RLS — everything in them can be read and written with the anon key:"
    echo '```'
    cut -c1-200 <<< "$critical"
    echo '```'
  } >> "$REPORT"
  echo "$critical" >&2
  exit 1
fi

if [[ -n "$added" ]]; then
  {
    echo "❌ $(wc -l <<< "$added" | tr -d ' ') new findings compared with the baseline. Fix them, or update the baseline if the change is intended:"
    echo '```'
    cut -c1-200 <<< "$added"
    echo '```'
  } >> "$REPORT"
  echo "$added" >&2
  exit 1
fi

echo "✅ No new findings ($(wc -l < "$CURRENT" | tr -d ' ') rows, same as the baseline)." >> "$REPORT"
echo "No new findings"
