# Doubao desktop (豆包工作) over MCP

Status: verified end to end on 2026-12-15.

| Item | Value |
|---|---|
| Client | Doubao for macOS 2.40.20 (`com.bot.pc.doubao`), work mode 豆包工作 |
| Download | official CDN, `https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao_pc/<version>/Doubao_Arm64_<version>.dmg` (version from `https://www.doubao.com/service/settings/v3/?device_platform=web&brand=doubao&aid=582465`, key `saman_update_address`) |
| Transport | Streamable HTTP to `http://127.0.0.1:18790/mcp` (the client also offers STDIO) |
| Tools seen | 2 (`observe`, `act`) |

## Register

The connector is configured in the app UI only. No plain-text config file was found under
`~/Library/Application Support/Doubao`; the connector is kept with the account (it receives a server
connector id) and is marked "local computer only".

1. 插件 · 技能 (⇧⌘S) → 添加 → 新建自定义连接器.
2. Fill in the form and save:

   ```text
   服务器名称: openskydive
   传输类型:   HTTP
   服务器 URL: http://127.0.0.1:18790/mcp
   自定义 Headers: (none)
   ```

3. 管理 → 连接器 lists `openskydive` with its switch on.

STDIO fallback, if HTTP is ever unreachable: 传输类型 STDIO, 命令 `node`, 参数
`/Volumes/MarsWork/Workspaces/OpenSkydive/bin/openskydive.js` and `mcp`.

Doubao's own Accessibility and Screen Recording permissions are not needed for the connector. They were
not granted for this test.

## Verify

1. Doubao's log shows the connector as ready:
   `grep CONNECTOR_SERVICE ~/Library/Application\ Support/Doubao/sdk_storage/log/saman_*.log | tail -1`
   should show `name=openskydive ... status=READY ... mcp_tool_count=2`.
2. Prepare a target: `openskydive trust allow com.apple.TextEdit`, create an empty
   `$TMPDIR/openskydive-doubao.txt` and open it with `open -g -a TextEdit <file>`.
3. In a 新工作任务, ask: use only the openskydive tools `act` and `observe`, type
   `OpenSkydive via Doubao` into that TextEdit document, then report the window text.
4. The OpenSkydive log (`~/.local/state/openskydive/openskydive.log`) shows the calls:

   ```text
   2026-12-15T13:06:28.803Z 15825 unknown observe TextEdit ok=true 1565ms
   2026-12-15T13:06:36.395Z 15825 unknown act TextEdit ok=true 3624ms
   2026-12-15T13:06:44.631Z 15825 unknown observe TextEdit ok=true 5438ms
   ```

5. An independent AX read of TextEdit's `First Text View` returned `OpenSkydive via Doubao`, and Doubao
   replied with the same text. The task took about 32 seconds.

## Known limits

- The log names the client `unknown`: on stateless HTTP each tool call is its own request, so the
  `clientInfo` sent with `initialize` is not available. Tell clients apart by time and target app.
- TextEdit autosaves an existing document in place, so "do not save" cannot be enforced through the UI.
  The typed text reached the file when `act` ran. Empty the file again after a test.
- The 本地电脑 mode also has Doubao's own computer-use tools. Name the openskydive tools in the prompt
  so the model uses them.
- Several tabs testing at once share TextEdit. Close only your own window (Close, not Quit), or another
  run's document goes with it.
