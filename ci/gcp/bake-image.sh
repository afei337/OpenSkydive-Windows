#!/usr/bin/env bash
# Bakes the Windows CI image (family osd-ci-win) once, or again when the toolchain should move:
#   ci/gcp/bake-image.sh <commit sha whose npm and cargo dependencies warm the caches>
# Needs gcloud signed in with Compute Admin on the project. Takes about 30 minutes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/config.sh"
sha=${1:?usage: bake-image.sh <sha>}
name="osd-ci-bake-$(date +%Y%m%d%H%M)"
gcloud compute instances create "$name" --project "$PROJECT" --zone "$ZONE" --machine-type "$MACHINE" \
  --image-family "$BASE_IMAGE_FAMILY" --image-project windows-cloud --boot-disk-size "${DISK_GB}GB" --boot-disk-type pd-balanced \
  --subnet "$SUBNET" --no-service-account --no-scopes --labels osd-ci=bake \
  --metadata-from-file windows-startup-script-ps1="$here/bake-image.ps1" \
  --metadata "osd-sha=$sha,osd-node-version=$NODE_VERSION" --max-run-duration 3h --instance-termination-action DELETE
trap 'gcloud compute instances delete "$name" --project "$PROJECT" --zone "$ZONE" --quiet >/dev/null 2>&1 || true' EXIT
err=$(mktemp); deadline=$((SECONDS + 7200)); start=0
while :; do
  out=$(gcloud compute instances get-serial-port-output "$name" --project "$PROJECT" --zone "$ZONE" --start "$start" 2>"$err" || true)
  next=$(sed -n 's/.*--start=\([0-9]*\).*/\1/p' "$err" | tail -1); start=${next:-$start}
  grep -o 'OSD-BAKE .*' <<<"$out" || true
  grep -q 'OSD-BAKE FAILED' <<<"$out" && exit 1
  status=$(gcloud compute instances describe "$name" --project "$PROJECT" --zone "$ZONE" --format 'value(status)')
  [[ $status == TERMINATED ]] && break
  ((SECONDS < deadline)) || { echo "bake timed out"; exit 1; }
  sleep 20
done
image="osd-ci-win-$(date +%Y%m%d%H%M)"
gcloud compute images create "$image" --project "$PROJECT" --family "$IMAGE_FAMILY" --source-disk "$name" \
  --source-disk-zone "$ZONE" --storage-location "$REGION" --labels osd-ci=image
echo "image $image (family $IMAGE_FAMILY)"
