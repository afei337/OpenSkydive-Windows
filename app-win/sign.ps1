# Signs files with Azure Artifact Signing (Trusted Signing) through SignTool and the Artifact Signing dlib.
#   .\sign.ps1 <file> [<file> ...]     sign each file; exit 1 on any failure
#   .\sign.ps1 -Check                  exit 0 when signing is configured, 3 when it is not
# Configuration (docs/releasing.md, "Windows signing"):
#   OPENSKYDIVE_SIGN_METADATA  metadata.json: {"Endpoint":"https://<region>.codesigning.azure.net",
#                              "CodeSigningAccountName":"<account>","CertificateProfileName":"<profile>"}
#   OPENSKYDIVE_SIGN_DLIB      Azure.CodeSigning.Dlib.dll (x64), from Microsoft.Azure.ArtifactSigningClientTools
#   OPENSKYDIVE_SIGNTOOL       signtool.exe (optional; default: newest Windows SDK x64 signtool)
# The dlib signs as the signed-in Azure identity (Azure CLI, environment credentials or managed identity), which
# needs the role "Artifact Signing Certificate Profile Signer" on the certificate profile.
param(
    [switch]$Check,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Files
)

$ErrorActionPreference = "Stop"

function Find-SignTool {
    if ($env:OPENSKYDIVE_SIGNTOOL) { return $env:OPENSKYDIVE_SIGNTOOL }
    $kits = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    $found = Get-ChildItem $kits -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^10\.' -and $_.Name -notmatch '^10\.0\.20348' } |
        Sort-Object { [version]$_.Name } -Descending |
        ForEach-Object { Join-Path $_.FullName "x64\signtool.exe" } |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    return $found
}

$metadata = $env:OPENSKYDIVE_SIGN_METADATA
$dlib = $env:OPENSKYDIVE_SIGN_DLIB
$configured = $metadata -and $dlib
if ($Check) {
    if (-not $configured) { Write-Host "signing: not configured (OPENSKYDIVE_SIGN_METADATA, OPENSKYDIVE_SIGN_DLIB)"; exit 3 }
    foreach ($p in @($metadata, $dlib)) { if (-not (Test-Path $p)) { Write-Error "signing: missing $p" } }
    if (-not (Find-SignTool)) { Write-Error "signing: no signtool.exe (install the Windows SDK or set OPENSKYDIVE_SIGNTOOL)" }
    exit 0
}
if (-not $configured) { Write-Error "signing: not configured (OPENSKYDIVE_SIGN_METADATA, OPENSKYDIVE_SIGN_DLIB)" }
$signtool = Find-SignTool
if (-not $signtool) { Write-Error "signing: no signtool.exe" }

foreach ($file in $Files) {
    & $signtool sign /v /fd SHA256 /tr "http://timestamp.acs.microsoft.com" /td SHA256 /dlib $dlib /dmdf $metadata $file
    if ($LASTEXITCODE -ne 0) { Write-Error "signing: signtool failed on $file ($LASTEXITCODE)" }
    $sig = Get-AuthenticodeSignature $file
    if ($sig.Status -ne "Valid") { Write-Error "signing: $file is $($sig.Status) after signing" }
    Write-Host "signed: $file ($($sig.SignerCertificate.Subject))"
}
