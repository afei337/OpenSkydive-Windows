#!/usr/bin/env bash
# Runs a trigger on one commit by hand, the way GitHub's push webhook does:
#   ci/gcp/run.sh windows|site <sha on main> [ref, default refs/heads/main]
# Sends no "before" commit, so the path filter lets the run through. Needs gcloud with access to the secret.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/config.sh"
job=${1:?usage: run.sh windows|site <sha> [ref]} sha=${2:?usage: run.sh windows|site <sha> [ref]} ref=${3:-refs/heads/main}
g() { gcloud --project "$PROJECT" --quiet "$@"; }
secret=$(g secrets versions access latest --secret osd-ci-webhook)
key=$(g services api-keys get-key-string "$(g services api-keys list --filter 'displayName=osd-ci-webhook' --format 'value(name)' | head -1)" --format 'value(keyString)')
curl -fsS -X POST -H 'content-type: application/json' \
  --data "{\"ref\":\"$ref\",\"after\":\"$sha\",\"before\":\"0000000000000000000000000000000000000000\",\"deleted\":false}" \
  "https://cloudbuild.googleapis.com/v1/projects/$PROJECT/locations/$REGION/triggers/osd-$job:webhook?key=$key&secret=$secret&trigger=osd-$job&projectId=$PROJECT" >/dev/null
echo "osd-$job started for ${sha:0:7}: gcloud builds list --project $PROJECT --region $REGION --limit 3"
