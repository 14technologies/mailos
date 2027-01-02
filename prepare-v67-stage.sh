#!/usr/bin/env bash
set -euo pipefail

# Build only the isolated v67 staging Worker. No deploy or credentials here.
if [[ "${WORKERS_CI:-}" == "1" ]]; then
  [[ "${WORKERS_CI_BRANCH:-}" == "mailos-v67-review-20270102" ]]
  [[ "${WRANGLER_CI_OVERRIDE_NAME:-}" == "mailflare-staging-20270101" ]]
fi

git apply mailos-pr29-navigation-polish.patch
git apply mailos-phase2-persistent-mail-surface.patch
git apply mailos-phase3-visual-polish.patch
git apply mailos-freeopt-stage.patch
git apply mailos-v67-touch-locale.patch
cp prepare-release-build.mjs scripts/prepare-release-build.mjs

node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
const path = 'prepare-stage-build.mjs';
const source = readFileSync(path, 'utf8');
const from = 'assert.equal(process.env.WORKERS_CI_BRANCH,name,"Wrong build branch");';
const to = 'assert.equal(process.env.WORKERS_CI_BRANCH,"mailos-v67-review-20270102","Wrong build branch");';
assert.equal(source.split(from).length, 2, 'Expected exactly one staging branch assertion');
writeFileSync(path, source.replace(from, to));
NODE

node prepare-stage-build.mjs
npm run build
node prepare-stage-build.mjs --verify-output
