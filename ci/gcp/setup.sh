#!/usr/bin/env bash
# Installs or updates the GCP CI (docs/ci.md), idempotently: service accounts, the webhook secret and API key,
# the Cloud Build webhook triggers osd-windows and osd-site, and the GitHub push webhooks that call them.
# Needs gcloud signed in as a project owner and gh signed in with admin rights on the repository.
# The webhook URLs carry the key and the secret: they go from here to GitHub's hook settings and nowhere else.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/config.sh"
g() { gcloud --project "$PROJECT" --quiet "$@"; }
number=$(g projects describe "$PROJECT" --format 'value(projectNumber)')
g services enable cloudbuild.googleapis.com compute.googleapis.com secretmanager.googleapis.com apikeys.googleapis.com

# Windows builds: start and delete the CI VMs (which get no service account) and write build logs.
win_sa="osd-ci-windows@$PROJECT.iam.gserviceaccount.com"
g iam service-accounts describe "$win_sa" >/dev/null 2>&1 ||
  g iam service-accounts create osd-ci-windows --display-name "OpenSkydive Windows CI (Cloud Build)"
# The site build reuses the account the GitHub workflow used: it may write only the site's prefix.
site_sa="openskydive-site-deploy@$PROJECT.iam.gserviceaccount.com"
for binding in "$win_sa roles/compute.instanceAdmin.v1" "$win_sa roles/logging.logWriter" "$site_sa roles/logging.logWriter"; do
  set -- $binding
  for try in 1 2 3 4 5 6; do # a new service account takes a few seconds to be known to IAM
    g projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$1" --role "$2" --condition None >/dev/null && break
    ((try < 6)) || exit 1; sleep 10
  done
done

# The secret in the webhook URL, read by Cloud Build's service agent.
g secrets describe osd-ci-webhook >/dev/null 2>&1 ||
  head -c 32 /dev/urandom | base64 | tr -d '/+=\n' | g secrets create osd-ci-webhook --replication-policy automatic --data-file -
g secrets add-iam-policy-binding osd-ci-webhook --role roles/secretmanager.secretAccessor \
  --member "serviceAccount:service-$number@gcp-sa-cloudbuild.iam.gserviceaccount.com" >/dev/null
secret_version=$(g secrets versions list osd-ci-webhook --filter state=ENABLED --sort-by ~createTime --limit 1 --format 'value(name)')
secret=$(g secrets versions access "$secret_version" --secret osd-ci-webhook)
key_name=$(g services api-keys list --filter 'displayName=osd-ci-webhook' --format 'value(name)' | head -1)
[[ -n $key_name ]] || key_name=$(g services api-keys create --display-name osd-ci-webhook \
  --api-target service=cloudbuild.googleapis.com --format 'value(response.name)' 2>/dev/null)
key=$(g services api-keys get-key-string "$key_name" --format 'value(keyString)')

trigger() { # name, service account, ref filter
  local name=$1 sa=$2 filter=$3
  g builds triggers delete "$name" --region "$REGION" >/dev/null 2>&1 || true
  g builds triggers create webhook --name "$name" --region "$REGION" --service-account "projects/$PROJECT/serviceAccounts/$sa" \
    --secret "projects/$PROJECT/secrets/osd-ci-webhook/versions/${secret_version##*/}" --inline-config "$here/${name#osd-}.cloudbuild.yaml" \
    --substitutions '_SHA=$(body.after),_REF=$(body.ref),_BEFORE=$(body.before),_DELETED=$(body.deleted)' \
    --subscription-filter "_DELETED == \"false\" && ($filter)" --description "OpenSkydive ci/gcp/${name#osd-}.sh on GitHub push" >/dev/null
  echo "trigger $name"
}
trigger osd-windows "$win_sa" '_REF == "refs/heads/main" || _REF.startsWith("refs/tags/v")'
trigger osd-site "$site_sa" '_REF == "refs/heads/main"'

hook() { # trigger name: one GitHub push webhook per trigger
  local url="https://cloudbuild.googleapis.com/v1/projects/$PROJECT/locations/$REGION/triggers/$1:webhook?key=$key&secret=$secret&trigger=$1&projectId=$PROJECT"
  local id
  id=$(gh api "repos/$REPO/hooks" --jq ".[] | select(.config.url | startswith(\"https://cloudbuild.googleapis.com/v1/projects/$PROJECT/locations/$REGION/triggers/$1:\")) | .id" | head -1)
  local body
  body=$(printf '{"active":true,"events":["push"],"config":{"url":"%s","content_type":"json","insecure_ssl":"0"}}' "$url")
  if [[ -n $id ]]; then gh api -X PATCH "repos/$REPO/hooks/$id" --input - <<<"$body" >/dev/null
  else gh api -X POST "repos/$REPO/hooks" --input - <<<"$body" >/dev/null; fi
  echo "github hook for $1"
}
hook osd-windows
hook osd-site
