# Startup script of the one-off VM that bakes the CI image (bake-image.sh): Node, Rust (MSVC) and the
# Visual Studio C++ build tools, machine-wide, plus warm npm and cargo caches. It ends with GCESysprep,
# which shuts the VM down; bake-image.sh then makes the image from its disk.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
function Say($m) { Write-Output "OSD-BAKE $m" }
function Attr($k) { Invoke-RestMethod "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$k" -Headers @{ "Metadata-Flavor" = "Google" } }
if (Test-Path C:\osd-ci\baked) { Say "already baked"; exit 0 }
New-Item -ItemType Directory -Force C:\osd-ci | Out-Null
Set-Location C:\osd-ci
try {
  # The voice tests (and model installs) unpack .tar.bz2 with the system tar: Windows Server 2022's
  # libarchive 3.5 has no bzip2; Server 2025's, like Windows 11 24H2's, does.
  $tar = (tar --version) -join " "
  Say "$tar"
  if ($tar -notmatch "bz2lib") { throw "this tar cannot read .tar.bz2" }
  $node = Attr osd-node-version
  Say "node $node"
  Invoke-WebRequest "https://nodejs.org/dist/v$node/node-v$node-x64.msi" -OutFile node.msi
  Start-Process msiexec.exe -Wait -ArgumentList "/i node.msi /qn /norestart"

  Say "visual studio build tools"
  Invoke-WebRequest "https://aka.ms/vs/17/release/vs_BuildTools.exe" -OutFile vs.exe
  $p = Start-Process .\vs.exe -Wait -PassThru -ArgumentList "--quiet --wait --norestart --nocache --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  if ($p.ExitCode -notin 0, 3010) { throw "vs_BuildTools exit $($p.ExitCode)" }

  Say "rust"
  [Environment]::SetEnvironmentVariable("RUSTUP_HOME", "C:\rust\rustup", "Machine")
  [Environment]::SetEnvironmentVariable("CARGO_HOME", "C:\rust\cargo", "Machine")
  $env:RUSTUP_HOME = "C:\rust\rustup"; $env:CARGO_HOME = "C:\rust\cargo"
  Invoke-WebRequest "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe" -OutFile rustup-init.exe
  .\rustup-init.exe -y --profile minimal --default-toolchain stable --no-modify-path
  if ($LASTEXITCODE) { throw "rustup-init exit $LASTEXITCODE" }
  $path = [Environment]::GetEnvironmentVariable("Path", "Machine")
  [Environment]::SetEnvironmentVariable("Path", "$path;C:\rust\cargo\bin", "Machine")
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine")

  Say "warm caches"
  $sha = Attr osd-sha
  Invoke-WebRequest "https://codeload.github.com/Mars-CRM-Agent/OpenSkydive/tar.gz/$sha" -OutFile src.tgz
  New-Item -ItemType Directory -Force warm | Out-Null
  tar -xzf src.tgz -C warm --strip-components 1
  Push-Location warm; npm ci --no-audit --no-fund; Pop-Location
  Push-Location warm\native-win; cargo test --locked --no-run; Pop-Location
  Remove-Item -Recurse -Force warm, src.tgz, node.msi, vs.exe, rustup-init.exe
  node --version; cargo --version
  New-Item C:\osd-ci\baked | Out-Null
  Say "DONE"
} catch {
  Say "FAILED $_"
  exit 1
}
# Generalize and shut down; the next boot (a CI VM) gets a fresh identity.
& "C:\Program Files\Google\Compute Engine\sysprep\gcesysprep.bat"
