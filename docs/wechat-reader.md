# 微信本地增量读取器（Weixin 4.x，只读）

读取本机微信（Weixin 4.2.x）加密数据库中的新消息，供 OpenSkydive 的 agent 与本地 API 使用。
**只读**：不截图、不 OCR、不操作 UIA、不向微信窗口发送任何内容；不修改原 DB/WAL，全部用共享读副本。

## 模块

- `src/wechat/cipher.js`：SQLCipher 4 页面 HMAC-SHA512 校验 + AES-256-CBC 解密；WAL 解析与回放；稳定快照读取。
- `src/wechat/store.js`：数据目录/密钥自动发现；按 DB+WAL 的 `size:mtime` 签名增量刷新解密快照；`quick_check` 完整性兜底。
- `src/wechat/reader.js`：`Msg_<md5(username)>` → 会话/联系人解析，正文/引用/占位符解码（zstd 自动识别），游标 + pending 队列。
- `src/wechat/watcher.js`：常驻轮询（默认 5s），事件 `messages`，状态与错误记录。
- `src/wechat/http.js`：HTTP / SSE 路由。
- 接入点：`src/config.js`（`wechat` 配置）、`src/http.js`（启动 watcher + 路由 + `/events` 事件）、`src/agent/tools.js` + `src/agent/loop.js`（`read_wechat` 工具）。

## 数据流

1. 共享只读复制 `message_*.db`(+`-wal`)、`contact.db`、`session.db`（大小/mtime 一致才接受快照）。
2. 逐页验证 HMAC 后解密到私有目录；仅回放 WAL 当前代（以**首帧盐**界定，兼容 WCDB 头盐与帧盐不一致；尾部旧代帧忽略）中最后一个提交点之前的帧。
3. 回放后的 DB 用只读 SQLite `PRAGMA quick_check(1)` 校验；失败自动回退为“纯 DB、不回放 WAL”。
4. 遍历各消息库全部 `Msg_*` 表，按 `local_id` 游标收集新行，写入 pending 队列（上限 1000 条）。
5. 新会话表首次出现时只记录 `MAX(local_id)` 作为基线，不重放历史。

## 私有目录（不提交、不外传）

默认 `D:\Codex\wechat-private`（可用 `wechat.privateDir` / `OPENSKYDIVE_WECHAT_DIR` 覆盖）：

- `keys.json`：数据库路径 → 32 字节 hex 密钥（首次运行会从旧的 `D:\Codex\tmp\wechat-verified-keys.private.json` 自动迁移）。
- `snapshot/`：解密后的只读 SQLite 副本。
- `state.json`：每张 `Msg_*` 表的 `local_id` 游标与 pending 消息。

程序只记录路径与状态，不打印密钥或消息正文。

## 配置

`%APPDATA%\OpenSkydive\config.json` 可选 `wechat` 段（全部有默认值）：

```json
{
  "wechat": {
    "enabled": true,
    "dataRoot": "D:\\weixin\\xwechat_files\\afei337_96e5\\db_storage",
    "keysFile": null,
    "privateDir": null,
    "pollMs": 5000,
    "selfUsername": "afei337"
  }
}
```

对应环境变量：`OPENSKYDIVE_WECHAT=0`（关闭）、`OPENSKYDIVE_WECHAT_ROOT`、`OPENSKYDIVE_WECHAT_KEYS`、`OPENSKYDIVE_WECHAT_DIR`、`OPENSKYDIVE_WECHAT_POLL_MS`。
`dataRoot` 留空时自动在 `D:\weixin\xwechat_files\*\db_storage` 与 `文档\xwechat_files\*\db_storage` 中查找最新账号；`selfUsername` 默认取账号目录下划线前缀。

## HTTP / SSE（127.0.0.1:18790）

- `GET /wechat/status`：可用性、轮询时间、`lastError`、追踪表数、pending 数、密钥存在性。
- `GET /wechat/messages?mode=new&limit=50&conversation=昵称&incomingOnly=1`：先触发一次 poll，再消费 pending 并返回新消息（默认 `mode=new`）。
- `GET /wechat/messages?mode=recent&limit=30`：返回最新消息，不消费 pending、不改游标。
- `POST /wechat/poll`：立即刷新快照并收集。
- `GET /wechat/events`：SSE；事件 `messages` 携带本次新增消息（含 `pending`）。
- 每次 watcher 收到新消息还会向 `/events` 发布一条 `type:"wechat"` 事件（只含数量、会话名、pending 数，不含正文），HUD 可忽略。

消息对象字段：`conversationId`、`conversation`、`conversationType`（private/group/filehelper）、`authorId`、`author`（自己固定为“我”）、`fromSelf`、`time`、`date`（北京时间 `YYYY-MM-DD HH:mm:ss`）、`type`、`kind`、`text`、可选 `quote`/`quotedAuthor`、`serverId`、`localId`、`source`。
`kind`：`text`、`quote`、`file`、`link`、`miniprogram`、`forward`、`image`、`media`、`emoji`、`system`、`card` 等。

## Agent 工具

Windows 下提供 `read_wechat`：`mode: "new" | "recent"`、`limit`（1–200，默认 30）、`conversation`、`incomingOnly`。
`mode="new"` 返回上次读取后到达的消息并确认消费；`incomingOnly=true` 会丢弃自己发的消息。系统提示已要求：读微信消息用 `read_wechat`，不要截图或点击微信窗口，也不得发送/回复。

## 测试

- `node --test test/wechat.test.js`：SQLCipher 页加解密/WAL 同代回放、内容解码（文本/zstd/引用/占位符）、游标与过滤、工具规划。
- `node test/run.js`：全量 224 项（221 pass / 3 skipped / 0 fail）。

## 排障与已知限制

- 微信升级或重启后取钥可能失效：`/wechat/status` 的 `lastError` 会报 `wechat key rejected ...`；重新运行取钥脚本（`D:\Codex\tmp\probe_wcdb.py`，内存扫描 + HMAC 验证），把新映射写入 `keys.json`，再 `POST /wechat/poll` 或重启服务。
- `key_info.db` 不是明文密钥；密钥/解密副本只能留在本机私有目录。
- 非文本消息只给占位摘要（图片/语音/视频等不转写）；不导出全部历史，历史用 `mode=recent`。
- 仅覆盖本机已同步到磁盘的记录；WAL 帧滚动校验和未验证（与参考工具相同的边界）；页面 HMAC、提交点与 `quick_check` 已验证。

## 图片识别与解密（V2 .dat → wxgf/JPEG）

模块：`src/wechat/images.js`（消息元数据 → 本地文件 → 解密 → 解码）、`src/wechat/imagekey.js` + `src/wechat/win/WxImageKeyScan.cs` + `scripts/wechat-image-key.ps1`（密钥自动抓取）。

- 消息：`Msg_*` 中 `local_type=3` 的图片消息在 `reader.js` 解析为 `message.image`（`md5`、`length`、`hdLength`、`thumbLength`、`thumbWidth/Height`、`aeskey`）。
- 定位文件：优先用 `hardlink.db`（`image_hardlink_info_v4` + `dir2id`）按 `md5` / `file_size` 找到 `.dat`；找不到时按 `_t.dat` 文件大小（`thumbLength+31`）在 `msg/attach/<md5(群或好友)>/<YYYY-MM>/Img/` 中匹配。原图未下载时回退缩略图。
- 解密：V2 `.dat` = 15 字节头 + AES-128-ECB（头部 `aes_size` 对齐段）+ raw + 尾部单字节 XOR（本机 `0x77`，可由 `_t.dat` 尾部 `FF D9` 反推投票）。V1 用固定 key；旧版走单字节 XOR 探测。
- 解码：解出 `wxgf` 时剥离容器取 Annex-B HEVC 码流（首个 VPS/SPS/PPS 起），用 `ffmpeg` 解一帧为 JPEG（`-f hevc -i ... -frames:v 1`），输出为标准 JPEG；已经是 JPEG/PNG/GIF/WebP 的直接保存。
- 密钥：`D:\Codex\wechat-private\image_key.json`（`image_aes_key` 16 字节 hex、`image_xor_key`）。微信重启后密钥会变：解密失败或密钥缺失时，自动调用 `probeImageKey()`，用真实 `_t.dat` 作为判定依据扫描 Weixin.exe 全部可读内存（`all` 模式，优先 ASCII 16 字符，失败再试 UTF-16），验证通过后写回。若内存里还没有密钥（微信启动后尚未查看过任何图片），需在微信里打开任意一张图片一次再重试。
- API：`GET /wechat/images/latest?conversation=群名&index=0&probe=1`（解密最新/第 N 张图片并返回保存路径）；`POST /wechat/images/key/probe`；`GET /wechat/images/key/status`。
- Agent 工具：`read_wechat_image`（`conversation`、`index`、`probe`）。新消息到达且本地 `.dat` 与密钥可用时，watcher 也会自动解密并在消息对象上附 `savedPath`。
- 输出：默认 `D:\Codex\outputs\<yyyy-MM-dd>\<会话>_<时间>_<发送人>.jpg`，可用 `wechat.imageOutDir` 覆盖。
- 依赖：`ffmpeg` 需在 PATH（或用 `FFMPEG_PATH` 指定）；Windows 编译扫描器用系统自带 `csc.exe`（.NET Framework 4），无需额外 SDK。
