#!/usr/bin/env bash
# One-time Firebase setup. Run on your own computer: bash scripts/setup-firebase.sh <firebase-project-id>
# Needs Node 22+, and a Firebase project on the Blaze plan with Firestore and Storage turned on.
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT="${1:?usage: bash scripts/setup-firebase.sh <firebase-project-id>}"
npx --yes firebase-tools@latest login          # opens your browser; skip if already logged in
(cd functions && npm install)
npx --yes firebase-tools@latest deploy --project "$PROJECT" --only functions,firestore:rules
echo
echo "Copy the function URL printed above (…platform…run.app), then in Vercel set HOSTING_URL to it and redeploy."
