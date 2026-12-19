#!/usr/bin/env bash
# Cloud Build step of the Windows CI, run from a checkout of the pushed commit (see windows.cloudbuild.yaml):
# starts a Windows VM from the baked image (family osd-ci-win), whose startup script run-tests.ps1 tests
# the commit, streams the VM's serial output into the build log and fails the build when the tests fail.
# Env: SHA (the commit), REF (refs/heads/main or refs/tags/v…), BEFORE (the branch's previous commit), BUILD_ID.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/config.sh"
# A branch push runs only when it changes what the tests cover (a tag always runs).
if [[ $REF == refs/heads/* ]] && git cat-file -e "${BEFORE}^{commit}" 2>/dev/null; then
  changed=$(git diff --name-only "$BEFORE" "$SHA") # not piped into grep -q: pipefail would see SIGPIPE
  if ! grep -qE '^(src/|bin/|test/|native-win/|ci/gcp/|package(-lock)?\.json$)' <<<"$changed"; then
    echo "nothing under src, bin, test, native-win or ci/gcp changed in ${BEFORE:0:7}..${SHA:0:7}: no Windows run"
    exit 0
  fi
fi
name="osd-ci-${BUILD_ID:0:8}-${SHA:0:7}"
gcloud compute instances create "$name" --project "$PROJECT" --zone "$ZONE" --machine-type "$MACHINE" \
  --image-family "$IMAGE_FAMILY" --boot-disk-size "${DISK_GB}GB" --boot-disk-type pd-balanced --subnet "$SUBNET" \
  --no-service-account --no-scopes --labels osd-ci=run --max-run-duration 50m --instance-termination-action DELETE \
  --metadata-from-file windows-startup-script-ps1="$here/run-tests.ps1" --metadata "osd-sha=$SHA" --format 'value(name)'
trap 'gcloud compute instances delete "$name" --project "$PROJECT" --zone "$ZONE" --quiet >/dev/null 2>&1 || true' EXIT
err=$(mktemp); start=0; deadline=$((SECONDS + 45 * 60))
while ((SECONDS < deadline)); do
  out=$(gcloud compute instances get-serial-port-output "$name" --project "$PROJECT" --zone "$ZONE" --start "$start" 2>"$err" || true)
  next=$(sed -n 's/.*--start=\([0-9]*\).*/\1/p' "$err" | tail -1); start=${next:-$start}
  # Keep only the startup script's own lines, without the agent's prefix:
  # 2026-12-17T16:37:26.3772Z [INFO]: Metadata key("windows-startup-script-ps1"), command("powershell.exe"): <line>
  sed -n 's/^.*Metadata key("windows-startup-script-ps1"), command("powershell.exe"): //p' <<<"$out"
  result=$(sed -n 's/.*OSD-CI RESULT \([0-9]*\).*/\1/p' <<<"$out" | tail -1)
  [[ -n $result ]] && { echo "Windows tests exit $result"; exit "$result"; }
  sleep 15
done
echo "no result from $name within 45 minutes"
exit 1
