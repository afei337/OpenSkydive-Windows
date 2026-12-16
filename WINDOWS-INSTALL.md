# OpenSkydive Windows 安装、配置、绘制与桌面界面说明

日期：2026-12-16  
源码目录：`E:\AI常规任务\OpenSkydive`  
仓库提交：`e1a4079`（`main` 分支浅克隆）

## 一、当前状态

OpenSkydive 已在 Windows 上完成编译、配置并跑通，且补齐了真实鼠标 `draw` 与 Windows 桌面外壳：

- Windows 原生 helper：`native-win\target\release\openskydive-native.exe`
- 后台服务：`http://127.0.0.1:18790/mcp`
- `/health` 返回 200，`doctor` 全部通过
- Rust 单元测试：**26 项通过、0 失败**
- Node 测试：**208 项通过、0 失败、3 项 macOS 专属跳过**
- 计算器 MCP 端到端验收：**7 项通过、0 失败、0 待定**
- Windows 绘制端到端验收：**7 项通过、0 失败**
- Windows 桌面壳：`windows-shell\bin\OpenSkydiveHud.exe`（托盘、HUD、指令栏、全局快捷键、语音听写、三页设置、权限与设备引导）

## 二、模型与执行器配置

配置文件：`C:\Users\huawei\AppData\Roaming\OpenSkydive\config.json`

- provider：`agent2api-gpt`
- baseUrl：`http://127.0.0.1:3071/v1`
- model：`gpt-6.2-sol`
- API 密钥：配置文件只写 `apiKeyEnv: AGENT2API_KEY`，未明文保存密钥
- 坐标约定：`pixels`
- executor：`native`
- agent：`provider = agent2api-gpt`，`speed = balanced`
- 绘制：`canDraw = true`，Windows 执行器 `draw = true`

运行服务的终端或进程必须能读取环境变量 `AGENT2API_KEY`；修改后需重启服务。

## 三、已验证的 Windows 能力

1. `openskydive.cmd doctor`：helper、交互式桌面、中等完整性、UI Automation、窗口捕获、视觉模型均正常。
2. `node test/e2e-win.js`：后台操作计算器完成 `12+30=42`，前台窗口和鼠标位置不变。
3. 自然语言 Agent：后台打开计算器并算出 `17+25=42`。
4. 自然语言 Agent：后台打开记事本并输入 `Hello OpenSkydive Windows`，不保存文件。
5. `draw` 实测：通过 MCP 在 Windows 画图中画出“鹅鹅骑自行车”简笔画，共 516 段，绘制后恢复前台窗口和鼠标位置。
6. `node test/draw-win.js`：在画图中真实绘制、检查像素变化、拒绝标题栏/工具栏目标、恢复前台窗口和鼠标位置，**7 项全部通过**。
7. 自然语言 Agent 绘制：输入“打开画图，用画笔在画布上画一个简单的笑脸”，Agent 自动完成 `open_app → observe → draw` 并确认画面已变化。
8. 全局快捷键：`Ctrl+Space` 真实触发指令栏显示/隐藏；`Ctrl+Alt+Esc` 向服务发送停止请求。
9. 桌面全链路：通过指令栏粘贴并发送“打开计算器，清零后计算 3+4…”，服务执行完成，SSE 把状态与最终结果推送到右下角 HUD。
10. 托盘与设置：托盘图标常驻，包含打开指令栏、显示/隐藏 HUD、停止任务、快捷键与开机自启设置、打开模型配置和使用说明、退出托盘界面。
11. 语音听写：默认 `Ctrl+Alt+Space` 开始/停止听写；后端为本地 `faster-whisper small` 中文模型（`sounddevice` 从默认麦克风录音），旧 SAPI 仅作模型缺失回退。
12. 语音实测：真实中文语音文件经 HUD 听写识别为“在画图里画一个太阳。”，写入指令栏并按 Enter 发送；Agent 打开画图，画出圆形加 16 条光芒并返回成功。
13. 首次运行引导：自动弹出“Windows 权限与设备引导”，显示服务、`doctor` 执行器、UI Automation、窗口捕获、麦克风隐私、语音模型状态和快捷键状态。
14. 三页设置：通用 / 模型 / 代理全部可加载并保存；模型页读取 `agent2api-gpt / gpt-6.2-sol / pixels / AGENT2API_KEY`，代理页读取规划器、速度、决策器、记忆、最大轮数、常驻指令；保存后配置原有字段保留。

服务端日志：`%LOCALAPPDATA%\OpenSkydive\openskydive.log`  
原生 helper 日志：`%LOCALAPPDATA%\OpenSkydive\native.log`

## 四、日常使用

在项目目录 `E:\AI常规任务\OpenSkydive` 下执行：

```powershell
# 健康检查
openskydive.cmd doctor

# 后台启动服务（已运行时会直接提示）
.\windows-start.cmd

# 启动托盘、HUD 和全局快捷键界面（可加入开机自启）
.\windows-hud.cmd

# 直接打开设置窗口（托盘已运行时会唤起已有实例）
.\windows-settings.cmd

# 停止服务
.\windows-stop.cmd

# 发送自然语言指令
.\windows-agent.cmd "打开计算器，清零后计算 17+25，并确认显示 42"

# 让 Agent 在画图中画图
.\windows-agent.cmd "打开画图，用画笔在画布上画一个简单的笑脸，不要保存。"
```

PowerShell 执行策略可能拦截 `openskydive.ps1`，统一使用 `openskydive.cmd`。

托盘界面运行后：

- `Ctrl+Space`：打开/关闭指令栏；输入指令后按 Enter 发送，Esc 隐藏。
- `Ctrl+Alt+Esc`：停止当前任务。
- `Ctrl+Alt+Space`：开始/停止语音听写，识别文本会追加到指令栏。
- 托盘菜单：语音听写、权限与设备引导、三页设置、开启开机自动启动、打开模型配置或使用说明。
- 设置窗口：通用页管理快捷键、HUD 自动隐藏、开机自启、语音/麦克风与重启服务；模型页管理 provider/baseUrl/model/坐标约定/API Key 环境变量/stream/canDraw；代理页管理规划器、速度、decider、记忆模型、最大轮数、实时语音开关、常驻指令和清空记忆。
- 指令栏发送、任务状态、工具步骤和最终结果会通过 SSE 实时显示在 HUD；完成后 HUD 45 秒自动隐藏。

接入 Codex CLI 时，在 Codex 的 `config.toml` 中加入：

```toml
[mcp_servers.openskydive]
url = "http://127.0.0.1:18790/mcp"
```

## 五、Windows `draw` 的实现范围

- 使用真实鼠标 `SendInput` 绘制窗口截图像素坐标中的多段线，按 3 像素插值，支持多显示器绝对坐标。
- 保存并恢复光标位置、前台窗口和键盘焦点；绘制期间允许目标窗口短暂到前台。
- 绘制前校验收到的窗口 ID、截图尺寸/宽高比和窗口位置，防止画到错误窗口。
- 对每条折线的起点、中点、终点做窗口归属与 UIA 控件检查；按钮、文本、列表、标题栏、工具栏等会拒绝绘制。
- 每 6 条折线分块传输，可在块间中止；焦点被抢时最多重新激活 3 次，窗口移动或被遮挡则停止。
- 高完整性（管理员）窗口会被 `permission: elevated` 拒绝；安全软件可能拦截模拟输入。

## 六、仍与 macOS 不同的部分

- 已有托盘、HUD、指令栏、全局快捷键、语音听写、三页设置和首次运行引导。Windows 没有 macOS 的 TCC 授权，改用麦克风隐私、语音模型状态和 `doctor` 自检。
- 语音听写使用本地 `faster-whisper small`（Python 3.13 + `sounddevice` + `faster-whisper`），模型目录为 `D:\Apps\whisper-models\faster-whisper-small`；默认使用系统默认麦克风，也可用 `OPENSKYDIVE_VOICE_INPUT` 指定输入设备，或用 `OPENSKYDIVE_VOICE_WAV` 喂入 WAV 做自动化测试。
- 语音听写使用 `Ctrl+Alt+Space` 切换，不模拟 macOS 的轻点左 Control 键；快捷键可在通用页修改。
- 暂无 Windows 安装包，本次以项目目录和后台脚本方式运行。
- Chromium / Electron 和部分 XAML 键盘组合需要窗口先获得焦点，可能返回 `needs-focus`。
- Windows OCR 对小号中文弱于 macOS Vision。
- macOS 的屏幕录制、辅助功能、输入监控权限在 Windows 上不存在，无需配置。

## 七、本次源码改动

- `native-win/src/appname.rs`：Calculator/Notepad/Explorer/Paint 等友好名称别名。
- `native-win/src/input/draw.rs`：真实鼠标插值绘制、光标恢复。
- `native-win/src/win/draw.rs`：绘制会话、窗口稳定、画布校验、重激活与恢复。
- `native-win/src/win/focus.rs`：显式前台激活与 Alt 解锁回退。
- `native-win/src/win/uia.rs`：绘制点控件/文本/标题栏安全校验。
- `native-win/src/win/router.rs`、`router_input.rs`、`args.rs`、`mod.rs`：`draw_begin/check/chunk/end` 协议接入。
- `src/executor/pen-win.js`、`src/executor/native.js`、`src/platform/win32.js`：Windows 绘制适配与平台开关。
- `src/agent/tools.js`：绘制提示补充 Windows 画图说明。
- `test/draw-win.test.js`、`test/draw-win.js`：单元测试与 Windows 画图端到端测试。
- `docs/windows-executor.md`、`README.md`：更新 Windows 支持与绘制协议说明。
- `windows-shell/OpenSkydiveHud.cs`：Windows 托盘、HUD、指令栏、全局快捷键、SSE 客户端、设置与开机自启。
- 同文件新增：`VoiceDictation`（Whisper 听写 + SAPI 回退）、`FullSettingsForm`（通用/模型/代理三页）、`OnboardingForm`（权限与设备自检）、托盘“检查更新”。
- `windows-shell/build.cmd`、`windows-hud.cmd`：使用系统自带 .NET Framework `csc.exe` 构建并启动桌面壳。
- `windows-settings.cmd`：直接唤起设置窗口。
- `windows-shell/voice_transcribe.py`：默认麦克风录音、静音检测、`faster-whisper` 中文转写；支持 `--wav-file` / `--input-device`。
- `README.md`：Windows 优先开源说明；`README-macOS.md`：保留上游 macOS 说明；`VERSION`：`0.2.0`。
- `.github/workflows/windows-release.yml`、`scripts/package-windows-release.ps1`：标签 `v*` 自动测试、构建并发布 Windows Release ZIP。
- 新增 `windows-start.cmd`、`windows-stop.cmd`、`windows-agent.cmd` 及 `scripts/` 下对应脚本。

以上改动尚未提交到 Git，可用 `git diff` 查看。

## 八、本机工具链位置

- Rustup / Cargo：`D:\Apps\Rust`
- MinGW binutils：`D:\Apps\MinGW-binutils`
- `dlltool.exe` 兼容包装器：`D:\Codex\tmp\mingw-dlltool`
- 构建缓存：`D:\Codex\tmp\openskydive-target2`
- 最终 helper：`E:\AI常规任务\OpenSkydive\native-win\target\release\openskydive-native.exe`
- Whisper 模型：`D:\Apps\whisper-models\faster-whisper-small`
- Python 语音依赖：`sounddevice`、`numpy`、`faster-whisper`（当前 Python 3.13 环境）

项目路径含中文时，建议继续把 `CARGO_TARGET_DIR` 设为纯英文目录后构建，再把 release helper 复制回 `native-win\target\release\`。

## 九、开源发布与更新

- 当前版本：`0.2.0`。Windows 优先说明见根目录 `README.md`，macOS 原说明保留在 `README-macOS.md`。
- GitHub Actions：推送 `v*` 标签（例如 `git tag v0.2.1 && git push origin main --tags`）会运行 Node/Rust 测试、构建 helper 和 HUD，并发布 `OpenSkydive-Windows-<version>.zip`。
- 托盘“检查更新...”读取 `shell.json` 中的 `UpdateRepo`（设置 → 通用里的 `owner/repo`），发现新版本后先弹窗确认，再下载 Release ZIP 到 `%LOCALAPPDATA%\OpenSkydive\updates`，不会静默替换。
- 源码更新步骤：`git pull` → `npm ci` → 重新编译 helper 和 HUD → 重启服务与 HUD。
- 发布到 GitHub 需要账号认证；本机当前未保存可直接推送的 GitHub 凭据，配置凭据或 token 后再执行 `git push`。
