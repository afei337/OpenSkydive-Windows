<p align="center"><img src="design/icon/OpenSkydive-1024.png" width="128" height="128" alt="OpenSkydive 图标"></p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.zh-TW.md">繁體中文</a></p>

<p align="center"><b>macOS</b>（已发布）· <b>Windows 11</b>（预览版）· 面向任何 AI agent 的 MCP 电脑操作</p>

<p align="center"><img src="docs/images/demo-jianying-five-cursors.gif" width="720" alt="五个带名字的指针把素材放上剪映时间线，特写里五个指针同时拖动片段"><br><sub>对命令栏说：“请你用五个鼠标，帮我把昨天的视频在剪映里重新剪辑一次”。五个指针同时处理一条时间线，特写为原速。真实录屏，取自两次运行，前半段已加速。</sub></p>

<p align="center"><img src="docs/images/demo-excel-five-cursors.gif" width="720" alt="五个指针同时在一张 Excel 表里填入产品、数据、亮点和图标，最后出现图表"><br><sub>五个指针同时填一张 Excel 表，每个 MCP 客户端管一个指针。真实录屏，2.2 倍速。</sub></p>

<p align="center"><img src="docs/images/demo-notes-pelican.gif" width="720" alt="在命令栏输入“打开备忘录，画一只骑自行车的鹈鹕”，OpenSkydive 新建一条备忘录并一笔一笔画出图案"><br><sub>在命令栏输入 “Open Notes and draw a pelican riding a bicycle”（打开备忘录，画一只骑自行车的鹈鹕）。真实录屏，已加速。</sub></p>

<p align="center"><b>复现这些演示：</b><a href="docs/reproduce-demos.md">分步指南</a>（安装、原样指令、五鼠标 Excel 脚本，英文）</p>

# OpenSkydive

**平台：** macOS（已发布）和 Windows 11（预览版）；Linux 在计划中。详见[支持的平台](#支持的平台)。

**让任何 AI agent 都能快速操作电脑。** agent 每个意图只需一次 MCP 调用，等待在本机完成，所有操作都在后台进行。
视觉模型由你选择：本地模型、开放权重模型或流式模型都可以。

多数 computer-use agent 每个动作都要花一轮模型调用：截图、思考、点击，再截图。OpenSkydive 把这个循环留在你的电脑上。
agent 一次发出完整计划，例如“点这三个按钮，然后等显示屏出现 56”。OpenSkydive 在本地执行计划并逐步检查：
读取辅助功能（Accessibility）文本、比较画面哈希，或询问一个本地小视觉模型。最后只返回一次结果，附带耗时和最终状态。

> OpenSkydive 是独立的开源项目，与 OpenAI 没有任何隶属、背书或关联关系。详见 [NOTICE.md](NOTICE.md)。

## 产品功能

- **一个意图一次调用。** 只有 `observe` 和 `act` 两个 MCP 工具。一次 `act` 调用就能带上完整计划：
  点击、按键、输入、滚动、拖拽、绘图和等待。
- **本地等待。** 每一步都在你的电脑上检查：读取辅助功能文本、比较画面哈希，或询问本地小视觉模型，不必每次点击都往返一次模型。
- **视觉模型自由选择。** 任何支持图像输入的 OpenAI 兼容接口均可：本地 Qwen4、Ollama、LM Studio、vLLM、llama.cpp
  或云端网关。开启流式输出后，坐标一出来就立即点击。
- **自带 macOS 执行器。** 只需要“辅助功能”和“屏幕录制”两项权限，不需要 ChatGPT 或 Codex 应用、账号或登录。
- **macOS 应用（预览版）。** 菜单栏与 Dock、权限引导、设置和命令栏（默认 Ctrl+Space 打开和收起）。可以用中文或英文输入或说出指令：
  在任何地方轻按左 Ctrl 开始说话，或按住左 Ctrl 说完松开；Ctrl+Option+Esc 随时停止。三个快捷键都可以在设置里修改。
- **内置 agent。** 命令栏在本地或开放模型上运行自己的规划器，实时流式显示进度；发一条新消息即可改变方向，也可随时停止。
- **默认安全。** 服务只监听 `127.0.0.1`，agent 接口拒绝来自浏览器的请求。浏览器、密码管理器和终端永远不会被授权控制。
  设置 `OPENSKYDIVE_TOKEN` 可要求 Bearer 令牌。

## 功能特色

### 后台模式（默认）

agent 在你窗口后面的应用里工作，你继续在自己的窗口里打字。OpenSkydive 只截取一个应用窗口，而不是整个屏幕；
它通过辅助功能树点击和输入，并只向该应用发送指针事件，所以你的鼠标指针和前台应用都不会动。
每一次 MCP 调用（`observe`、`act`）和每一次内置 agent 运行都从后台模式开始。

### 主动模式（前台，按需开启）

只要你用文字要求把某个应用切到前台（“把计算器切到前台”、“bring Calculator to the front”），
agent 就会把它带到前面（必要时先启动），让你看清每一步。agent 从不自行切换：未经要求的切换会被拒绝，工作留在后台。
发一条新消息即可重新规划，按停止键即可结束。两种模式下都有一个光标伴侣带着说明滑到每一步的目标位置，你真正的鼠标指针始终不动。

### 多 agent 接入

任何 MCP 客户端都可以通过 HTTP（`http://127.0.0.1:18790/mcp`）或 stdio（`openskydive mcp`）接入。
已有 9 个客户端完成端到端验证，见[支持的平台](#支持的平台)。多个 agent 可以同时工作：

- 所有 agent 的请求进同一个队列，每个应用一条道。不同应用的请求同时执行。同一应用上，纯指针计划共享
  这条道；打字、按键或按元素编号点击的计划独占该应用。
- 前台操作（用真实鼠标 `draw`、把应用或设置窗口调到前台）在整台机器上一次只执行一个。执行期间后台任务
  等待，结束后在各自的道里继续。
- 计划按元素编号点击时，如果这些编号已被其他 agent 的读取改过，计划在执行前被拒绝，并提示重新 observe。
- 服务运行时，`openskydive mcp` 把每次调用转给服务，stdio agent 也走同一个队列。`openskydive queue`
  显示谁在执行、谁在等待。
- 每个 agent 在屏幕上都有自己的光标，并标注名字。
- “设置 → Connected agents”列出每个客户端的调用次数、失败次数和最近一次调用。
- 命令栏可以把决策交给已接入的 agent，例如一个 Claude Code 会话（[说明](docs/clients/claude-code-channel.md)）；
  没有接入 agent 时由内置规划器兜底。

## 与传统 computer use 的速度对比

传统 computer use 每个动作都要花一轮模型调用：截图、思考、点击，再截图。OpenSkydive 一次调用接收整个意图，
每一步在本机检查。同一个任务，Claude 用的轮次和费用都不到原来的一半：

<p align="center"><img src="docs/charts/agent-loop.zh-CN.svg" width="900" alt="模型轮次 3 vs 7，任务耗时 19.6 秒 vs 22.9 秒，费用 0.17 vs 0.43 美元"></p>

### 与其他 computer use 工具对比

每一步本身也更快。同一批 7 个后台任务在同一时段交给三种工具，各跑 5 次，每个结果都用独立读取核对
（[测试代码](bench/compare/)、[原始结果](bench/compare/results/tools/)、[测试方法与复现步骤](docs/benchmarks.md)：`npm run bench`）：

- **OpenSkydive**，使用自研内核。
- **ChatGPT 桌面应用内置的 computer-use 运行时**，LCU 和 cc-computer 技能底层用的也是它。
- **[agent-desktop](https://github.com/vercel-labs/agent-desktop)**（GitHub 2 万+ 星），GitHub 上星标最多的独立开源 computer use 命令行工具，使用无界面模式。

<p align="center"><img src="docs/charts/tools-speed.zh-CN.svg" width="900" alt="OpenSkydive、ChatGPT 应用运行时和 agent-desktop 各任务耗时"></p>

| | OpenSkydive | ChatGPT 应用运行时 | agent-desktop（2 万+ 星） |
|---|---|---|---|
| 通过次数 | 35/35 | 34/35 | 33/35 |
| 三者中最快的任务数（共 7 个） | 6 | 0 | 1（访达滚动） |
| 移动鼠标指针或切换前台应用 | 从不 | 从不 | 从不 |
| 工作时额外增加的系统事件监听 | 0 到 1 | 0 到 3 | 0 |
| 按像素坐标点击 | 后台完成 | 后台完成 | 支持无界面的窗口内坐标点击；拖拽、悬停和滚轮需要 `--headed`，会移动鼠标指针 |
| 按文字描述找目标 | 内置（`locate_click`，任意视觉模型） | 不支持，由 agent 自己的模型看截图 | 不支持，由 agent 自己读界面树 |
| 依赖 | 自带辅助应用 | ChatGPT 桌面应用 | 命令行工具 |

加入模型之后差距依然存在。4 个模型（Claude Opus 5.5、Claude Sonnet 5.5、GPT-6.3 Astra、Gemini 4 Neon）分别通过 OpenSkydive
和另外两个可被 agent 通过 MCP 驱动、星标最多的开源桌面 computer use 工具：[agent-desktop](https://github.com/vercel-labs/agent-desktop)（GitHub 2 万+ 星）和 [Cua Driver](https://github.com/trycua/cua)（3 万+ 星），把三个日常任务各做 3 次。
108 次运行全部通过独立核对。每个任务的中位数：OpenSkydive 12.2 秒、21,857 token；agent-desktop 18.9 秒、73,378 token；
Cua Driver 38.8 秒、228,887 token。搭配 Gemini 4 Neon 时 agent-desktop 更快。每一行结果见[基准测试页](https://openskydive.bot/zh-CN/benchmarks.html#agents)。

## 自研内核：真正的后台控制

OpenSkydive 不借用其他产品的运行时，macOS 内核在本仓库中自主开发（`native/`，Swift）。它以一个小型辅助应用
`OpenSkydiveNative.app` 运行，拥有自己的“辅助功能”和“屏幕录制”权限，通过本地 socket 与服务通信。

- **只看一个窗口。** 读取目标应用的辅助功能树，用 ScreenCaptureKit 只截取这一个窗口；截完不留任何录屏流，
  窗口被其他窗口挡住也能截。
- **点击不动鼠标。** 通过辅助功能动作直接按下界面元素；需要按像素点击时，把鼠标事件直接投递给目标应用的进程，
  并带上窗口编号和窗口内坐标。被遮挡的窗口、其他桌面空间（Space）里的窗口都能收到，你的鼠标指针不会移动。
- **输入只进目标应用。** 按键和 Unicode 文本直接发给目标进程，中文和表情完整送达，你在别处照常打字。
- **不留痕迹。** 每个操作都必须让前台应用、焦点窗口和鼠标指针保持原样；需要抢焦点的操作宁可失败也不抢。
  对比测试中，自研内核执行任务期间系统事件监听（event tap）数量保持不变（有 1 次运行多出 1 个，重跑 5 次未能复现；该计数统计的是整个系统），ChatGPT 运行时工作时最多会多出 6 个。

[native-executor.md](docs/native-executor.md) 记录了两个例外：未激活的 Electron 代码编辑器会短暂获取焦点（不到 1 秒）后归还；
在画布上绘图只在你要求画图时才使用真实鼠标。

## 产品界面

后台模式。在命令栏（Ctrl+Space）输入 “Use Calculator to work out 12 × 34 + 5, then 365 × 24”（用计算器算
12 × 34 + 5，再算 365 × 24）。OpenSkydive 在文本编辑窗口后面操作计算器，前台的文本编辑一直在正常输入。
真实录屏，开始执行前的部分已加速。

<p align="center">
  <img src="docs/images/demo-background-calculator.gif" width="880" alt="计算器依次算完两道题，停在 8,760，前台文本编辑窗口里的文字持续输入">
</p>

顶部动图里画画过程的特写：鹈鹕的每一笔，2.5 倍速。

<p align="center">
  <img src="docs/images/demo-pointer-closeup.gif" width="480" alt="指针一笔一笔画出车轮、车架和鹈鹕">
</p>

设置界面：快捷键、模型提供方，以及已接入服务的 agent。

<p align="center">
  <img src="docs/images/settings-general.png" width="32%" alt="设置：通用">
  <img src="docs/images/settings-model.png" width="32%" alt="设置：模型">
  <img src="docs/images/settings-agents.png" width="32%" alt="设置：Agents">
</p>

## 支持的平台

| 操作系统 | 状态 |
|---|---|
| macOS | 已可用：服务、MCP 接口、原生执行器；菜单栏应用和命令栏为预览版 |
| Windows 11 | 预览版：服务、MCP 接口和原生执行器（`native-win/`，[契约](docs/windows-executor.md)）；经典 Win32、资源管理器和 XAML 应用可在后台操作；Chromium 和 Electron 应用返回 `needs-focus`；暂无桌面应用 |
| Linux | 计划中，使用同一套执行器接口（`src/executor/`） |

| Agent | 类型 | 状态 |
|---|---|---|
| Claude Code | 终端 agent | 已验证 2026-12-15，含基准测试 |
| DeepSeek Harness（`dsh`） | 终端 agent | 已验证 2026-12-15 |
| WorkBuddy | 桌面应用 | 已验证 2026-12-15 |
| 豆包工作 / Doubao | 桌面应用 | 已验证 2026-12-15 |
| Grok Bot | 桌面应用（云端 agent） | 已验证 2026-12-15 |
| OpenCode | 开源终端 agent | 已验证 2026-12-16 |
| Oh My Pi（`omp`） | 开源终端 agent | 已验证 2026-12-16 |
| OpenClaw | 开源 agent | 已验证 2026-12-16 |
| Hermes Agent | 开源 agent | 已验证 2026-12-16 |
| Cindy | 开源桌面应用 | 已验证 2026-12-16 |
| Codex CLI、Grok CLI、Antigravity | 终端 agent、agent IDE | 标准 MCP 配置 |
| 其他任何 MCP 客户端 | HTTP 或 stdio | 开放协议 |

各客户端的配置方法见[接入 agent](#接入-agent)。

## 实测数据（macOS，M5 Ultra，2026-12-15）

| 项目 | 结果 |
|---|---|
| 无界面 Claude，同一个纯像素任务（各 4 次） | 与逐步 computer use 相比，中位数 3 轮 vs 7 轮，$0.17 vs $0.43，19.6 s vs 22.9 s |
| 本地定位（oMLX 上的 Qwen4-35B-A3B，20 个按钮） | 20/20 命中；流式中位数 557 ms，非流式 692 ms |
| 经应用服务执行的 AX 计划（按键 + 输入 + 等待） | 约 1 s |
| 内置 agent 通过 `POST /agent` 操作计算器（各 10 次，显示结果独立核对） | 本地 Qwen4 9/10，中位数 5.0 s，4 轮；Google 网关上的 Gemma 4 26B 10/10，中位数 19.9 s；Gemini Live（实时，可选）10/10，中位数 2.9 s，2 轮；三者的改向和停止全部通过 |
| 多目标定位，同一画面 6 个按钮 | 单次调用 1143 ms，并行 1302 ms，串行 2103 ms；30/30 一致 |

## 快速开始

在 Mac 上（macOS 14 或更高版本），[下载 OpenSkydive.dmg](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/latest/download/OpenSkydive.dmg)（最新发布版本，已签名并通过公证；
openskydive.bot 会给 Mac 访客直接提供下载），把 OpenSkydive 拖进“应用程序”后打开：应用会在
`http://127.0.0.1:18790/mcp` 启动服务，并请求辅助功能和屏幕录制权限。从源码运行：

```sh
git clone <本仓库> && cd OpenSkydive && npm install
npm link                                # 把 `openskydive` 命令加入 PATH
node bin/openskydive.js doctor          # 检查执行器和视觉模型是否可用
node bin/openskydive.js serve           # 启动应用服务 http://127.0.0.1:18790/mcp
node test/e2e-http.js                   # 在计算器上做端到端检查（macOS）
```

在 Windows 11 上，先构建一次 helper，然后在桌面会话里以普通权限运行同样的命令（不要通过 SSH：非交互会话看不到任何窗口）。配置文件在 `%APPDATA%\OpenSkydive\config.json`，日志和状态在 `%LOCALAPPDATA%\OpenSkydive`。

```powershell
cd native-win; cargo build --release; cd ..   # 生成 native-win\target\release\openskydive-native.exe
node bin/openskydive.js doctor                # 检查 helper、桌面会话、权限级别、UIA 和截图
node test/e2e-win.js                          # 在计算器上做端到端检查（Windows）
```

## 接入 agent

| Agent | 注册方式 |
|---|---|
| Claude Code | `claude mcp add --transport http openskydive http://127.0.0.1:18790/mcp` |
| Codex CLI | `~/.codex/config.toml`：`[mcp_servers.openskydive]`，`url = "http://127.0.0.1:18790/mcp"` |
| Grok CLI | `~/.grok/config.toml`：`[mcp_servers.openskydive]`，`url = "http://127.0.0.1:18790/mcp"` |
| Antigravity | `~/.gemini/config/mcp_config.json`：`"openskydive": {"url": "http://127.0.0.1:18790/mcp"}` |
| DeepSeek Harness（`dsh`） | `~/.dsh/cordis.patch.yml`：添加 `@deepseek-ai/dsh-mcp-client` 条目，`transport: streamable-http`，`url: http://127.0.0.1:18790/mcp`（[说明](docs/clients/deepseek-harness.md)） |
| OpenCode | `~/.config/opencode/opencode.json`：`mcp.servers.openskydive`，`"type": "remote"`，`"url": "http://127.0.0.1:18790/mcp"`（[说明](docs/clients/opencode.md)） |
| Orca | 从社区插件目录安装插件 [mars-crm-agent.openskydive](https://github.com/Mars-CRM-Agent/openskydive-orca)，Orca 启动的每个智能体都会获得 `openskydive`（[说明](docs/clients/orca.md)） |
| Oh My Pi（`omp`） | `~/.omp/agent/mcp.json`：`"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}`（[说明](docs/clients/oh-my-pi.md)） |
| OpenClaw | `openclaw mcp add openskydive --url http://127.0.0.1:18790/mcp --transport streamable-http`（[说明](docs/clients/openclaw.md)） |
| Hermes Agent | `~/.hermes/config.yaml`：`mcp_servers.openskydive`，`url: "http://127.0.0.1:18790/mcp"`，请求头 `X-OpenSkydive-Client: hermes-agent`（[说明](docs/clients/hermes-agent.md)） |
| Cindy（桌面） | Settings → Tools → External tools → Add MCP server：HTTP，`http://127.0.0.1:18790/mcp`（也可以让 Cindy 在对话里打开这个表单）（[说明](docs/clients/cindy.md)） |
| WorkBuddy（桌面） | `~/.workbuddy-ai/mcp.json`：`"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}`，然后在 Custom connectors 中选择 Trust（[说明](docs/clients/workbuddy.md)） |
| 豆包工作 / Doubao（桌面） | 插件 · 技能 → 添加 → 新建自定义连接器：HTTP，`http://127.0.0.1:18790/mcp`（[说明](docs/clients/doubao.md)） |
| Grok Bot（桌面） | 没有本地连接器（它的连接器运行在 Grok 的服务器上）；通过“Execution on this computer”用 curl 调用接口（[说明](docs/clients/grok-bot.md)） |
| 仅支持 stdio 的客户端 | 命令 `node /path/to/OpenSkydive/bin/openskydive.js mcp` |

设置 `OPENSKYDIVE_TOKEN` 后，HTTP 接口要求 `Authorization: Bearer <token>`。

## 账户与套餐（可选）

OpenSkydive 不需要账户。登录后（设置 > 账户 >“前往官网登录”）可以使用：托管模型（按月套餐，智能体在我们的托管视觉模型上运行，不需要 API key，也不需要本地模型）、日志上传（先列出全部文件再发给客服，密钥和令牌会被删除，从不发送截图）、长期记忆（默认关闭，打开后你的要求和完成的任务保存在账户里，在你登录的每台 Mac 上提供给智能体），以及在应用内联系客服。

你在浏览器里用 MarsDataAI 账户登录，应用只保存一个设备令牌，退出登录时吊销。套餐按月：Starter ¥12.9（US$1.9）、Pro ¥179（US$26.9）、Max ¥669（US$100）。所有套餐功能一致，只有用量不同：每月赠送的托管模型积分分别是 190、2,690 和 10,000，云端存储（长期记忆、技能和客服日志）分别是 1 GB、20 GB 和 100 GB，见 <https://openskydive.bot/pricing.html>。用 agent 通过 MCP 接入在所有套餐里都免费，不消耗积分。登录流程和服务端接口见 [docs/account.md](docs/account.md)。

## 更多文档

模型配置见 [docs/models.md](docs/models.md)，工具参数见英文版 [README.md](README.md#tools)；内置 agent 的 HTTP API、事件、agent 设置和多目标定位见
[docs/built-in-agent.md](docs/built-in-agent.md)。

## 参与贡献

欢迎外部贡献，提交前请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。

## 许可证

MIT，见 [LICENSE](LICENSE)。
