# OpenSkydive Windows

### Windows 桌面 AI 助手：托盘、HUD、全局快捷键、语音听写、后台控制与真实鼠标画图

[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue)]()
[![Version](https://img.shields.io/badge/version-0.2.0-green)]()
[![License](https://img.shields.io/badge/license-MIT-purple)]()

OpenSkydive Windows 是基于 [OpenSkydive](https://github.com/Mars-CRM-Agent/OpenSkydive) 的 Windows 优先版本，把 AI Agent 接到真实桌面上：后台观察和操作应用、用真实鼠标在画图里绘图，并通过托盘、HUD、全局快捷键和本地语音听写完成任务。

原 macOS 说明保留在 [README-macOS.md](README-macOS.md)，Windows 安装与排障细节见 [WINDOWS-INSTALL.md](WINDOWS-INSTALL.md)。

## Windows 版功能

| 功能 | 说明 |
|---|---|
| 托盘桌面壳 | 常驻系统托盘，提供打开指令栏、显示/隐藏 HUD、停止任务、语音听写、设置、引导和更新检查 |
| HUD 实时面板 | 通过 SSE 显示规划状态、工具调用、执行步骤、流式文本和最终结果，完成后自动隐藏 |
| 指令栏 | 全局快捷键打开，输入自然语言后回车发送，Esc 隐藏 |
| 全局快捷键 | 默认 `Ctrl+Space` 指令栏、`Ctrl+Alt+Esc` 停止、`Ctrl+Alt+Space` 语音听写，均可在设置中修改 |
| 语音听写 | 默认麦克风录音 + 语音活动检测 + 本地 Whisper small 中文转写，识别文本自动进入指令栏 |
| 后台电脑控制 | Windows helper 使用 UI Automation、窗口捕获、后台输入控制计算器、记事本、画图等应用 |
| 真实鼠标画图 | `draw_begin/check/chunk/end` 协议，按截图像素绘制折线，校验画布、拒绝控件/文本/标题栏，恢复前台与光标 |
| 三页设置 | 通用（快捷键、HUD、仓库、自启、麦克风）、模型（provider/baseUrl/model/坐标约定/API Key）、代理（规划器、速度、decider、记忆、常驻指令） |
| 首次运行引导 | 检查服务、`doctor` 执行器、UI Automation、窗口捕获、麦克风隐私、语音模型和快捷键状态 |
| 检查更新 | 托盘读取 GitHub 最新 Release，发现新版本后弹窗确认再下载更新包，不静默替换 |

## 实测结果

- Rust helper 单元测试：**26 项通过**
- Node 测试：**208 项通过、0 失败、3 项 macOS 专属跳过**
- 计算器端到端验收：**7 项通过、0 失败**（`test/e2e-win.js`）
- Windows 绘制端到端验收：**7 项通过、0 失败**（`test/draw-win.js`）
- 语音听写实测：中文语音被 Whisper 识别为“在画图里画一个太阳。”，进入指令栏并发送后，Agent 在画图中画出圆形和 16 条光芒
- 视觉验证截图：[docs/paint-sun-voice-test.png](docs/paint-sun-voice-test.png)

## 快速开始（Windows）

### 1. 环境要求

- Windows 10 或 Windows 11
- Node.js 20 或更高版本
- Rust 稳定版工具链与 MSVC 或 MinGW 链接器（编译 `native-win` helper 需要）
- Python 3.10 或更高版本（语音听写需要；安装 `sounddevice`、`numpy`、`faster-whisper`）
- .NET Framework 4.8（Windows 10/11 自带，用于编译托盘 HUD）

### 2. 安装依赖

```powershell
git clone https://github.com/afei337/OpenSkydive-Windows.git OpenSkydive
cd OpenSkydive
npm ci

# 编译 Windows 原生 helper
cd native-win
cargo build --release
cd ..

# 编译托盘、HUD、语音与设置桌面壳
cmd /c windows-shell\build.cmd

# 可选：注册 openskydive.cmd 命令
npm link
```

如果使用 GitHub Releases 中的 Windows 更新包，解压后确保 `native-win\target\release\openskydive-native.exe` 和 `windows-shell\bin\OpenSkydiveHud.exe` 存在即可。

### 3. 配置模型

配置文件位于 `%APPDATA%\OpenSkydive\config.json`。最小示例：

```json
{
  "provider": "agent2api-gpt",
  "providers": [{
    "name": "agent2api-gpt",
    "baseUrl": "http://127.0.0.1:3071/v1",
    "model": "gpt-6.2-sol",
    "apiKeyEnv": "AGENT2API_KEY",
    "convention": "pixels",
    "stream": true,
    "canDraw": true
  }],
  "agent": { "provider": "agent2api-gpt", "speed": "balanced" },
  "executor": { "backend": "native" }
}
```

任何支持图像输入和工具调用的 OpenAI 兼容 Chat Completions 服务都可以接入；不要把密钥直接写入仓库。

### 4. 启动

```powershell
.\windows-start.cmd       # 后台启动 OpenSkydive 服务
.\windows-hud.cmd         # 启动托盘、HUD、快捷键和语音听写
.\windows-settings.cmd    # 直接打开设置窗口
openskydive.cmd doctor    # 检查执行器、窗口捕获和视觉模型
```

默认快捷键：`Ctrl+Space` 指令栏、`Ctrl+Alt+Esc` 停止、`Ctrl+Alt+Space` 语音听写。

## 使用示例

```powershell
# 命令行发送自然语言指令
.\windows-agent.cmd "打开计算器，清零后计算 17+25，并确认显示 42"

# 让 Agent 在画图中绘制
.\windows-agent.cmd "打开画图，用画笔在画布上画一个简单的笑脸，不要保存。"
```

也可以在托盘点击“打开指令栏”或按 `Ctrl+Space`，输入或通过语音听写填入指令后按 Enter。

### 语音听写模型

语音脚本位于 `windows-shell/voice_transcribe.py`，默认读取 `D:\Apps\whisper-models\faster-whisper-small`。模型文件包括 `config.json`、`model.bin`、`tokenizer.json`、`vocabulary.txt`。可通过环境变量覆盖：

- `OPENSKYDIVE_VOICE_INPUT`：指定 sounddevice 输入设备索引
- `OPENSKYDIVE_VOICE_WAV`：指定 WAV 文件做自动化测试（正常使用不要设置）

## 设置与引导

托盘“设置...”包含三页：

- **通用**：三个全局快捷键、GitHub 仓库（`owner/repo`，用于检查更新）、HUD 自动隐藏秒数、开机自动启动、语音/麦克风设置、重启服务
- **模型**：模型服务、Base URL、模型名称、坐标约定、API Key 环境变量、流式返回、允许绘制
- **代理**：规划器模型、速度、任务决策器、记忆模型、最大轮数、实时语音开关、常驻指令、清空 Agent 记忆

Windows 没有 macOS 的屏幕录制、辅助功能和输入监控授权。首次运行会打开“权限与设备引导”，检查 OpenSkydive 服务、`doctor` 执行器、麦克风隐私、语音模型和快捷键状态。

## 更新方式

GitHub 不会把新版本自动推送到已经下载或部署的副本，需要用户主动更新：

### 方式 A：Git 源码更新

```powershell
git pull
npm ci
cd native-win
cargo build --release
cd ..
cmd /c windows-shell\build.cmd
.\windows-stop.cmd
.\windows-start.cmd
.\windows-hud.cmd
```

### 方式 B：托盘检查更新

在“设置 → 通用”填写 GitHub 仓库 `owner/repo`，例如 `yourname/OpenSkydive-Windows`。点击托盘“检查更新...”会读取 GitHub 最新 Release：

1. 当前已是最新版时提示无需更新；
2. 发现新版本时显示版本号和 Release Notes；
3. 只有用户点击确认后才下载 Release 中的 Windows ZIP 更新包；
4. 下载后打开所在文件夹，由用户解压覆盖或按说明更新，不会静默替换正在运行的程序。

仓库使用 `v*` 标签和 GitHub Actions 自动构建 Windows Release。发布新版本示例：

```powershell
# 修改 VERSION、package.json、Cargo.toml 和 HUD AppVersion 后提交、打标签
git tag v0.2.1
git push origin main --tags
```

## 目录结构

```text
bin/                         Node 服务入口
src/                         服务、Agent、执行器与 MCP 接口
native-win/                  Windows Rust 原生 helper（UIA、截图、输入、draw）
windows-shell/               Windows 托盘、HUD、指令栏、语音听写与三页设置
scripts/                     Windows 启停与打包脚本
test/                        单元测试与 Windows 端到端测试
.github/workflows/           Windows Release 自动构建
WINDOWS-INSTALL.md           安装、配置、限制与实测说明
README-macOS.md              上游 macOS 说明
```

## 与上游的关系

本项目基于 MIT 许可的 [Mars-CRM-Agent/OpenSkydive](https://github.com/Mars-CRM-Agent/OpenSkydive)，保留上游 `LICENSE` 和 `NOTICE.md`，并新增 Windows 后台执行器、真实鼠标绘制、托盘/HUD、全局快捷键、语音听写、三页设置和更新检查。上游贡献者和版权信息归原项目所有。
