# OpenSkydive for Windows

Native WinUI 3 desktop app for OpenSkydive on Windows 10 (19041+) and Windows 11.

## Layout

| Path | Role |
|---|---|
| `OpenSkydive.Win.sln` | Visual Studio / dotnet solution |
| `build.ps1` | Restore, build, and publish self-contained output to `build/` |
| `src/OpenSkydive.Win/Design/` | Liquid glass primitives, tokens, motion, and generic controls |
| `src/OpenSkydive.Win/CommandBar/` | Command bar window, voice/text input, and agent loop UI |
| `src/OpenSkydive.Win/Companion/` | Click-through cursor companion overlay |
| `src/OpenSkydive.Win/Shell/` | Tray icon, single-instance bridge, `openskydive://` protocol, service supervisor, What's New, Contact Support |
| `src/OpenSkydive.Win/Settings/` | Sidebar settings window and config/requirements panes |
| `src/OpenSkydive.Win/Onboarding/` | Three-page onboarding flow |
| `src/OpenSkydive.Win/Strings/` | `.resw` localization tables (`en-US`, `zh-Hans`, `zh-Hant`) |

## Build

Requires Windows 10 19041+ and .NET 10 SDK (no Visual Studio required):

```powershell
.\build.ps1
# Self-contained output lands in .\build\OpenSkydive.exe
```

Options:

- `-Configuration Debug|Release` (default: `Release`)
- `-Platform x64|ARM64` (default: `x64`)
- `-NoPublish` (build only, skip self-contained publish)
- `-Clean` (remove `build/`, `bin/`, and `obj/` first)
