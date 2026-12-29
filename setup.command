#!/bin/bash
# Installs OpenLoam on your own Supabase and Vercel accounts.
# On a Mac: double-click this file. Elsewhere: run `bash setup.command` in this folder.
#
# It checks the tools, asks a few questions the first time and saves the answers in
# install.json (no secrets), shows the plan and then runs scripts/setup/install.mjs, which asks
# for the tokens and the database password without showing them. Safe to run again after an
# interruption: the answers are reused and finished steps are skipped.

cd "$(dirname "$0")" || exit 1
trap 'echo; read -r -p "Press Enter to close this window. " _' EXIT

say() { printf '\n%s\n' "$*"; }
stop() { say "$*"; exit 1; }

say "OpenLoam setup (experimental)"

# ── Tools ──
command -v node >/dev/null 2>&1 || stop "Node.js is missing. Install Node.js 22.12 or later from https://nodejs.org and run this again."
node_major=$(node -p 'process.versions.node.split(".")[0]')
[ "$node_major" -ge 22 ] 2>/dev/null || stop "Node.js 22.12 or later is required (you have $(node -v)). Install a newer version from https://nodejs.org."
if ! command -v supabase >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    stop "The Supabase CLI is missing. Install it with: brew install supabase/tap/supabase"
  fi
  stop "The Supabase CLI is missing. See https://supabase.com/docs/guides/local-development/cli/getting-started"
fi
echo "Node $(node -v) and $(supabase --version 2>/dev/null | head -n 1 | sed 's/^/Supabase CLI /') found."

# ── Questions (first run only) ──
if [ -f install.json ]; then
  say "Using the answers in install.json. Delete that file to answer the questions again."
else
  say "A few questions. The answers are saved in install.json, which holds no secrets."
  read -r -p "Site name (e.g. My courses): " SITE_NAME
  default_slug=$(SITE_NAME="$SITE_NAME" node -e 'const s=String(process.env.SITE_NAME).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40);console.log(s||"openloam")')
  read -r -p "Project name, lowercase, used for Supabase, Vercel and the address <name>.vercel.app [$default_slug]: " PROJECT
  PROJECT=${PROJECT:-$default_slug}
  read -r -p "Your email address (you become the admin): " ADMIN_EMAIL
  read -r -p "Supabase organization slug (in the address bar when you open the organization): " SB_ORG
  SITE_NAME="$SITE_NAME" PROJECT="$PROJECT" ADMIN_EMAIL="$ADMIN_EMAIL" SB_ORG="$SB_ORG" node -e '
    const e = process.env;
    const config = {
      site: { url: `https://${e.PROJECT}.vercel.app`, name: e.SITE_NAME, contactEmail: e.ADMIN_EMAIL },
      admin: { email: e.ADMIN_EMAIL },
      supabase: { organization: e.SB_ORG, projectName: e.PROJECT, region: "eu-north-1", seed: true, assumePaidPlan: false },
      vercel: { projectName: e.PROJECT, domain: "", deploy: true },
      modules: { payments: false },
      integrations: { stripeWebhook: false },
      payments: { mode: "keys" },
    };
    require("fs").writeFileSync("install.json", JSON.stringify(config, null, 2) + "\n");
  ' || stop "Could not write install.json."
  echo "Saved install.json."
fi
# The owner's name and the languages. Asked once, also for an install.json from before these questions
node scripts/setup/ask-missing.mjs install.json || stop "Could not save the answers in install.json."

# ── Plan ──
say "The plan (nothing is done yet):"
node scripts/setup/install.mjs --config install.json --dry-run || stop "The configuration has errors (above). Edit install.json, or delete it to answer the questions again."

read -r -p $'\nContinue with the installation? [y/N] ' answer
case "$answer" in
  y|Y|yes|YES) ;;
  *) stop "Stopped. Nothing was installed." ;;
esac

# ── Install ──
say "Installing. The script asks for the Supabase token, the Vercel token and a database password; nothing shows while you type or paste."
if node scripts/setup/install.mjs --config install.json; then
  say "Installation finished. Nothing more will happen in this window. Check your email for the link to set the admin password."
else
  say "The installation stopped (see the error above). Fix it and double-click this file again: finished steps are skipped."
fi
