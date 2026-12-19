# OpenSkydive official feature guide

<!-- updatedAt: 2026-12-17 -->

## Overview
<!-- keywords: 功能,介绍,介紹,说明,說明,能做什么,能做什麼,可以做什么,怎么用,怎麼用,使用,是什么,是什麼,overview,capabilities,features,help,what can you do,what is openskydive,how to use,wiki,功能介绍 -->

OpenSkydive is an open-source (MIT) computer-use runtime and desktop app that lets AI agents operate
apps on your computer in the background. Instead of spending one model turn per click, an agent sends
one MCP call per intent (`observe` and `act`), and OpenSkydive runs the whole plan and checks waits
locally on your machine.

Key ways to use OpenSkydive:
- **Command bar** (`Ctrl+Space` on macOS): type or speak a task directly to OpenSkydive's built-in
  planner or an attached deciding agent (`openskydive claude` or `openskydive antigravity`).
- **Any MCP agent**: connect Claude Code, DeepSeek Harness (`dsh`), WorkBuddy, 豆包工作 (Doubao),
  Grok Bot, OpenCode, Oh My Pi (`omp`), OpenClaw, Hermes Agent, Cindy or any MCP client over HTTP
  (`http://127.0.0.1:18790/mcp`) or stdio (`openskydive mcp`).
- **Website Wiki**: browse the illustrated guide at `https://openskydive.bot/wiki.html` (English),
  `/zh-CN/wiki.html` (简体中文) and `/zh-TW/wiki.html` (繁體中文).

OpenSkydive is an independent open-source project and is not affiliated with OpenAI.

## Background mode and active mode
<!-- keywords: 后台,後台,背景,前台,前景,焦点,焦點,抢焦点,搶焦點,切到前台,不打断,不打斷,窗口,視窗,background,active,foreground,focus,bring to front,window -->

**Background mode (default):** OpenSkydive captures only the target app's window, reads its
accessibility tree, clicks through accessibility actions or window-targeted pointer events, and
sends text and keys directly to that process. Your own pointer and front app never move while the
agent works behind your windows.

**Active mode (foreground, on request):** Ask explicitly to bring an app forward (for example
"bring Calculator to the front" or "把计算器切到前台") and OpenSkydive activates it so you can watch
every step. Agents never switch an app to the front on their own.

**Documented foreground exceptions:**
- Drawing on a canvas (`draw`) uses the real mouse while drawing and restores your pointer and
  previous front app afterwards.
- An inactive Electron code editor may take focus for under a second and return it.
- WeChat on macOS is driven in the foreground because it ignores background input.

## Virtual agent cursors
<!-- keywords: 鼠标,滑鼠,光标,游标,游標,看不到鼠标,看不到滑鼠,没有鼠标,沒有滑鼠,虚拟鼠标,虛擬滑鼠,多个鼠标,多個滑鼠,多光标,多游標,cursor,pointer,mouse,cannot see cursor,invisible cursor,missing cursor,companion,act_together -->

Each active agent gets its own on-screen virtual cursor with a coloured pointer and an agent name
tag. Your real system mouse pointer never moves during background actions.

**When the virtual cursor appears:**
- It appears **only while an agent is actively running an `act` step** (clicking, dragging, typing,
  writing cells, etc.). It does not stay on screen while OpenSkydive is idle.
- After an agent's last step, its virtual cursor fades out automatically (about 3.5 seconds when
  idle, or 1.8 seconds after a command-bar run finishes).

**Multiple cursors at once:**
- Several MCP clients or a command-bar `act_together` call can run in parallel, each showing its own
  named cursor on screen at the same time (for example five cursors editing a CapCut/剪映 timeline
  or filling regions of an Excel sheet together).

**Why you might not see the virtual cursor:**
1. **No task is running yet:** granting permissions alone does not display a cursor. Open the command
   bar (`Ctrl+Space`) or send a task from a connected MCP client to trigger an `act` step.
2. **Permissions just enabled on macOS:** after toggling Accessibility or Screen Recording in System
   Settings, fully quit and reopen OpenSkydive once so macOS applies the grant to the helper.
3. **OpenSkydive desktop app is not running:** external stdio/HTTP MCP calls need the OpenSkydive
   desktop app running so it can subscribe to `/events` and draw the cursor overlay.
4. **No model or deciding agent configured:** in the command bar, configure a model under Settings →
   Model or attach a decider (`openskydive claude` / `openskydive antigravity`).
5. **Target app is restricted:** browsers, password managers and terminals are blocked from control
   by default for safety.

## Multi-agent access and MCP clients
<!-- keywords: mcp,多代理,多客户端,多客戶端,接入,连接,連接,客户端,客戶端,队列,佇列,通道,claude,deepseek,workbuddy,doubao,豆包,grok,opencode,omp,openclaw,hermes,cindy,antigravity,client,queue,lane,multi-agent -->

Any MCP client connects to the local service over HTTP (`http://127.0.0.1:18790/mcp`) or stdio
(`openskydive mcp`, which forwards to the running service so all clients share one queue).

- **Per-app lanes:** tasks on different apps run concurrently. On the same app, pointer-only plans
  share the lane while typing, keys or indexed clicks run exclusively. Foreground actions run one at
  a time host-wide.
- **Stale index protection:** if another agent changed an app's accessibility tree, a plan using
  outdated element indices is refused with a prompt to `observe` again.
- **Monitoring:** Settings → Agents lists connected clients, calls, failures and last call;
  `openskydive queue` prints running and waiting tasks.
- **Verified clients:** Claude Code, DeepSeek Harness (`dsh`), WorkBuddy, 豆包工作 (Doubao),
  Grok Bot, OpenCode, Oh My Pi (`omp`), OpenClaw, Hermes Agent, Cindy and Antigravity (Windows
  command-bar decider).

## Specialized workflows (Excel, CapCut/剪映, Drawing)
<!-- keywords: excel,表格,图表,圖表,剪映,capcut,时间轴,時間軸,剪辑,剪輯,画画,畫畫,绘图,繪圖,notes,备忘录,備忘錄,paint,画图,畫圖,spreadsheet,timeline,draw,drawing -->

- **Microsoft Excel (macOS):** agents write values and formulas cell by cell, add native charts,
  notes and icons in the background while moving their named cursor onto each cell. Multiple cursors
  can fill separate regions of one sheet concurrently.
- **CapCut / 剪映 (macOS):** `shift` steps move timeline clips accurately by timecode readout, and
  multi-cursor plans (`act_together` or `openskydive jianying`) can place clips across tracks at the
  same time.
- **Drawing:** ask for a picture in the command bar (with a capable planner such as Claude Code or a
  hosted model) and OpenSkydive opens a canvas (Notes on macOS, Paint on Windows) and draws stroke
  by stroke with the real mouse, restoring your cursor afterwards.

## Context hub and memory
<!-- keywords: 上下文中枢,上下文中樞,记忆,記憶,长期记忆,長期記憶,文件索引,檔案索引,隐私,隱私,context hub,memory,file index,recall,privacy -->

OpenSkydive's Context hub gives your agents shared memory and local file search:
- **Shipped today:** long-term memory in the command bar remembers your preferences, corrections and
  recent tasks across runs.
- **In development:** cross-agent MCP tools (`recall`, `find_files`, `read_wiki`, `remember`,
  `forget`) and local file indexing over Spotlight / Windows Search.
- **Local-first privacy:** indexing and recall stay on your machine; secrets, `.ssh`, `.env`,
  password managers, mail and browser profiles are never indexed.
