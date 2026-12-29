#!/usr/bin/env bash
# DCO check: every commit in the range BASE..HEAD must have a Signed-off-by line
# whose email matches the commit's author (case-insensitive). Merge commits are skipped.
# Usage: scripts/ci/check-dco.sh <base-sha> <head-sha>
set -euo pipefail

base="${1:?base sha missing}"
head="${2:?head sha missing}"
bad=0

# Verify the revisions first: an invalid range must never give "no commits" and exit 0.
for rev in "$base" "$head"; do
  git rev-parse --verify --quiet "${rev}^{commit}" >/dev/null \
    || { echo "::error::Invalid revision: $rev"; exit 2; }
done
commits=$(git rev-list --no-merges "$base..$head")

while read -r sha; do
  [ -n "$sha" ] || continue
  author_email=$(git log -1 --format='%ae' "$sha" | tr '[:upper:]' '[:lower:]')
  signoffs=$(git log -1 --format='%B' "$sha" \
    | sed -nE 's/^Signed-off-by:[[:space:]]+.*<([^>]+)>[[:space:]]*$/\1/p' \
    | tr '[:upper:]' '[:lower:]')

  # An empty author email would otherwise match the empty line printf gives when the sign-off is missing.
  if [ -z "$author_email" ]; then
    echo "::error::Commit $(git log -1 --format='%h %s' "$sha") is missing the author's email."
    bad=$((bad + 1))
    continue
  fi

  if ! printf '%s\n' "$signoffs" | grep -qxF "$author_email"; then
    echo "::error::Commit $(git log -1 --format='%h %s' "$sha") is missing a Signed-off-by that matches the author's email ($author_email)."
    bad=$((bad + 1))
  fi
done <<< "$commits"

if [ "$bad" -gt 0 ]; then
  cat <<MSG

$bad commit(s) have no valid sign-off (Developer Certificate of Origin).
Every commit must contain a line:
  Signed-off-by: Your Name <your.email@example.com>
with the same email as the commit's author.

To fix it:
  New commits:            git commit -s
  The latest commit:      git commit --amend -s --no-edit
  All commits in the PR:  git rebase --signoff origin/main
  Then push the branch to your fork again.

See the section about the DCO in CONTRIBUTING.md.
MSG
  exit 1
fi
echo "All commits have a valid Signed-off-by."
