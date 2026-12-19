# macOS reference captures

The reference images for [../windows-app-parity.md](../windows-app-parity.md). They are not committed (they show local
model names and change with every release); anyone can recreate them from a build of `app/` with the launch options below.

Capture: `app/build.sh`, then for each row run `app/build/OpenSkydive.app/Contents/MacOS/OpenSkydive <options> --window-list <file>
-AppleLanguages "(<lang>)"` inside `openskydive queue --`, wait 3 s (4 s for onboarding and the Agent card, none for the
companion, which hides 3.5 s after its last step), and run `screencapture -x -o -l<window>` for each window in the list.
Images are 2x; sizes below are in points. Glass is captured without its backdrop, so it reads as its tint over nothing
(#272727 for the dark glass). Dark appearance only: a light capture needs the system appearance switched and is
taken from the source values instead (each spec gives both).

| State | Language | Launch options | Size (pt) | SHA-256 (first 12) |
|---|---|---|---|---|
| `bar-agentmenu` | en | `--show hud --agent-menu-open` | 600 × 436 | `1ff07f81a70a` |
| `bar-empty` | en | `--show hud` | 600 × 136 | `f5e92a694fa2` |
| `bar-empty` | zh-Hans | `--show hud` | 600 × 136 | `c9721e0bf587` |
| `bar-failed` | en | `--show failed` | 600 × 136 | `95e5606a54c5` |
| `bar-finished` | en | `--show finished` | 600 × 136 | `ce1787137691` |
| `bar-listening` | en | `--show listening` | 600 × 136 | `43196f76fdfc` |
| `bar-listening` | zh-Hans | `--show listening` | 600 × 136 | `7e2b2f8383ee` |
| `bar-output` | en | `--show output` | 600 × 436 | `5a625eedf3a0` |
| `bar-running-scale160` (window 0) | en | `--show running -hudScale 1.6` | 960 × 218 | `6775504aba58` |
| `bar-running-scale70` (window 0) | en | `--show running -hudScale 0.7` | 420 × 95 | `f1757ef99e01` |
| `bar-running` (window 0) | en | `--show running` | 600 × 136 | `a5b53a8528cd` |
| `bar-scale160` | en | `--show hud -hudScale 1.6` | 960 × 218 | `e20df4991fc0` |
| `bar-scale70` | en | `--show hud -hudScale 0.7` | 420 × 95 | `51faa2ca3ac5` |
| `bar-steer` (window 0) | en | `--show steer` | 600 × 136 | `d80eaa196e86` |
| `bar-steer` (window 0) | zh-Hans | `--show steer` | 600 × 136 | `debc46cdd36a` |
| `bar-stopped` | en | `--show stopped` | 600 × 136 | `a736e5debff7` |
| `bar-stopped` | zh-Hans | `--show stopped` | 600 × 136 | `953c790c9327` |
| `bar-tasks` (window 0) | en | `--show tasks` | 600 × 232 | `c45086690d02` |
| `bar-typing` | en | `--show typing` | 600 × 136 | `c4aa08741e02` |
| `companion` (window 0) | en | `--show companion` | 210 × 64 | `d5def9d67254` |
| `companion` (window 1) | en | `--show companion` | 210 × 64 | `dcdae5cbcf1b` |
| `onboarding-1` | en | `--show onboarding --onboarding-page 0` | 1000 × 688 | `775402ce9174` |
| `onboarding-1` | zh-Hans | `--show onboarding --onboarding-page 0` | 1000 × 688 | `a15a4ef3eec8` |
| `onboarding-2` | en | `--show onboarding --onboarding-page 1` | 1000 × 688 | `5a7b09b8e84d` |
| `onboarding-2` | zh-Hans | `--show onboarding --onboarding-page 1` | 1000 × 688 | `d5102c8b2d15` |
| `onboarding-3` | en | `--show onboarding --onboarding-page 2` | 1000 × 688 | `cefa9739985e` |
| `onboarding-3` | zh-Hans | `--show onboarding --onboarding-page 2` | 1000 × 688 | `105a5d743af6` |
| `settings-account` | en | `--show settings --settings-tab account` | 780 × 648 | `79c8b35b9a0f` |
| `settings-agents` | en | `--show settings --settings-tab agents` | 780 × 648 | `fe9ba348314c` |
| `settings-general` | en | `--show settings --settings-tab general` | 780 × 648 | `b19ba48efcea` |
| `settings-general` | zh-Hans | `--show settings --settings-tab general` | 780 × 648 | `b95eff6c5e1e` |
| `settings-model` | en | `--show settings --settings-tab model` | 780 × 648 | `54864df6c21a` |
| `settings-permissions` | en | `--show settings --settings-tab permissions` | 780 × 648 | `67b41c9a81f5` |
| `settings-service` | en | `--show settings --settings-tab service` | 780 × 648 | `4803777a5c4a` |
| `settings-shortcuts` | en | `--show settings --settings-tab shortcuts` | 780 × 648 | `383750f02036` |
| `settings-voice` | en | `--show settings --settings-tab voice` | 780 × 648 | `99973b1f413b` |
| `whatsnew` | en | `--show whatsnew` | 680 × 788 | `c9ccdec93a7b` |
| `whatsnew` | zh-Hans | `--show whatsnew` | 680 × 788 | `ced6e710800d` |
