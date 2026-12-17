# OpenSkydive 意见反馈中转（Cloudflare Worker）

用户在 HUD「意见反馈」点击“提交”后，由这个 Worker 用服务端保存的 GitHub Token 创建 Issue，
你们随时在 `https://github.com/afei337/OpenSkydive-Windows/issues` 查看即可。Token 不进入客户端。

## 一、准备 GitHub Token（Fine-grained，最小权限）

1. 打开 https://github.com/settings/personal-access-tokens/new
2. Token name 填 `openskydive-feedback`，Expiration 按需（例如 1 年）。
3. Repository access → **Only select repositories** → 选 `afei337/OpenSkydive-Windows`。
4. Repository permissions：
   - **Issues: Read and write**（必须）
   - **Metadata: Read-only**（自动勾选）
   - 其他权限都不需要。
5. 生成并复制 token（只显示一次，不要写进代码或仓库）。

## 二、部署 Worker

需要 Node.js（已装）。在本目录执行：

```powershell
cd "E:\AI常规任务\OpenSkydive\feedback-worker"
npx wrangler login          # 浏览器打开 Cloudflare，登录并授权（免费账号即可）
npx wrangler secret put GITHUB_TOKEN   # 粘贴上一步的 GitHub token，回车
npx wrangler deploy         # 部署，输出会给出 https://openskydive-feedback.xxx.workers.dev
```

可选：仓库名写在 `wrangler.toml` 的 `REPO` 里，默认 `afei337/OpenSkydive-Windows`，不用改。

## 三、测试

把下面 URL 换成你的 Worker 地址：

```powershell
Invoke-RestMethod -Uri "https://openskydive-feedback.xxx.workers.dev/feedback" -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -Body ([Text.Encoding]::UTF8.GetBytes('{"type":"问题反馈","text":"部署测试反馈"}'))
```

返回 `ok=true` 和 `issue_url` 就说明成功；去仓库 Issues 页面能看到这条测试 Issue（测试完可关掉）。

## 四、让客户端使用这个地址

**方式 A（立即生效，单机）**：托盘 → 意见反馈 → 在“反馈服务地址（可选）”填 Worker 地址
（如 `https://openskydive-feedback.xxx.workers.dev/feedback`），点提交即可；地址会保存在
`%APPDATA%\OpenSkydive\shell.json` 的 `FeedbackWebhook`。

**方式 B（打包给所有用户默认使用）**：编辑 `windows-shell\Dialogs.cs` 顶部：

```csharp
private const string DefaultFeedbackApi = "https://openskydive-feedback.xxx.workers.dev/feedback";
```

然后重新编译并打包：

```powershell
cmd /c windows-shell\build.cmd
powershell -ExecutionPolicy Bypass -File scripts\package-windows-release.ps1
```

## 安全说明

- GitHub Token 只保存在 Cloudflare Secret，不会进客户端、不会上传到 GitHub 仓库。
- 该 Token 只有本仓库 Issues 读写权限；如怀疑泄露，到 GitHub 设置里吊销该 Fine-grained Token 即可。
- Worker 默认任何人可 POST；担心被刷 Issue 时，可在 Cloudflare 后台为该 Worker 加 WAF 速率限制，
  或后续加 Turnstile 校验。
