# Continuous integration

CI runs on Google Cloud Build in the project `mars-gfs-canary-test` (region `asia-southeast1`), not on GitHub
Actions. Every file is in `ci/gcp/`. A GitHub push webhook calls a Cloud Build webhook trigger; results stay in
Cloud Build and are not posted back to GitHub.

| Trigger | Runs on | Does |
|---|---|---|
| `osd-windows` | a push to `main` that changes `src/`, `bin/`, `test/`, `native-win/`, `ci/gcp/` or `package*.json`; every `v*` tag | `npm test` (unit tests: fakes, temp dirs, port 0) and native-win's `cargo test --locked` on Windows Server 2025 |
| `osd-site` | a push to `main` that changes `site/` | publishes `site/` of `main` to `gs://mars-crm-public-media/openskydive-site`, which https://openskydive.bot serves |

Live tests (`test/e2e-*.js`) need a signed-in desktop and still run on a real PC. Pull requests are not built:
the webhook triggers take pushes to this repository only, so no outside code runs with project credentials.

## How a Windows run works

1. The trigger's build config (`windows.cloudbuild.yaml`, installed inline, so a push cannot change it) clones the
   repository and checks that the pushed commit is on `main` or is the pushed `v*` tag. Then it runs
   `ci/gcp/windows.sh` from that commit.
2. `windows.sh` skips a push that changes nothing the tests cover. Otherwise it starts a VM from the image family
   `osd-ci-win`, with `run-tests.ps1` as its startup script.
3. The VM downloads the commit from GitHub, runs the tests and prints `OSD-CI RESULT <code>`. `windows.sh` streams
   the VM's serial output into the build log and exits with that code. Then it deletes the VM.
4. The VM gets no service account, and its VPC (`osd-ci`) has no ingress rule. The VM deletes itself after 50
   minutes even when the build is gone.

## Looking at runs

```bash
gcloud builds list --project mars-gfs-canary-test --region asia-southeast1 --limit 10
gcloud builds log <build id> --project mars-gfs-canary-test --region asia-southeast1
```

Console: https://console.cloud.google.com/cloud-build/builds;region=asia-southeast1?project=mars-gfs-canary-test

## Maintenance

- `ci/gcp/setup.sh` installs or updates the service accounts, the webhook secret and API key, both triggers and
  both GitHub webhooks. Run it again after changing a `*.cloudbuild.yaml`.
- `ci/gcp/bake-image.sh <sha>` bakes a new `osd-ci-win` image: Node (`NODE_VERSION` in `config.sh`), the Visual
  Studio C++ build tools, Rust stable (MSVC), and npm and cargo caches warmed from that commit. It takes about 30
  minutes. New runs use the newest image of the family. Bake again to move the toolchain, then delete old images.
- `ci/gcp/run.sh windows|site <sha>` runs a trigger on one commit by hand, with the payload GitHub's push
  webhook sends (`gcloud builds triggers run` does not apply to webhook triggers).
