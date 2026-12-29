#!/bin/bash
# Deletes the test installation that install.json names: the Supabase project and the Vercel
# project. IRREVERSIBLE: it lists what goes and asks you to type the project name first.
# On a Mac: double-click this file. Elsewhere: run `bash teardown.command` in this folder.

cd "$(dirname "$0")" || exit 1
trap 'echo; read -r -p "Press Enter to close this window. " _' EXIT

[ -f install.json ] || { echo "install.json is missing: there is no installation to delete from here."; exit 1; }

echo "The tokens are needed to find and delete the projects; nothing shows while you type or paste."
if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then read -r -s -p "Supabase access token: " SUPABASE_ACCESS_TOKEN; echo; fi
if [ -z "$VERCEL_TOKEN" ]; then read -r -s -p "Vercel token: " VERCEL_TOKEN; echo; fi
export SUPABASE_ACCESS_TOKEN VERCEL_TOKEN
echo
echo "Next, the script lists what will be deleted and asks you to type the project name to confirm."
if node scripts/setup/teardown.mjs --config install.json; then
  echo
  echo "Teardown finished. Nothing more will happen in this window."
  echo "Remember to delete the tokens in Supabase (Access Tokens) and Vercel (Tokens)."
else
  echo
  echo "Teardown stopped (see above). Nothing was deleted unless the lines above say so."
fi
