#!/usr/bin/env bash
# Test run of check-dco.sh in a temporary git repo (does not touch the working tree).
# Run: bash scripts/ci/check-dco.test.sh
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check-dco.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q -b main
git config user.name "Test Person"
git config user.email "test@example.com"
git config commit.gpgsign false

git commit -q --allow-empty -m "bas"
base=$(git rev-parse HEAD)

# 1. A signed commit should pass.
git commit -q --allow-empty -s -m "signerad"
bash "$script" "$base" HEAD >/dev/null || { echo "FAIL: a signed commit was rejected"; exit 1; }

# 2. A commit without Signed-off-by should be rejected.
git commit -q --allow-empty -m "osignerad"
if bash "$script" "$base" HEAD >/dev/null 2>&1; then echo "FAIL: an unsigned commit was let through"; exit 1; fi

# 3. A sign-off with the wrong email should be rejected.
git reset -q --hard "$base"
git commit -q --allow-empty -m "fel epost

Signed-off-by: Någon Annan <annan@example.com>"
if bash "$script" "$base" HEAD >/dev/null 2>&1; then echo "FAIL: a wrong email was let through"; exit 1; fi

# 4. A case difference in the email should pass.
git reset -q --hard "$base"
git commit -q --allow-empty -m "versaler

Signed-off-by: Test Person <TEST@Example.com>"
bash "$script" "$base" HEAD >/dev/null || { echo "FAIL: capital letters were rejected"; exit 1; }

# 5. An invalid range should fail, not silently exit 0.
if bash "$script" 0000000000000000000000000000000000000001 HEAD >/dev/null 2>&1; then echo "FAIL: an invalid range was let through"; exit 1; fi

echo "OK: all DCO tests passed."
