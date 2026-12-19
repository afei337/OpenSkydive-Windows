# Startup script of a Windows CI VM (windows.sh): fetches the commit in metadata `osd-sha` from GitHub,
# runs the unit tests (`npm test`, then native-win's `cargo test`) and prints one line
# "OSD-CI-RESULT <exit code>". Its output reaches the build log through serial port 1. The VM has no
# service account and its network takes no ingress, so the code under test holds no credentials.
$ProgressPreference = "SilentlyContinue"
$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine")
$env:RUSTUP_HOME = "C:\rust\rustup"; $env:CARGO_HOME = "C:\rust\cargo"
$env:CI = "true"
function Say($m) { Write-Output "OSD-CI $m" }
$code = 1
try {
  $sha = Invoke-RestMethod "http://metadata.google.internal/computeMetadata/v1/instance/attributes/osd-sha" -Headers @{ "Metadata-Flavor" = "Google" }
  Say "commit $sha on $env:COMPUTERNAME, node $(node --version), $(cargo --version)"
  Set-Location C:\
  Invoke-WebRequest "https://codeload.github.com/Mars-CRM-Agent/OpenSkydive/tar.gz/$sha" -OutFile src.tgz
  New-Item -ItemType Directory -Force C:\w | Out-Null
  tar -xzf src.tgz -C C:\w --strip-components 1
  Set-Location C:\w
  Say "npm ci"
  npm ci --no-audit --no-fund 2>&1 | Write-Output
  if ($LASTEXITCODE) { throw "npm ci exit $LASTEXITCODE" }
  Say "npm test"
  node test/run.js --test-timeout=120000 2>&1 | Write-Output
  $npm = $LASTEXITCODE
  Say "cargo test (native-win)"
  Push-Location native-win
  cargo test --locked 2>&1 | Write-Output
  $cargo = $LASTEXITCODE
  Pop-Location
  Say "npm test exit $npm, cargo test exit $cargo"
  $code = [int]($npm -ne 0 -or $cargo -ne 0)
} catch {
  Say "error: $_"
}
Say "RESULT $code"
