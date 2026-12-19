# OpenSkydive settings, permissions and troubleshooting

<!-- updatedAt: 2026-12-17 -->

## Permissions and onboarding (macOS)
<!-- keywords: 权限,權限,辅助功能,輔助使用,录屏,錄影,屏幕录制,螢幕錄製,麦克风,麥克風,引导,引導,拖拽,拖曳,无法操作,無法操作,开了权限,開了權限,permission,accessibility,screen recording,microphone,onboarding,grant -->

OpenSkydive's default macOS executor is its own bundled helper (`OpenSkydiveNative.app` inside
`OpenSkydive.app`). It needs **no ChatGPT or Codex app, account or sign-in**.

Three macOS permissions are requested during onboarding:
1. **Accessibility (辅助功能 / 輔助使用):** lets OpenSkydive read UI elements and click or type in
   background apps without moving your pointer.
2. **Screen Recording (屏幕录制 / 螢幕錄製):** lets OpenSkydive capture the target app's window
   (even behind other windows) via ScreenCaptureKit.
3. **Microphone (麦克风 / 麥克風):** used only while you speak a command in the command bar.

**Important after granting permissions:**
- If OpenSkydive does not appear in a System Settings privacy list, drag the OpenSkydive app tile
  from the onboarding helper panel directly into the list and switch it on.
- After toggling Accessibility or Screen Recording on macOS, **quit OpenSkydive completely and
  reopen it once** if actions or the virtual cursor still do not respond.
- You can reopen the permissions screen anytime via `openskydive://permissions` or the menu bar.

## Command bar, shortcuts and voice input
<!-- keywords: 命令栏,命令列,指令栏,指令列,快捷键,快捷鍵,热键,熱鍵,语音,語音,说话,說話,停止,打断,打斷,whisper,sensevoice,parakeet,词表,詞表,command bar,shortcut,hotkey,voice,speech,stop,steer,dictation -->

- **Open / close command bar:** `Ctrl+Space` (macOS default; customizable in Settings → General).
  Clicking the Dock icon also toggles the command bar.
- **Voice input:** tap Left Control anywhere to start speaking, or hold Left Control while speaking
  (customizable in Settings). OpenSkydive supports local voice models (Whisper, SenseVoice, Parakeet)
  downloadable directly in Settings → Voice, plus editable voice vocabulary replacements and optional
  rewrite before sending.
- **Steer or stop a run:** type or speak a new message while a task runs to steer it immediately;
  press `Ctrl+Option+Esc` (default) to stop a run at any time.

## Models, vision and deciding agents
<!-- keywords: 模型,视觉,視覺,本地模型,gemini,live,视频流,視訊串流,ollama,lm studio,qwen,claude,antigravity,decider,model,vision,planner,provider,api key,streaming -->

- **Vision and built-in planner:** works with any OpenAI-compatible endpoint with image input —
  local models (Qwen4, Ollama, LM Studio, vLLM, llama.cpp) or hosted gateways, configured in
  Settings → Model.
- **Gemini Live video streaming:** with a Gemini Live model as planner, OpenSkydive streams changed
  frames of the target window (up to 1 fps) directly into the session so the model sees changes live
  without extra screenshot calls.
- **External command-bar decider:** attach Claude Code (`openskydive claude`) on macOS or
  Antigravity (`openskydive antigravity`) on Windows to decide command-bar tasks; the built-in
  planner acts as fallback when no decider is attached.

## In-place settings and interface language
<!-- keywords: 设置,設定,语言,語言,中文,英文,简体,簡體,繁体,繁體,放大,缩小,縮小,输入框,輸入框,程序坞,程式塢,settings,language,resize,bar size,dock,in-place -->

OpenSkydive ships in **English**, **简体中文** and **繁體中文**. You can adjust settings either in
Settings (`openskydive://settings`) or by telling the command bar directly:
- **Open settings:** ask "open OpenSkydive settings" / "打开设置".
- **Change language, Dock icon or voice options in place:** e.g. "把 OpenSkydive 的语言换成中文"
  or "follow system language". On macOS, interface language updates immediately without relaunching;
  on Windows, restart from the tray icon to apply a new language.
- **Resize the command bar:** e.g. "把这个输入框变大/变小一点".

## Platforms and safety defaults
<!-- keywords: 平台,windows,win,macos,mac,linux,安全,浏览器,瀏覽器,终端,終端,密码,密碼,隐私,隱私,platform,safety,security,blocked,browser,terminal,password manager,localhost -->

- **macOS:** native service, MCP endpoint, `OpenSkydiveNative.app` executor, menu-bar app and
  command bar.
- **Windows 11:** desktop app, service, MCP endpoint and Rust `native-win/` executor; classic Win32,
  Explorer and XAML apps run in the background, while Chromium/Electron apps report `needs-focus`.
  Command-bar decider uses Antigravity (`openskydive antigravity`).
- **Linux:** planned behind the same executor interface.
- **Safety defaults:**
  - The local service listens only on `127.0.0.1:18790` and refuses browser `Origin` requests.
  - `OPENSKYDIVE_TOKEN` optionally requires a bearer token.
  - Browsers, password managers and terminals are never approved for automated control by default.

## Troubleshooting and `openskydive doctor`
<!-- keywords: 排查,故障,报错,報錯,错误,錯誤,不能用,没反应,沒反應,不工作,诊断,診斷,doctor,troubleshoot,error,not working,fix,support,客服 -->

When something does not work as expected:
1. **Run `openskydive doctor`** in Terminal to check the native executor, Accessibility/Screen
   Recording status and the configured vision provider.
2. **Cursor not visible:** remember the virtual cursor only appears during active `act` steps (not
   while idle) and fades after ~3.5 s. Quit and reopen OpenSkydive after granting permissions, make
   sure the desktop app is running when using MCP, and confirm a model or decider is configured.
3. **App did not respond:** check whether the target app is a restricted category (browser, terminal,
   password manager) or requires foreground mode (e.g. WeChat on macOS, or Chromium/Electron on
   Windows).
4. **Contact support:** open Help / Support in the app or visit `https://openskydive.bot` and click
   the support chat button, or email `support@openskydive.bot`. Share your OS version, how you
   triggered the task (command bar or which MCP client) and `openskydive doctor` output.
