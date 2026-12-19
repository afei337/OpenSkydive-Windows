# Settings panes: Windows parity spec

Read from the Swift source (`File.swift:line` under `app/Sources/OpenSkydive/`); shared rules (units, fonts,
icons, glass, springs, copy swap, tolerances) are in [../windows-app-parity.md](../windows-app-parity.md). Values marked
"system default" are not set in the source; SwiftUI text styles (`.headline`, `.caption`) are measured on the
reference captures. Strings in quotes are verbatim English copy.


## 5. Panes

Common: each pane body is `SettingsPage(pane:)` (`SettingsSidebar.swift:71`), so the header card in section 4 comes first. Controls use system defaults unless a value is listed. Captions use `.font(.caption)` and `.foregroundStyle(.secondary)` unless noted.

### 5.1 Account (`AccountSettings.swift`, sheets in `AccountSheets.swift`)

Page logic: a signed-out page and a signed-in page; an orange error line appears under either (`AccountSettings.swift:51-54`). The page loads status on appear (`AccountSettings.swift:56`). Two sheets: plans (`:57`), logs (`:58`).

**Signed out** (`AccountSettings.swift:61-78`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Body text | `fixedSize(horizontal: false, vertical: true)`, no header | "Sign in to use hosted models, send logs to support and keep a long-term memory across Macs. Signing in is optional: everything on this Mac keeps working without it." | `AccountSettings.swift:63-64` |
| Button 1 | system default button; disabled while waiting | "Sign in with the website" / while waiting: "Waiting for the browser…" | `AccountSettings.swift:66,69` |
| Button 2 | only while waiting | "Cancel" | `AccountSettings.swift:70` |
| Spacer | between buttons and "See plans" | | `AccountSettings.swift:71` |
| Button 3 | opens plans sheet | "See plans" | `AccountSettings.swift:72` |
| Footer | caption, secondary | "Uses your MarsDataAI account. OpenSkydive keeps only a device token, which signing out revokes." | `AccountSettings.swift:75-76` |

Sign-in flow (`AccountSettings.swift:24-35`): opens the login URL in the default browser, sets waiting, polls the status every 2 s for up to 300 polls (10 minutes).

**Signed in: section "Account"** (`AccountSettings.swift:80-95`)

| Row | Control | Value | Source |
|---|---|---|---|
| Signed in as | `LabeledContent` (system default) | email, or "—" | `AccountSettings.swift:82` |
| Plan | `LabeledContent` | plan label (below) | `AccountSettings.swift:83,112-116` |
| Usage this month | `LabeledContent` with `ProgressView(value:)` | frame width 160; value min(used / limit, 1); shown only when credits used and limit exist and limit > 0 | `AccountSettings.swift:84-88` |
| Buttons row | `HStack`: "Choose a plan" (no plan) or "Change plan"; "Refresh"; Spacer; "Sign out" with `role: .destructive` | | `AccountSettings.swift:89-94` |

Plan label (`AccountSettings.swift:112-116`): no plan: "No plan". With plan and end date: "\(Plan), renews \(first 10 chars of end date)". Plan without end date: the capitalised plan id.

**Signed in: hosted model** (only when `hostedModel != nil`, `AccountSettings.swift:96-105`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Toggle | system default | "Use the hosted model for the agent" | `AccountSettings.swift:98` |
| Footer | caption, secondary | "On: tasks run on OpenSkydive's hosted model and count against your plan. Off: the planner set in Model is used." | `AccountSettings.swift:102` |

**Signed in: section "Troubleshooting"** (`AccountSettings.swift:106-108`): Button "Send logs to support…" (opens logs sheet).

**Long-term memory section** (`AccountSheets.swift:111-140`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Header | "Long-term memory" | | `AccountSheets.swift:133-134` |
| Toggle | system default | "Keep a long-term memory in my account" | `AccountSheets.swift:116` |
| Note rows | `HStack(alignment: .top)`: text `.callout`, `fixedSize` vertical; Spacer; trash button | note text from the server | `AccountSheets.swift:122-132` |
| Trash button | `Image(systemName: "trash")`, `.borderless`, accessibility label | "Delete" | `AccountSheets.swift:126-130` |
| Footer | caption, secondary, leading | "When on, what you ask for and the tasks the agent finishes are kept in your account and given to the agent on any Mac you sign in to. Delete any line here." | `AccountSheets.swift:135-137` |

**Plans sheet** (`AccountSheets.swift:17-69`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Sheet container | `VStack(alignment: .leading, spacing: 16)`, padding 24, width 560 | | `AccountSheets.swift:24,34-35` |
| Title | `.title2.bold()` | "Choose a plan" | `AccountSheets.swift:25` |
| Intro | `.secondary`, `fixedSize` vertical | "Monthly. Each plan unlocks the hosted model, log upload and long-term memory; higher plans include more usage." | `AccountSheets.swift:26-27` |
| Cards row | `HStack(alignment: .top, spacing: 12)` | | `AccountSheets.swift:28-29` |
| Error | orange, caption | model error | `AccountSheets.swift:31` |
| Close | `HStack`, Spacer, Button, keyboard shortcut cancel action (Esc) | "Close" | `AccountSheets.swift:32` |

Plan card (`AccountSheets.swift:39-56`):

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Container | `VStack(alignment: .leading, spacing: 8)` | | `AccountSheets.swift:40` |
| Name | `.headline` | plan name | `AccountSheets.swift:41` |
| Price row | `HStack(alignment: .firstTextBaseline, spacing: 2)` | | `AccountSheets.swift:42` |
| Price | 26 pt bold, monospaced digits | "¥N" or "$N" | `AccountSheets.swift:43` |
| Period | secondary | "/ month" | `AccountSheets.swift:44` |
| Features | caption, secondary, one line each | "· \(feature)" | `AccountSheets.swift:46` |
| Spacer | `minLength: 8` | | `AccountSheets.swift:47` |
| Button | `.borderedProminent`; disabled when current or busy | "Current plan" (current) / "Buy" | `AccountSheets.swift:48-51` |
| Padding | 16 | | `AccountSheets.swift:53` |
| Frame | max width infinity, min height 170, top-leading | | `AccountSheets.swift:54` |
| Background | `RoundedRectangle(cornerRadius: 16, style: .continuous)` filled `.quaternary.opacity(0.5)` | | `AccountSheets.swift:55` |

Price format (`AccountSheets.swift:5-15`): currency "CNY" when `Locale.current.region` is CN, else "USD". CNY price shows "¥" plus the amount, USD shows "$" plus the amount. Amount: integer when whole, otherwise one decimal place (`%.1f`).

Buy (`AccountSheets.swift:58-68`): not signed in starts sign-in instead; checkout opens in the browser; after checkout the error line shows "Finish paying in the browser, then press Refresh on the Account page." (`AccountSheets.swift:65`).

**Logs sheet** (`AccountSheets.swift:71-109`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Container | `VStack(alignment: .leading, spacing: 12)`, padding 24, width 480 | | `AccountSheets.swift:80,96-97` |
| Title | `.title2.bold()` | "Send logs to support" | `AccountSheets.swift:81` |
| Intro | secondary, `fixedSize` vertical | "These files go to OpenSkydive support so they can find what went wrong. Keys and tokens are removed first; screenshots and screen contents are never sent." | `AccountSheets.swift:82-83` |
| File rows | `LabeledContent(name, value: size)`; size via `ByteCountFormatter` `.file` | | `AccountSheets.swift:84-86` |
| Note field | `TextField`, vertical axis, `lineLimit(3...6)` | "What happened? (optional)" | `AccountSheets.swift:87` |
| Result | callout, `textSelection(.enabled)` | "Sent. Quote ticket \(ticket) when you contact support." or the error text | `AccountSheets.swift:88,105-106` |
| Buttons | Spacer, "Close" (cancel action, Esc); "Send" / "Sending…", `.borderedProminent`, disabled while sending, no files, or after a result | | `AccountSheets.swift:89-94` |

### 5.2 General (`SettingsView.swift:46-82`)

| Section | Row | Control and value | Copy (verbatim) | Source |
|---|---|---|---|---|
| App | 1 | Toggle bound to show in Dock | "Show OpenSkydive in the Dock" | `SettingsView.swift:52` |
| App | 2 | caption | "Off: OpenSkydive runs from the menu bar only and leaves the app switcher." | `SettingsView.swift:53-54` |
| App | 3 | `LanguagePicker()` (defined in `AppLanguage.swift:76`, not read here) | | `SettingsView.swift:55` |
| While it works | 1 | Toggle bound to keep focus | "Keep the command bar open and focused while it controls apps" | `SettingsView.swift:58` |
| While it works | 2 | `LabeledContent("Command bar size")`; HStack: Slider width 200 over `HUDScale.range` step `HUDScale.step`; value text | "Command bar size" | `SettingsView.swift:59-63` |
| While it works | 2a | value text: `Int((scale x 100).rounded())`, then "%", monospaced digits, width 44, trailing | e.g. "100%" | `SettingsView.swift:62` |
| While it works | 3 | caption | "Text and size change together. In the bar: ⌘- smaller, ⌘= larger, ⌘0 default; or say \"make the bar smaller\"." | `SettingsView.swift:65-66` |
| While it works | 4 | `LabeledContent("Mouse speed")`; Slider 0.5 to 2, width 200, `.disabled(true)` (greyed out, not editable) | "Mouse speed" | `SettingsView.swift:67-68` |
| While it works | 5 | caption | "Reserved: today every click happens in the background and the pointer never moves." | `SettingsView.swift:70-71` |
| Help | 1 | `LabeledContent("Questions or problems?")` with Button | "Questions or problems?" / "Contact Support" (opens `SupportWindow.shared.show()`) | `SettingsView.swift:74-75` |
| Help | 2 | caption | "Chat with the OpenSkydive team. Signed in, support sees your account; otherwise you chat as a guest." | `SettingsView.swift:77-78` |

Section header copy: "App" (`:51`), "While it works" (`:57`), "Help" (`:73`).

### 5.3 Shortcuts (`ShortcutSettings.swift`, shown in `SettingsView.swift:36` inside `SettingsPage`)

Section header: "Shortcuts" (`ShortcutSettings.swift:11`).

| Row | Control | Copy (verbatim) | Source |
|---|---|---|---|
| Launcher hotkey | `LabeledContent` with `HotkeyRecorder` bound to launcher hotkey (recorder internals not read) | "Open or close the command bar" | `ShortcutSettings.swift:12` |
| Launcher warnings | see warning rows below | | `ShortcutSettings.swift:13` |
| Stop hotkey | `LabeledContent` with `HotkeyRecorder` bound to stop hotkey | "Stop the current task" | `ShortcutSettings.swift:14` |
| Stop warnings | see below | | `ShortcutSettings.swift:15` |
| Voice input key | system default Picker over `VoiceKey.allCases` (titles in `VoiceKey.swift`, not read) | "Voice input key" | `ShortcutSettings.swift:16-18` |
| Fn warning | see Fn warning below | | `ShortcutSettings.swift:19` |
| Hint | caption, secondary | see hint copy below | `ShortcutSettings.swift:20` |
| Restore | Button | "Restore default shortcuts" | `ShortcutSettings.swift:21` |

Hint copy (`ShortcutSettings.swift:27-32`):
- Voice key off: "The voice key is off; click the waveform in the bar to speak."
- Otherwise: "Tap \(symbol) on its own, anywhere, to open the bar and start talking; tap again to send. Or hold \(symbol) while you talk and let go to send."
- Whole hint: "Click a shortcut, then press the new keys (Esc cancels). \(voice) Esc in the bar stops listening, then the task."

Conflict warnings (`ShortcutSettings.swift:34-51`), one row each, `HStack`:

| Case | Copy (verbatim) | Style | Action | Source |
|---|---|---|---|---|
| System shortcut conflicts | "macOS uses \(combo) for “\(conflict name)”, so OpenSkydive never sees it." | `Label` with `exclamationmark.triangle.fill`, orange, caption; Spacer | Button "Turn off in macOS": disables it, re-checks, posts hotkeys-changed | `ShortcutSettings.swift:35-46` |
| Taken by another app | "\(combo) is taken by another app. Pick another shortcut." | same icon, orange, caption; no button | none | `ShortcutSettings.swift:47-49` |

Fn warning (`ShortcutSettings.swift:53-66`), only when voice key is Fn and the macOS Fn action is not "Do Nothing":

| Case | Copy (verbatim) | Colour | Source |
|---|---|---|---|
| macOS runs an action for Fn | "macOS also runs “\(action)” when you press Fn. Set “Press 🌐 key to” to Do Nothing in Keyboard settings." | orange, caption | `ShortcutSettings.swift:58,60` |
| Action unknown | "If macOS also reacts to Fn (emoji picker, input source, dictation), set “Press 🌐 key to” to Do Nothing in Keyboard settings." | secondary, caption | `ShortcutSettings.swift:59,60` |
| Button | "Keyboard Settings…" (opens Keyboard settings) | system default | `ShortcutSettings.swift:62` |

Re-check: the section is `.id(recheck)` and re-checks when the app becomes active (`NSApplication.didBecomeActiveNotification`) (`ShortcutSettings.swift:23-24`).

### 5.4 Voice (`VoiceSettings.swift`, shown in `SettingsView.swift:37` inside `SettingsPage`)

Section header: "Voice" (`VoiceSettings.swift:12`). On appear and when the App ID changes, the page re-reads whether a token exists in the Keychain (`VoiceSettings.swift:49-50,53-55`).

| Row | Engine | Control and value | Copy (verbatim) | Source |
|---|---|---|---|---|
| Listen on open | all | Toggle | "Start listening when the command bar opens" | `VoiceSettings.swift:13` |
| Engine | all | system default Picker | "Engine"; options "Apple (on this Mac, streaming)" (tag `apple`) and "Doubao (Volcengine, cloud)" (tag `doubao`) | `VoiceSettings.swift:14-17` |
| App ID | Doubao | TextField | "App ID" | `VoiceSettings.swift:19` |
| Access token | Doubao | SecureField + Button in HStack | SecureField "Access Token"; Button "Save" (disabled when token or App ID is empty); on save: stores in Keychain, clears the field, re-reads | `VoiceSettings.swift:20-27` |
| Token caption | Doubao | caption, secondary | saved: "Access Token saved in the Keychain. Speech uses Doubao streaming ASR 2.0 with dual-pass correction and semantic smoothing." / not saved: "From the Volcengine speech console: an app with Doubao streaming ASR 2.0 enabled. Speech is sent to Volcengine." | `VoiceSettings.swift:29-31` |
| Language | Apple | system default Picker, tag `SpeechLanguage.automatic`, then Divider, then choices | "Language"; first option "Automatic (follow the input source)"; other options from `SpeechLanguage.choices` (not read) | `VoiceSettings.swift:33-37` |
| Language caption | Apple | caption, secondary | "Speech is recognised on this Mac as you talk, in one language per take. Automatic uses the keyboard input source that is active when listening starts: Pinyin listens in Chinese, ABC in English." | `VoiceSettings.swift:38-39` |
| Vocabulary | all | TextField, vertical axis, `lineLimit(1...4)`; prompt text | "Vocabulary"; prompt "OpenSkydive, Device Hub, divide help => Device Hub" | `VoiceSettings.swift:41-42` |
| Vocabulary caption | all | caption, secondary | "Names and terms to recognise, separated by commas or lines; running apps are added automatically. Write \"heard => meant\" to always replace a word the recogniser gets wrong." | `VoiceSettings.swift:43-44` |
| Rewrite | all | Toggle | "Rewrite what I say before sending" | `VoiceSettings.swift:45` |
| Rewrite caption | all | caption, secondary | "The agent's model fixes misheard words against the vocabulary, adds punctuation and drops filler words, in the same call that checks a take is meant for the agent." | `VoiceSettings.swift:46-47` |

Vocabulary parsing (`Vocabulary.swift`, no UI): entries split by `,` `，` newline `;` `；` (`:16`); arrows `=>`, `→`, `->` (`:17`); a correction "heard => meant" is applied to every take (`:20-35`); each term is at most 40 characters (`:44`); at most 100 terms, user's first, then built-in terms, then running regular apps (`:37-53`); built-in terms at `:11-15`.

### 5.5 Model (`ModelSettings.swift`, shown in `SettingsView.swift:38`)

Section "Provider" (`ModelSettings.swift:12-30`)

| Row | Control | Copy (verbatim) | Source |
|---|---|---|---|
| Active provider | system default Picker over providers | "Active provider" | `ModelSettings.swift:13-15` |
| Name | TextField (if active provider exists) | "Name" | `ModelSettings.swift:17` |
| Base URL | TextField | "Base URL" | `ModelSettings.swift:18` |
| Model | TextField | "Model" | `ModelSettings.swift:19` |
| Coordinates | Picker over `ConfigFile.conventions` (not read) | "Coordinates" | `ModelSettings.swift:20-22` |
| Stream | Toggle | "Stream responses" | `ModelSettings.swift:23` |
| API key env | TextField with prompt | "API key environment variable", prompt "none (local)" | `ModelSettings.swift:24` |
| Buttons | HStack: "Add provider"; "Remove" disabled when fewer than 2 providers | | `ModelSettings.swift:26-29` |

Section "Agent" (`ModelSettings.swift:31-66`)

| Row | Control | Options and copy (verbatim) | Source |
|---|---|---|---|
| Decider | system default Picker | "Decider"; "Auto (attached MCP agent, else built-in)" (`auto`), "Attached MCP agent" (`mcp`), "Built-in planner" (`local`) | `ModelSettings.swift:32-36` |
| Planner provider | system default Picker | "Planner provider"; "Same as vision provider" (empty value), then each provider as "\(name) (\(model))" | `ModelSettings.swift:37-40` |
| Claude Code model | system default Picker | "Claude Code model"; "Default (Claude Code setting)" (empty), "Sonnet (faster)" (`sonnet`), "Opus" (`opus`), "Haiku (fastest)" (`haiku`) | `ModelSettings.swift:41-46` |
| Caption | caption, secondary | "Decider and planner provider take effect on the next task after Save. Claude Code model applies when launching `openskydive claude` (use `/model sonnet` inside a running session)." | `ModelSettings.swift:47-48` |
| Model speed | segmented Picker | "Model speed"; "Fast" (`fast`), "Balanced" (`balanced`), "Thorough" (`thorough`) | `ModelSettings.swift:49-54` |
| Custom instructions | label + TextEditor | label "Custom instructions"; label spacing 6; editor font 12 pt, height 72, overlay stroke `Color.primary` at opacity 0.12, corner radius 6 (continuous not set, so circular) | `ModelSettings.swift:55-61` |
| Reset | Button role destructive, with optional note | "Reset memory…"; note caption, secondary, shown after reset | `ModelSettings.swift:62-65` |

Reset alert (`ModelSettings.swift:87-102`, `NSAlert`): message "Reset what OpenSkydive remembers?"; informative "Learned preferences and past task notes are deleted. Settings stay."; buttons "Reset" (first) and "Cancel". On confirm: POST to the service `agent/memory/reset`, deletes `agent-memory.json` beside the log. Result note: "Memory cleared" when status 200 or file removed, else "Nothing to clear yet".

Section without header (`ModelSettings.swift:67-82`)

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Save | Button, keyboard shortcut "s" (SwiftUI default modifier, Command) | "Save" | `ModelSettings.swift:69` |
| Save and restart | Button, disabled unless the app owns the service | "Save and restart service" | `ModelSettings.swift:70-74` |
| Status | Spacer, then red caption error or secondary caption "Saved" | "Saved" | `ModelSettings.swift:75-77` |
| Footer | caption, secondary, leading | "Written to \(config path). The service reads it when it starts. Only local-qwen4 has been measured; check a new model's coordinate convention before relying on it." | `ModelSettings.swift:79-81` |

### 5.6 Connected Agents (`AgentsSettings` in `SettingsPages.swift:4-42`; logic in `ConnectedAgents.swift`)

Section header: HStack with "Connected agents" (`SettingsPages.swift:25-33`), Spacer, reload Button: `Image(systemName: "arrow.clockwise")`, `.borderless`, help "Reload the connected agents", accessibility label "Reload".

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Empty state | `.secondary` | "No agent has called the service yet." | `SettingsPages.swift:10-12` |
| Row | HStack; left VStack spacing 2 | | `SettingsPages.swift:14-15` |
| Client name | 13 pt semibold | client name, or "Unnamed MCP client" for unknown client, or "OpenSkydive command bar (built-in agent)" for the built-in agent | `SettingsPages.swift:16`, `ConnectedAgents.swift:37,48` |
| Last line | caption, secondary | "Last: \(lastCall) · \(time)" | `SettingsPages.swift:17-18` |
| Count | monospaced digits, after Spacer | "\(n) runs" for the built-in agent, else "\(n) calls" | `SettingsPages.swift:20-21` |
| Failures | orange, monospaced digits (shown only when > 0) | "· \(n) failed" | `SettingsPages.swift:22` |
| Footer | caption, secondary, leading | "From \(log path). Register an agent with its MCP config pointing at http://127.0.0.1:\(port)/mcp." | `SettingsPages.swift:34-37` |

Data rules: reads the last 2,000,000 bytes of the log (`ConnectedAgents.swift:24-32`); request lines are `observe` or `act` tool calls (`:47`); failed when `ok=false` or status `error` (`:51`); clients sorted by most recent first (`:63`); timestamps shown as abbreviated date plus short time, `DateFormatter`-style `.formatted(date: .abbreviated, time: .shortened)` (`:66-72`). Page loads on appear (`SettingsPages.swift:40`); reload button re-reads (`:29`).

### 5.7 Service (`ServiceSettings` in `SettingsPages.swift:44-71`)

Section "Service" (`SettingsPages.swift:49-56`): all `LabeledContent` rows, system default.

| Label | Value | Source |
|---|---|---|
| "Status" | supervisor status string | `SettingsPages.swift:50` |
| "Endpoint" | base URL + "mcp" (absolute string) | `SettingsPages.swift:51` |
| "Version" | health version or "—" | `SettingsPages.swift:52` |
| "Vision provider" | health provider or "—" | `SettingsPages.swift:53` |
| "Model" | health model or "—" | `SettingsPages.swift:54` |
| "Started" | health start time formatted, or "—" | `SettingsPages.swift:55` |

Section without header (`SettingsPages.swift:57-68`):

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Restart | Button, disabled unless the app owns the service | "Restart service" | `SettingsPages.swift:59` |
| Log | Button, opens the log file | "Open service log" | `SettingsPages.swift:60` |
| Footer | caption, secondary, leading | owned: "The app hosts this service and stops it when you quit." / not owned: "Another process (for example a LaunchAgent) runs this service; restart it there to apply changes." | `SettingsPages.swift:63-66` |

### 5.8 Permissions (`PermissionsSettings` in `SettingsPages.swift:74-105`)

Section without header (`SettingsPages.swift:80-101`): one row per `Permission.allCases` (titles and details live in `Permissions.swift`, not read).

| Element | Value | Copy (verbatim) | Source |
|---|---|---|---|
| Row | HStack, top aligned, spacing 10 | | `SettingsPages.swift:83` |
| Text stack | VStack leading, spacing 2 | title (default body text), detail caption secondary, `fixedSize` vertical | `SettingsPages.swift:84-87` |
| Granted state | `Label("Granted", systemImage: "checkmark.circle.fill")`, green | "Granted" | `SettingsPages.swift:90-91` |
| Not granted | Button | "Allow…" (calls the permission's request) | `SettingsPages.swift:92-94` |
| Footer | caption, secondary, leading | "macOS ties each approval to OpenSkydive.app. Turning one off in System Settings takes effect at once." | `SettingsPages.swift:97-100` |

Second section (`SettingsPages.swift:102`): Button "Review permissions…" (opens onboarding page 1: `SettingsView.swift:41` calls the closure built at `AppDelegate.swift:140`).

Granted state comes from `PermissionStatus` (`SettingsPages.swift:76`, `Permissions.swift:79`, not read).

---

## 6. Support status overlay (`SupportStatus.swift`)

Shown over the support messenger while it loads (`SupportWindow.swift:66`). Not part of the Settings window, but opened from General > Help (`SettingsView.swift:75`).

| State | Element | Value | Copy (verbatim) | Source |
|---|---|---|---|---|
| ready | content | clear, hit testing off (messenger shows through) | | `SupportStatus.swift:16-17` |
| loading | container | `VStack` spacing 12, full frame, `.background(.background)` | | `SupportStatus.swift:19-24` |
| loading | spinner | `ProgressView().controlSize(.small)` | | `SupportStatus.swift:20` |
| loading | text | `.secondary` | "Connecting to support…" | `SupportStatus.swift:21` |
| failed | container | `VStack` spacing 12, padding 32, full frame, `.background(.background)` | | `SupportStatus.swift:26-35` |
| failed | icon | `bubble.left.and.exclamationmark.bubble.right`, 28 pt, `.secondary` | | `SupportStatus.swift:27` |
| failed | headline | `.headline` | "Support chat couldn't load" | `SupportStatus.swift:28` |
| failed | body | `.secondary`, centred | "Check your internet connection, then try again." | `SupportStatus.swift:29-30` |
| failed | button | "Try Again", keyboard default action (Return) | "Try Again" | `SupportStatus.swift:31` |

---

