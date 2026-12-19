# Releasing OpenSkydive

Releases are batched and published only after a maintainer confirms them. Each release is a `vX.Y.Z` tag on
`main`, a version commit (`release: vX.Y.Z`) and a GitHub release carrying `OpenSkydive-X.Y.Z.dmg` (also as
`OpenSkydive.dmg`) and `OpenSkydive-X.Y.Z.zip`, the macOS app signed with a Developer ID and notarized, and
`OpenSkydive-Setup-X.Y.Z.exe` (also as `OpenSkydive-Setup.exe`), the Windows installer (see "Windows").

## Steps

```sh
node bin/release.js status            # shipped commits since the last v* tag, next version, ready candidate
node bin/release.js prepare           # candidate of origin/main: fresh clone, version commit, npm ci, npm test,
                                      # app/build.sh --notarize; nothing is pushed
node bin/release.js publish --version X.Y.Z --yes   # after confirmation: push the version commit, tag, release
node bin/release.js discard           # drop a ready candidate
```

- Only commits that touch `app/`, `app-win/`, `src/`, `bin/`, `native/`, `native-win/`, `skills/` or the package files count as shipped;
  documentation and site changes alone never make a release due.
- The next version bumps the patch of the last tag (the first release uses the version in `package.json`).
- `prepare` writes draft notes (`notes.md` next to the zip): issue-linked fixes (`Fixes #n` in a commit) first,
  then the other changes, and the install lines. Rewrite them for users before publishing.
- `prepare` needs notarization credentials: `NOTARY_PROFILE` (a `notarytool` keychain profile), or
  `NOTARY_KEY_PATH`, `NOTARY_KEY_ID` and `NOTARY_ISSUER_ID` (an App Store Connect API key).
- After the zip, `prepare` runs `app/dmg.sh --out <dir>/OpenSkydive-X.Y.Z.dmg`: the app beside an Applications link in a
  compressed image, signed with the app's Developer ID, notarized and stapled (`spctl` must accept it). The candidate
  records it as `dmg` and `dmg_sha256`; `publish` refuses a missing or changed image.
- `publish` uploads `OpenSkydive-X.Y.Z.dmg`, the same image again as `OpenSkydive.dmg`, and the zip. The fixed name
  makes `https://github.com/Mars-CRM-Agent/OpenSkydive/releases/latest/download/OpenSkydive.dmg` the newest release's
  image: the openskydive.bot home page's **Download for Mac** (shown to desktop Mac visitors, `site/download.js`) and
  the READMEs' Quick start link to it, so a release needs no site change.
- `publish` refuses when `origin/main` moved after `prepare` (prepare again) or when the zip changed.
- The candidate and its clone live in `~/.local/state/openskydive/release` (`OPENSKYDIVE_RELEASE_DIR` overrides).

## Update check in the app

The app reads `https://api.github.com/repos/Mars-CRM-Agent/OpenSkydive/releases/latest` 10 s after launch,
every 24 h and from **Check for Updates…** (app menu and menu bar menu). A newer tag turns that item into
**Update Available (vX.Y.Z)…**, which opens the release page; nothing installs by itself. Drafts and
pre-releases are never offered. For a scripted check, `OPENSKYDIVE_UPDATE_FEED=file:///path/release.json`
replaces the feed and `--update-result <path>` writes one check's outcome as JSON.

## Windows

Decided by the founder (2026-12-17). A Windows release is a per-user installer, `OpenSkydive-Setup-X.Y.Z.exe` (also
as `OpenSkydive-Setup.exe`, the fixed name the home page links for Windows visitors), that installs to
`%LOCALAPPDATA%\Programs\OpenSkydive` without administrator rights. Every executable and the installer are signed
with Azure Artifact Signing (Trusted Signing) once the company's account exists (see "Windows signing").

### Installer: Inno Setup

The installer is [Inno Setup](https://jrsoftware.org/isinfo.php) (`app-win/installer/OpenSkydive.iss`), not Velopack:

- The install path is fixed by the founder's decision and by the code that finds the parts: the service looks for
  the helper at `%LOCALAPPDATA%\Programs\OpenSkydive\openskydive-native.exe` (`src/platform/win32.js`), and the app
  looks for `runtime\node.exe` and `service\bin\openskydive.js` beside its own exe (`ServiceSupervisor.cs`).
  Velopack installs to `%LOCALAPPDATA%\<id>\current` with its own `Update.exe` beside it; Inno installs to any path.
- Start menu entry, `openskydive://`, the start-at-login value and a clean uninstall are declared in one script,
  with the same registry keys and quoting as `ProtocolRegistrar.cs` and `StartupRegistrar.cs`.
- Inno signs the installer and its uninstaller through the same `sign.ps1` as the executables.
- Self-update stays simple: running a newer Setup over an install upgrades it in place (same `AppId`); it stops the
  app, its service and the helper first (only processes whose executable lives under the install directory),
  replaces `service\` and `runtime\` whole, and with `/VERYSILENT /RELAUNCH` reopens the app. Velopack's delta
  updates are not needed for a 60 MB app that ships every few weeks.

Layout under `%LOCALAPPDATA%\Programs\OpenSkydive`:

| Path | From |
|---|---|
| `OpenSkydive.exe` and the .NET / Windows App SDK files | `app-win/build.ps1 -Version X.Y.Z` (self-contained) |
| `openskydive-native.exe` | `native-win`, `cargo build --release --locked` |
| `runtime\node.exe` | Node, pinned by version and SHA256 in `app-win/package.ps1` |
| `service\` (`bin`, `src`, `skills`, `package.json`, production `node_modules`) | this repository, `npm ci --omit=dev` |

Uninstall removes the program, the Start menu entry, `HKCU\Software\Classes\openskydive` and the `Run` value
`OpenSkydive`. Settings and state in `%APPDATA%\OpenSkydive` and `%LOCALAPPDATA%\OpenSkydive` stay, as they do when
the macOS app is dragged to the Trash. With no settings file yet, the app takes "Start at Login" from the
installer's choice (`AppPrefs.cs`).

### Building

`app-win/package.ps1 -Version X.Y.Z [-OutDir <dir>] [-RequireSigning]` builds everything on a Windows host with the
.NET 10 SDK, Rust, Node and npm, and Inno Setup 7 (`innosetup-7.x.exe /CURRENTUSER`, or `OPENSKYDIVE_ISCC`). It
writes `OpenSkydive-Setup-X.Y.Z.exe`, `OpenSkydive-Setup.exe` and `windows.json` (version, sha256, Node version,
each executable's signature status).

`node bin/release.js prepare` builds the Windows installer of the same version commit after the macOS assets:
it archives the commit, copies it to `OPENSKYDIVE_WIN_HOST` (an SSH alias) under `OPENSKYDIVE_WIN_DIR` (default
`%USERPROFILE%\openskydive-release`), runs `package.ps1` there as a one-shot scheduled task in the signed-in user's
session (so a dropped SSH connection does not kill the build), and copies the installer back. The candidate records
it as `windows` (`setup`, `setup_sha256`, `signed`). `prepare --no-windows` skips the step.
`node bin/release.js windows --version X.Y.Z [--ref <rev>]` builds a trial installer of any commit the same way and
touches no candidate.

`publish` uploads `OpenSkydive-Setup-X.Y.Z.exe` and the same file as `OpenSkydive-Setup.exe` with the macOS assets.
It refuses a changed installer, and an unsigned one unless the command says `--unsigned-windows`, which needs the
founder's explicit agreement for that release.

### Windows signing

`app-win/sign.ps1` signs with SignTool and the Artifact Signing dlib once these are set on the build host (user
environment variables, so the scheduled task sees them):

- `OPENSKYDIVE_SIGN_METADATA`: `metadata.json` with `Endpoint` (the account's region, e.g.
  `https://eus.codesigning.azure.net`), `CodeSigningAccountName` and `CertificateProfileName`.
- `OPENSKYDIVE_SIGN_DLIB`: `Azure.CodeSigning.Dlib.dll` (x64) from
  `winget install -e --id Microsoft.Azure.ArtifactSigningClientTools`.
- `OPENSKYDIVE_SIGNTOOL` (optional): `signtool.exe`; by default the newest Windows SDK x64 SignTool (not 10.0.20348).
- A signed-in Azure identity with the role **Artifact Signing Certificate Profile Signer** on the profile (Azure CLI
  `az login`, or the environment credentials of an app registration).

Without them `package.ps1` builds an unsigned installer and says so (`signed: false`); `-RequireSigning` makes that an
error. Timestamps come from `http://timestamp.acs.microsoft.com`, so signatures outlive the 3-day certificates.

## Update check in the Windows app

The same check as the macOS app (`app-win/src/OpenSkydive.Win/Shell/UpdateCheck.cs`): `releases/latest` 10 s after
launch, every 24 h and from **Check for Updates…** in the tray menu (after Contact Support, as on macOS). A newer
tag turns the item into **Update Available (vX.Y.Z)…**, which opens the release page; nothing installs by itself.
`OPENSKYDIVE_UPDATE_FEED` (an `https://` or `file:///` JSON) and `--update-result <path>` work as on macOS. The
current version is the app's product version, which `package.ps1` sets from the release version.
