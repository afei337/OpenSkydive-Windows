<p align="center"><img src="design/icon/OpenSkydive-1024.png" width="128" height="128" alt="OpenSkydive 圖示"></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>繁體中文</b></p>

<p align="center"><b>macOS</b>（已推出）· <b>Windows 11</b>（預覽版）· 適用任何 AI agent 的 MCP 電腦操作</p>

<p align="center"><img src="docs/images/demo-jianying-five-cursors-zh-tw.gif" width="720" alt="五個帶名字的指標把素材放上剪映時間軸，鏡頭拉近到五個指標同時拖動片段，再拉回全景"><br><sub>在指令列輸入：「請用五個滑鼠，幫我把昨天剪的片子在剪映裡重新剪一遍」。五個指標（人聲、音樂、音效、轉場音、點綴音）把素材放上同一條時間軸；拉近的特寫是五個指標同時拖動片段，原速播放。真實 Retina 2× 錄影，前半段已加速。</sub></p>

<p align="center"><img src="docs/images/demo-excel-five-cursors-zh-tw.gif" width="720" alt="五個指標同時在一張 Excel 表裡填入產品、數據、亮點和圖示，最後出現圖表"><br><sub>五個指標同時填一張 Excel 表：產品、數據、亮點、圖示和彙總，最後產生圖表。五個 MCP 用戶端，各管一個指標。真實 Retina 2× 錄影，已加速。</sub></p>

<p align="center"><img src="docs/images/demo-notes-pelican.gif" width="720" alt="在指令列輸入「打開備忘錄，畫一隻騎腳踏車的鵜鶘」，OpenSkydive 新增一則備忘錄並一筆一筆畫出圖案"><br><sub>在指令列輸入 “Open Notes and draw a pelican riding a bicycle”（打開備忘錄，畫一隻騎腳踏車的鵜鶘）。真實錄影，已加速。</sub></p>

<p align="center"><b>重現這些示範：</b><a href="docs/reproduce-demos.md">逐步指南</a>（安裝、原樣指令、五指標 Excel 腳本，英文）</p>

# OpenSkydive

**平台：** macOS（已推出）和 Windows 11（預覽版）；Linux 規劃中。詳見[支援的平台](#支援的平台)。

**讓任何 AI agent 都能快速操作電腦。** agent 每個意圖只需一次 MCP 呼叫，等待在本機完成，所有操作都在背景進行。
視覺模型由你選擇：本機模型、開放權重模型或串流模型都可以。

多數 computer-use agent 每個動作都要花一輪模型呼叫：截圖、思考、點擊，再截圖。OpenSkydive 把這個迴圈留在你的電腦上。
agent 一次送出完整計畫，例如「點這三個按鈕，然後等顯示器出現 56」。OpenSkydive 在本機執行計畫並逐步檢查：
讀取輔助使用（Accessibility）文字、比對畫面雜湊，或詢問一個本機小型視覺模型。最後只回傳一次結果，附上耗時和最終狀態。

> OpenSkydive 是獨立的開源專案，與 OpenAI 沒有任何隸屬、背書或關聯關係。詳見 [NOTICE.md](NOTICE.md)。

## 產品功能

- **一個意圖一次呼叫。** 只有 `observe` 和 `act` 兩個 MCP 工具。一次 `act` 呼叫就能帶上完整計畫：
  點擊、按鍵、輸入、捲動、拖曳、繪圖和等待。
- **本機等待。** 每一步都在你的電腦上檢查：讀取輔助使用文字、比對畫面雜湊，或詢問本機小型視覺模型，不必每次點擊都往返一次模型。
- **視覺模型自由選擇。** 任何支援影像輸入的 OpenAI 相容端點皆可：本機 Qwen4、Ollama、LM Studio、vLLM、llama.cpp
  或雲端閘道。開啟串流輸出後，座標一出來就立即點擊。
- **內建 macOS 執行器。** 只需要「輔助使用」和「螢幕錄製」兩項權限，不需要 ChatGPT 或 Codex 應用程式、帳號或登入。
- **macOS 應用程式（預覽版）。** 選單列與 Dock、權限引導、設定和指令列（預設 Ctrl+Space 開啟和收起）。可以用中文或英文輸入或說出指令：
  在任何地方輕按左 Ctrl 開始說話，或按住左 Ctrl 說完放開；Ctrl+Option+Esc 隨時停止。三個快速鍵都可以在設定裡修改。
- **內建 agent。** 指令列在本機或開放模型上執行自己的規劃器，即時串流顯示進度；送一則新訊息即可改變方向，也可隨時停止。
- **預設安全。** 服務只監聽 `127.0.0.1`，agent 端點拒絕來自瀏覽器的請求。瀏覽器、密碼管理器和終端機永遠不會被授權控制。
  設定 `OPENSKYDIVE_TOKEN` 可要求 Bearer 權杖。

## 功能特色

### 背景模式（預設）

agent 在你視窗後方的應用程式裡工作，你繼續在自己的視窗裡打字。OpenSkydive 只擷取一個應用程式視窗，而不是整個螢幕；
它透過輔助使用樹點擊和輸入，並只向該應用程式傳送指標事件，所以你的滑鼠游標和前景應用程式都不會動。
每一次 MCP 呼叫（`observe`、`act`）和每一次內建 agent 執行都從背景模式開始。

### 主動模式（前景，按需開啟）

只要你用文字要求把某個應用程式切到前景（「把計算機切到前景」、“bring Calculator to the front”），
agent 就會把它帶到前面（必要時先啟動），讓你看清每一步。agent 從不自行切換：未經要求的切換會被拒絕，工作留在背景。
送一則新訊息即可重新規劃，按停止鍵即可結束。兩種模式下都有一個游標夥伴帶著說明滑到每一步的目標位置，你真正的滑鼠游標始終不動。

### 多 agent 接入

任何 MCP 用戶端都可以透過 HTTP（`http://127.0.0.1:18790/mcp`）或 stdio（`openskydive mcp`）接入。
已有 9 個用戶端完成端對端驗證，見[支援的平台](#支援的平台)。多個 agent 可以同時工作：

- 所有 agent 的請求進同一個佇列，每個應用程式一條道。不同應用程式的請求同時執行。同一應用程式上，純指標
  計畫共用這條道；打字、按鍵或按元素編號點按的計畫獨占該應用程式。
- 前景操作（用實體滑鼠 `draw`、把應用程式或設定視窗帶到前景）在整台電腦上一次只執行一個。執行期間背景
  工作等待，結束後在各自的道裡繼續。
- 計畫按元素編號點按時，若這些編號已被其他 agent 的讀取改動，計畫在執行前被拒絕，並提示重新 observe。
- 服務執行時，`openskydive mcp` 把每次呼叫轉給服務，stdio agent 也走同一個佇列。`openskydive queue`
  顯示誰在執行、誰在等待。
- 每個 agent 在螢幕上都有自己的游標，並標註名稱。
- 「設定 → Connected agents」列出每個用戶端的呼叫次數、失敗次數和最近一次呼叫。
- 指令列可以把決策交給已接入的 agent，例如一個 Claude Code 工作階段（[說明](docs/clients/claude-code-channel.md)）；
  沒有接入 agent 時由內建規劃器接手。

## 與傳統 computer use 的速度比較

傳統 computer use 每個動作都要花一輪模型呼叫：截圖、思考、點擊，再截圖。OpenSkydive 一次呼叫接收整個意圖，
每一步在本機檢查。同一個任務，Claude 用的輪次和費用都不到原來的一半：

<p align="center"><img src="docs/charts/agent-loop.zh-TW.svg" width="900" alt="模型輪次 3 vs 7，任務耗時 19.6 秒 vs 22.9 秒，費用 0.17 vs 0.43 美元"></p>

### 與其他 computer use 工具比較

每一步本身也更快。同一批 7 個背景任務在同一時段交給三種工具，各跑 5 次，每個結果都用獨立讀取核對
（[測試程式](bench/compare/)、[原始結果](bench/compare/results/tools/)、[測試方法與重現步驟](docs/benchmarks.md)：`npm run bench`）：

- **OpenSkydive**，使用自研核心。
- **ChatGPT 桌面應用程式內建的 computer-use 執行環境**，LCU 和 cc-computer 技能底層用的也是它。
- **[agent-desktop](https://github.com/vercel-labs/agent-desktop)**（GitHub 2 萬+ 星），GitHub 上星號最多的獨立開源 computer use 命令列工具，使用無介面模式。

<p align="center"><img src="docs/charts/tools-speed.zh-TW.svg" width="900" alt="OpenSkydive、ChatGPT 應用程式執行環境和 agent-desktop 各任務耗時"></p>

| | OpenSkydive | ChatGPT 應用程式執行環境 | agent-desktop（2 萬+ 星） |
|---|---|---|---|
| 通過次數 | 35/35 | 34/35 | 33/35 |
| 三者中最快的任務數（共 7 個） | 6 | 0 | 1（Finder 捲動） |
| 移動滑鼠游標或切換前景應用程式 | 從不 | 從不 | 從不 |
| 工作時額外增加的系統事件監聽 | 0 到 1 | 0 到 3 | 0 |
| 按像素座標點擊 | 背景完成 | 背景完成 | 支援無介面的視窗內座標點擊；拖曳、懸停和滾輪需要 `--headed`，會移動滑鼠游標 |
| 按文字描述找目標 | 內建（`locate_click`，任意視覺模型） | 不支援，由 agent 自己的模型看截圖 | 不支援，由 agent 自己讀介面樹 |
| 依賴 | 自帶輔助應用程式 | ChatGPT 桌面應用程式 | 命令列工具 |

加入模型之後差距依然存在。4 個模型（Claude Opus 5.5、Claude Sonnet 5.5、GPT-6.3 Astra、Gemini 4 Neon）分別透過 OpenSkydive
和另外兩個可被 agent 透過 MCP 驅動、星號最多的開源桌面 computer use 工具：[agent-desktop](https://github.com/vercel-labs/agent-desktop)（GitHub 2 萬+ 星）和 [Cua Driver](https://github.com/trycua/cua)（3 萬+ 星），把三個日常任務各做 3 次。
108 次執行全部通過獨立核對。每個任務的中位數：OpenSkydive 12.2 秒、21,857 token；agent-desktop 18.9 秒、73,378 token；
Cua Driver 38.8 秒、228,887 token。搭配 Gemini 4 Neon 時 agent-desktop 較快。每一列結果見[基準測試頁](https://openskydive.bot/zh-TW/benchmarks.html#agents)。

## 自研核心：真正的背景控制

OpenSkydive 不借用其他產品的執行環境，macOS 核心在本儲存庫中自主開發（`native/`，Swift）。它以一個小型輔助應用程式
`OpenSkydiveNative.app` 執行，擁有自己的「輔助使用」和「螢幕錄製」權限，透過本機 socket 與服務通訊。

- **只看一個視窗。** 讀取目標應用程式的輔助使用樹，用 ScreenCaptureKit 只擷取這一個視窗；擷取完不留任何錄影串流，
  視窗被其他視窗擋住也能擷取。
- **點擊不動滑鼠。** 透過輔助使用動作直接按下介面元素；需要按像素點擊時，把滑鼠事件直接傳送給目標應用程式的程序，
  並帶上視窗編號和視窗內座標。被遮住的視窗、其他桌面空間（Space）裡的視窗都能收到，你的滑鼠游標不會移動。
- **輸入只進目標應用程式。** 按鍵和 Unicode 文字直接送給目標程序，中文和表情符號完整送達，你在別處照常打字。
- **不留痕跡。** 每個操作都必須讓前景應用程式、焦點視窗和滑鼠游標保持原樣；需要搶焦點的操作寧可失敗也不搶。
  比較測試中，自研核心執行任務期間系統事件監聽（event tap）數量保持不變（有 1 次執行多出 1 個，重跑 5 次未能重現；該計數統計的是整個系統），ChatGPT 執行環境工作時最多會多出 6 個。

[native-executor.md](docs/native-executor.md) 記錄了兩個例外：未啟用的 Electron 程式碼編輯器會短暫取得焦點（不到 1 秒）後歸還；
在畫布上繪圖只在你要求畫圖時才使用真實滑鼠。

## 產品介面

背景模式。在指令列（Ctrl+Space）輸入 “Use Calculator to work out 12 × 34 + 5, then 365 × 24”（用計算機算
12 × 34 + 5，再算 365 × 24）。OpenSkydive 在文字編輯視窗後面操作計算機，前景的文字編輯一直在正常輸入。
真實錄影，開始執行前的部分已加速。

<p align="center">
  <img src="docs/images/demo-background-calculator.gif" width="880" alt="計算機依次算完兩道題，停在 8,760，前景文字編輯視窗裡的文字持續輸入">
</p>

頂部動圖裡畫畫過程的特寫：鵜鶘的每一筆，2.5 倍速。

<p align="center">
  <img src="docs/images/demo-pointer-closeup.gif" width="480" alt="指標一筆一筆畫出車輪、車架和鵜鶘">
</p>

設定介面：快速鍵、模型提供者，以及已接入服務的 agent。

<p align="center">
  <img src="docs/images/settings-general.png" width="32%" alt="設定：一般">
  <img src="docs/images/settings-model.png" width="32%" alt="設定：模型">
  <img src="docs/images/settings-agents.png" width="32%" alt="設定：Agents">
</p>

## 支援的平台

| 作業系統 | 狀態 |
|---|---|
| macOS | 已可用：服務、MCP 端點、原生執行器；選單列應用程式和指令列為預覽版 |
| Windows 11 | 預覽版：服務、MCP 端點和原生執行器（`native-win/`，[契約](docs/windows-executor.md)）；傳統 Win32、檔案總管和 XAML 應用程式可在背景操作；Chromium 和 Electron 應用程式回傳 `needs-focus`；尚無桌面應用程式 |
| Linux | 規劃中，使用同一套執行器介面（`src/executor/`） |

| Agent | 類型 | 狀態 |
|---|---|---|
| Claude Code | 終端機 agent | 已驗證 2026-12-15，含基準測試 |
| DeepSeek Harness（`dsh`） | 終端機 agent | 已驗證 2026-12-15 |
| WorkBuddy | 桌面應用程式 | 已驗證 2026-12-15 |
| 豆包工作 / Doubao | 桌面應用程式 | 已驗證 2026-12-15 |
| Grok Bot | 桌面應用程式（雲端 agent） | 已驗證 2026-12-15 |
| OpenCode | 開源終端機 agent | 已驗證 2026-12-16 |
| Oh My Pi（`omp`） | 開源終端機 agent | 已驗證 2026-12-16 |
| OpenClaw | 開源 agent | 已驗證 2026-12-16 |
| Hermes Agent | 開源 agent | 已驗證 2026-12-16 |
| Cindy | 開源桌面應用程式 | 已驗證 2026-12-16 |
| Codex CLI、Grok CLI、Antigravity | 終端機 agent、agent IDE | 標準 MCP 設定 |
| 其他任何 MCP 用戶端 | HTTP 或 stdio | 開放協定 |

各用戶端的設定方法見[接入 agent](#接入-agent)。

## 實測數據（macOS，M5 Ultra，2026-12-15）

| 項目 | 結果 |
|---|---|
| 無介面 Claude，同一個純像素任務（各 4 次） | 與逐步 computer use 相比，中位數 3 輪 vs 7 輪，$0.17 vs $0.43，19.6 s vs 22.9 s |
| 本機定位（oMLX 上的 Qwen4-35B-A3B，20 個按鈕） | 20/20 命中；串流中位數 557 ms，非串流 692 ms |
| 經應用程式服務執行的 AX 計畫（按鍵 + 輸入 + 等待） | 約 1 s |
| 內建 agent 透過 `POST /agent` 操作計算機（各 10 次，顯示結果獨立核對） | 本機 Qwen4 9/10，中位數 5.0 s，4 輪；Google 閘道上的 Gemma 4 26B 10/10，中位數 19.9 s；Gemini Live（即時，選用）10/10，中位數 2.9 s，2 輪；三者的改向和停止全部通過 |
| 多目標定位，同一畫面 6 個按鈕 | 單次呼叫 1143 ms，平行 1302 ms，循序 2103 ms；30/30 一致 |

## 快速開始

在 Mac 上（macOS 14 或更新版本），[下載 OpenSkydive.dmg](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/latest/download/OpenSkydive.dmg)（最新發布版本，已簽署並通過公證；
openskydive.bot 會直接提供 Mac 訪客下載），把 OpenSkydive 拖進「應用程式」後打開：App 會在
`http://127.0.0.1:18790/mcp` 啟動服務，並請求輔助使用和螢幕錄製權限。從原始碼執行：

```sh
git clone <本儲存庫> && cd OpenSkydive && npm install
npm link                                # 把 `openskydive` 指令加入 PATH
node bin/openskydive.js doctor          # 檢查執行器和視覺模型是否可用
node bin/openskydive.js serve           # 啟動應用程式服務 http://127.0.0.1:18790/mcp
node test/e2e-http.js                   # 在計算機上做端對端檢查（macOS）
```

在 Windows 11 上，先建置一次 helper，然後在桌面工作階段中以一般權限執行同樣的指令（不要透過 SSH：非互動工作階段看不到任何視窗）。設定檔在 `%APPDATA%\OpenSkydive\config.json`，記錄檔和狀態在 `%LOCALAPPDATA%\OpenSkydive`。

```powershell
cd native-win; cargo build --release; cd ..   # 產生 native-win\target\release\openskydive-native.exe
node bin/openskydive.js doctor                # 檢查 helper、桌面工作階段、權限等級、UIA 和擷取畫面
node test/e2e-win.js                          # 在計算機上做端對端檢查（Windows）
```

## 接入 agent

| Agent | 註冊方式 |
|---|---|
| Claude Code | `claude mcp add --transport http openskydive http://127.0.0.1:18790/mcp` |
| Codex CLI | `~/.codex/config.toml`：`[mcp_servers.openskydive]`，`url = "http://127.0.0.1:18790/mcp"` |
| Grok CLI | `~/.grok/config.toml`：`[mcp_servers.openskydive]`，`url = "http://127.0.0.1:18790/mcp"` |
| Antigravity | `~/.gemini/config/mcp_config.json`：`"openskydive": {"url": "http://127.0.0.1:18790/mcp"}` |
| DeepSeek Harness（`dsh`） | `~/.dsh/cordis.patch.yml`：新增 `@deepseek-ai/dsh-mcp-client` 項目，`transport: streamable-http`，`url: http://127.0.0.1:18790/mcp`（[說明](docs/clients/deepseek-harness.md)） |
| OpenCode | `~/.config/opencode/opencode.json`：`mcp.servers.openskydive`，`"type": "remote"`，`"url": "http://127.0.0.1:18790/mcp"`（[說明](docs/clients/opencode.md)） |
| Orca | 從社群外掛目錄安裝外掛 [mars-crm-agent.openskydive](https://github.com/Mars-CRM-Agent/openskydive-orca)，Orca 啟動的每個代理都會取得 `openskydive`（[說明](docs/clients/orca.md)） |
| Oh My Pi（`omp`） | `~/.omp/agent/mcp.json`：`"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}`（[說明](docs/clients/oh-my-pi.md)） |
| OpenClaw | `openclaw mcp add openskydive --url http://127.0.0.1:18790/mcp --transport streamable-http`（[說明](docs/clients/openclaw.md)） |
| Hermes Agent | `~/.hermes/config.yaml`：`mcp_servers.openskydive`，`url: "http://127.0.0.1:18790/mcp"`，標頭 `X-OpenSkydive-Client: hermes-agent`（[說明](docs/clients/hermes-agent.md)） |
| Cindy（桌面） | Settings → Tools → External tools → Add MCP server：HTTP，`http://127.0.0.1:18790/mcp`（也可以請 Cindy 在對話中開啟這個表單）（[說明](docs/clients/cindy.md)） |
| WorkBuddy（桌面） | `~/.workbuddy-ai/mcp.json`：`"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}`，然後在 Custom connectors 中選擇 Trust（[說明](docs/clients/workbuddy.md)） |
| 豆包工作 / Doubao（桌面） | 插件 · 技能 → 添加 → 新建自定义连接器：HTTP，`http://127.0.0.1:18790/mcp`（[說明](docs/clients/doubao.md)） |
| Grok Bot（桌面） | 沒有本機連接器（它的連接器執行在 Grok 的伺服器上）；透過「Execution on this computer」用 curl 呼叫端點（[說明](docs/clients/grok-bot.md)） |
| 僅支援 stdio 的用戶端 | 指令 `node /path/to/OpenSkydive/bin/openskydive.js mcp` |

設定 `OPENSKYDIVE_TOKEN` 後，HTTP 端點要求 `Authorization: Bearer <token>`。

## 帳號與方案（選用）

OpenSkydive 不需要帳號。登入後（設定 > 帳號 >「前往官網登入」）可以使用：託管模型（按月方案，代理程式在我們的託管視覺模型上執行，不需要 API key，也不需要本機模型）、記錄檔上傳（先列出全部檔案再傳給客服，金鑰和權杖會被移除，從不傳送截圖）、長期記憶（預設關閉，開啟後你的要求和完成的任務保存在帳號裡，在你登入的每台 Mac 上提供給代理程式），以及在 App 內聯絡客服。

你在瀏覽器裡用 MarsDataAI 帳號登入，App 只保存一個裝置權杖，登出時撤銷。方案按月：Starter US$1.9（¥12.9）、Pro US$26.9（¥179）、Max US$100（¥669）。所有方案功能一致，只有用量不同：每月贈送的託管模型點數分別是 190、2,690 和 10,000，雲端儲存空間（長期記憶、技能和客服記錄檔）分別是 1 GB、20 GB 和 100 GB，見 <https://openskydive.bot/pricing.html>。用 agent 透過 MCP 接入在所有方案裡都免費，不消耗點數。登入流程和伺服器介面見 [docs/account.md](docs/account.md)。

## 更多文件

模型設定見 [docs/models.md](docs/models.md)，工具參數見英文版 [README.md](README.md#tools)；內建 agent 的 HTTP API、事件、agent 設定和多目標定位見
[docs/built-in-agent.md](docs/built-in-agent.md)。

## 參與貢獻

歡迎外部貢獻，提交前請先閱讀 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。

## 授權條款

MIT，見 [LICENSE](LICENSE)。
