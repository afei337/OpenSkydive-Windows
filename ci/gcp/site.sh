#!/usr/bin/env bash
# Cloud Build step that publishes site/ to https://openskydive.bot (see site.cloudbuild.yaml): the files live
# in bucket mars-crm-public-media under openskydive-site/, which the openskydive.bot edge serves. It runs from
# a checkout of the pushed commit when the push changed site/, and publishes main's newest site/, so a slow
# build of an older push never puts older pages back.
set -euo pipefail
changed=$(git cat-file -e "${BEFORE}^{commit}" 2>/dev/null && git diff --name-only "$BEFORE" "$SHA" || echo site/)
if ! grep -q '^site/' <<<"$changed"; then
  echo "site/ unchanged in ${BEFORE:0:7}..${SHA:0:7}: nothing to publish"
  exit 0
fi
git checkout -q origin/main
echo "publishing site/ of $(git rev-parse --short HEAD)"
gcloud storage rsync --recursive site gs://mars-crm-public-media/openskydive-site \
  --delete-unmatched-destination-objects --cache-control="public, max-age=300"
curl -fsS -o /dev/null https://storage.googleapis.com/mars-crm-public-media/openskydive-site/index.html
echo "published"
