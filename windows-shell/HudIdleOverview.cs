using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    // Idle overview shown while the HUD timeline is empty: live status (service, model, voice,
    // account, WeChat, concurrency), the last run summary, today's feature chips and quick actions.
    public class HudIdleOverview : Control
    {
        private readonly HudForm host;
        private bool serviceKnown, serviceOk;
        private string serviceVersion = "";
        private bool lanesKnown;
        private int lanesRunning, lanesWaiting;
        private bool voiceKnown, voiceReady;
        private string voiceModel = "", voiceState = "";
        private bool accountKnown, signedIn;
        private string accountEmail = "", accountPlan = "", accountCredits = "";
        private int wechatPending = -1;
        private bool chipsOpen = true;
        private HudLastRun lastRun = new HudLastRun();
        private string hoverKey = "", currentTip = "";
        private readonly List<Hit> hits = new List<Hit>();

        private class Hit { public RectangleF Rect; public string Action = ""; public string Tip = ""; }
        private class Chip { public string Text = ""; public Color Fg, Bg, Border; public string Action = "", Tip = ""; public int W; }

        public HudIdleOverview(HudForm h)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.StandardClick | ControlStyles.StandardDoubleClick, true);
            DoubleBuffered = true;
            BackColor = h.P.Bg;
            TabStop = false;
            HudLastRun saved = HudLastRunStore.Load();
            if (saved != null) lastRun = saved;
        }

        public void SetHealth(bool ok, string version, bool knownLanes, int running, int waiting)
        {
            serviceKnown = true; serviceOk = ok; serviceVersion = version ?? "";
            lanesKnown = ok && knownLanes;
            if (lanesKnown) { lanesRunning = Math.Max(0, running); lanesWaiting = Math.Max(0, waiting); }
            Invalidate();
        }

        public void SetAccount(bool signed, string email, string plan, string credits)
        {
            accountKnown = true; signedIn = signed;
            accountEmail = email ?? ""; accountPlan = plan ?? ""; accountCredits = credits ?? "";
            Invalidate();
        }

        public void SetVoice(string modelId, bool ready, string stateText)
        {
            voiceKnown = true; voiceModel = modelId ?? ""; voiceReady = ready; voiceState = stateText ?? "";
            Invalidate();
        }

        public void SetWechat(int pending) { wechatPending = Math.Max(0, pending); Invalidate(); }

        public void RefreshUi() { if (BackColor != host.P.Bg) BackColor = host.P.Bg; Invalidate(); }

        public void RecordRun(bool ok, int turns, int tools, int ms, string preview)
        {
            lastRun = HudLastRunStore.Record(ok, turns, tools, ms, preview);
            Invalidate();
        }

        private Chip MakeChip(string text, Color tint, string action, string tip)
        {
            Chip c = new Chip();
            c.Text = text;
            c.Bg = Color.FromArgb(22, tint);
            c.Border = Color.FromArgb(58, tint);
            c.Fg = HudDraw.Blend(tint, host.P.Text, 0.22f);
            c.Action = action ?? ""; c.Tip = tip ?? "";
            c.W = TextRenderer.MeasureText(text, host.FontSmall, new Size(400, 22), TextFormatFlags.NoPadding).Width + 20;
            return c;
        }

        private static string HitKey(Hit h)
        {
            return h.Action + "|" + ((int)h.Rect.X) + "|" + ((int)h.Rect.Y);
        }

        private void AddHit(RectangleF rect, string action, string tip)
        {
            Hit h = new Hit(); h.Rect = rect; h.Action = action ?? ""; h.Tip = tip ?? "";
            hits.Add(h);
        }

        private int FlowHeight(List<Chip> chips, int maxW)
        {
            if (chips.Count == 0) return 0;
            int x = 0, rows = 1;
            foreach (Chip c in chips)
            {
                if (x > 0 && x + c.W > maxW) { rows++; x = 0; }
                x += c.W + 6;
            }
            return rows * 24 + (rows - 1) * 6;
        }

        private int DrawFlow(Graphics g, List<Chip> chips, int x0, int y0, int maxW)
        {
            int x = x0, y = y0, chipH = 24;
            foreach (Chip c in chips)
            {
                if (x > x0 && x + c.W > x0 + maxW) { x = x0; y += chipH + 6; }
                RectangleF r = new RectangleF(x, y, c.W, chipH);
                bool interactive = c.Action.Length > 0;
                bool hasTip = interactive || c.Tip.Length > 0;
                bool hov = hasTip && (hoverKey == c.Action + "|" + x + "|" + y);
                if (hov) HudDraw.FillRound(g, r, 12, Color.FromArgb(30, c.Fg)); else HudDraw.FillRound(g, r, 12, c.Bg);
                HudDraw.StrokeRound(g, r, 12, hov ? c.Fg : c.Border, 1f);
                TextRenderer.DrawText(g, c.Text, host.FontSmall, new Rectangle(x, y, c.W, chipH), c.Fg, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                if (interactive || c.Tip.Length > 0) AddHit(r, c.Action, c.Tip);
                x += c.W + 6;
            }
            return y + chipH;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            hits.Clear();
            int W = ClientSize.Width;
            int cardX = 6, cardW = Math.Max(120, W - 12);
            int innerX = cardX + 14, innerW = Math.Max(80, cardW - 28);
            int y = 4;

            List<Chip> chips = new List<Chip>();
            chips.Add(MakeChip("推理 · " + host.ReasoningName, p.Accent, "", "当前推理档：" + host.ReasoningName + "。可在下方「推理」一行切换。"));
            chips.Add(MakeChip("模式 · " + (host.BackgroundMode ? "后台运行" : "前台运行"), host.BackgroundMode ? p.Warn : p.Ok, "",
                host.BackgroundMode ? "后台运行：不移动鼠标、不抢占键盘；需要前台的步骤会询问是否切换到前台并继续。" : "前台运行：可以移动鼠标、输入键盘、打开应用。"));
            chips.Add(MakeChip(host.MultiCursorEnabled ? "多光标 · 开" : "多光标 · 关", host.MultiCursorEnabled ? p.Ok : p.Muted, "multicursor", "点击开关多光标协作（默认开启；也可在 设置 → 通用 中修改）"));
            string voiceText; Color voiceTint;
            if (!voiceKnown) { voiceText = "语音 · 检测中…"; voiceTint = p.Muted; }
            else if (voiceReady) { voiceText = "语音 · " + voiceModel + " 已就绪"; voiceTint = p.Ok; }
            else { voiceText = "语音 · " + (voiceModel.Length > 0 ? voiceModel : "未安装") + (voiceState.Length > 0 ? " · " + voiceState : ""); voiceTint = p.Warn; }
            chips.Add(MakeChip(voiceText, voiceTint, "voice", "本地语音模型：点击打开 设置 → 语音（安装 / 切换 / 删除模型）"));
            string acctText; Color acctTint;
            if (!accountKnown) { acctText = "账户 · 读取中…"; acctTint = p.Muted; }
            else if (signedIn) { acctText = "账户 · " + (accountEmail.Length > 0 ? accountEmail : (accountPlan.Length > 0 ? accountPlan : "已登录")); acctTint = p.Ok; }
            else { acctText = "账户 · 未登录（点击登录）"; acctTint = p.Accent; }
            chips.Add(MakeChip(acctText, acctTint, "account", signedIn
                ? ("已登录 " + accountEmail + (accountPlan.Length > 0 ? " · 套餐 " + accountPlan : "") + (accountCredits.Length > 0 ? " · 积分 " + accountCredits : ""))
                : "尚未登录 MarsDataAI 账户：点击在浏览器中登录"));
            string wxText = wechatPending < 0 ? "微信 · 读取中…" : (wechatPending > 0 ? "微信 · " + wechatPending + " 条待处理" : "微信 · 无未读");
            chips.Add(MakeChip(wxText, wechatPending > 0 ? p.Ok : p.Muted, "", "微信本地只读：待处理 " + Math.Max(0, wechatPending) + " 条；有新消息时标题栏显示绿色角标。"));
            string laneText; Color laneTint;
            if (!lanesKnown) { laneText = "并发 · 读取中…"; laneTint = p.Muted; }
            else if (lanesRunning == 0 && lanesWaiting == 0) { laneText = "空闲 · 无并发"; laneTint = p.Ok; }
            else { laneText = "并发 " + lanesRunning + (lanesWaiting > 0 ? " · 等待 " + lanesWaiting : ""); laneTint = p.Accent; }
            chips.Add(MakeChip(laneText, laneTint, "", "并发队列：正在运行的任务数与排队等待的任务数"));

            int heroH = 10 + 22 + 4 + 18 + 8 + FlowHeight(chips, innerW) + 10;
            RectangleF hero = new RectangleF(cardX, y, cardW, heroH);
            HudDraw.FillRound(g, hero, 14, p.Card);
            HudDraw.StrokeRound(g, hero, 14, p.Line, 1f);
            Color dot = !serviceKnown ? p.Warn : (serviceOk ? p.Ok : p.Danger);
            using (SolidBrush b = new SolidBrush(dot)) g.FillEllipse(b, innerX + 1, y + 17, 8, 8);
            string title = !serviceKnown ? "正在连接 OpenSkydive 服务…" : (serviceOk ? "OpenSkydive 已就绪" : "OpenSkydive 服务未连接");
            TextRenderer.DrawText(g, title, host.FontBold, new Rectangle(innerX + 18, y + 10, innerW - 140, 22), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            string right = !serviceKnown ? "" : (serviceOk ? "服务在线" + (serviceVersion.Length > 0 ? " · v" + serviceVersion : "") : "服务离线");
            TextRenderer.DrawText(g, right, host.FontSmall, new Rectangle(innerX + innerW - 130, y + 10, 130, 22), serviceOk ? p.Muted : p.Danger, TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            string mname = host.ModelName.Length > 0 ? host.ModelName : "未配置模型";
            TextRenderer.DrawText(g, "模型", host.FontSmall, new Rectangle(innerX, y + 36, 34, 18), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            int mw = Math.Min(innerW - 44, TextRenderer.MeasureText(mname, host.FontBody, new Size(innerW - 44, 18), TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis).Width);
            TextRenderer.DrawText(g, mname, host.FontBody, new Rectangle(innerX + 38, y + 36, Math.Max(10, mw), 18), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            if (host.ModelProvider.Length > 0 && innerW - 44 - mw > 40)
            {
                TextRenderer.DrawText(g, "· " + host.ModelProvider, host.FontSmall, new Rectangle(innerX + 38 + mw + 8, y + 36, innerW - 46 - mw, 18), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            }
            DrawFlow(g, chips, innerX, y + 62, innerW);
            y += heroH + 8;

            int runH = lastRun.Has ? 54 : 36;
            RectangleF runCard = new RectangleF(cardX, y, cardW, runH);
            HudDraw.FillRound(g, runCard, 14, p.Card);
            HudDraw.StrokeRound(g, runCard, 14, p.Line, 1f);
            if (lastRun.Has)
            {
                TextRenderer.DrawText(g, "上次运行", host.FontSmall, new Rectangle(innerX, y + 8, 56, 20), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                string badge = lastRun.Ok ? "已完成" : "未完成";
                Color bc = lastRun.Ok ? p.Ok : p.Danger;
                int bw = TextRenderer.MeasureText(badge, host.FontSmall, new Size(200, 20), TextFormatFlags.NoPadding).Width + 14;
                RectangleF br = new RectangleF(innerX + 58, y + 10, bw, 18);
                HudDraw.FillRound(g, br, 9, Color.FromArgb(26, bc));
                TextRenderer.DrawText(g, badge, host.FontSmall, new Rectangle((int)br.X, (int)br.Y, (int)br.Width, (int)br.Height), bc, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                string metrics = lastRun.Turns + " 轮 · " + lastRun.Tools + " 次工具调用 · " + (lastRun.Ms / 1000.0).ToString("0.0") + " 秒";
                TextRenderer.DrawText(g, metrics, host.FontSmall, new Rectangle((int)br.Right + 8, y + 8, Math.Max(10, innerW - (int)br.Width - 8 - 78), 20), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
                TextRenderer.DrawText(g, lastRun.Ended ?? "", host.FontSmall, new Rectangle(innerX + innerW - 76, y + 8, 76, 20), p.Dim, TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                string pv = lastRun.Preview ?? "";
                if (pv.Length > 0) TextRenderer.DrawText(g, pv, host.FontSmall, new Rectangle(innerX, y + 29, innerW, 18), p.Dim, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
                AddHit(runCard, "traces", "查看运行轨迹（%LOCALAPPDATA%\\OpenSkydive\\traces）");
            }
            else
            {
                TextRenderer.DrawText(g, "上次运行", host.FontSmall, new Rectangle(innerX, y + 8, 56, 20), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                TextRenderer.DrawText(g, "暂无记录 · 在下方输入指令开始第一项任务", host.FontSmall, new Rectangle(innerX + 58, y + 8, innerW - 58, 20), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            }
            y += runH + 8;

            List<Chip> updates = new List<Chip>();
            updates.Add(MakeChip("多光标协作", p.Accent, "", "多步骤执行时每个子步骤一个彩色光标与名字胶囊，跟随鼠标移动并显示点击波纹。可用概览「多光标」chip 或 设置 → 通用 开关（默认开启）"));
            updates.Add(MakeChip("小截图", p.Accent, "", "工具步骤可附带小截图，便于在时间线里对照结果"));
            updates.Add(MakeChip("结果自检", p.Accent, "", "verify 自检：结果与请求不一致会退回继续处理，并在卡片中显示原因"));
            updates.Add(MakeChip("外部任务审批", p.Accent, "", "外部任务需要操作本机时弹出允许 / 拒绝卡片，可在 HUD 直接审批"));
            updates.Add(MakeChip("本地语音模型", p.Accent, "", "x-asr-zh-en 等本地模型：安装 / 切换 / 实时拼音预览，HUD 启动时后台预热"));
            updates.Add(MakeChip("微信未读角标", p.Accent, "", "微信本地只读：标题栏绿色角标显示待处理数量，SSE 实时更新"));
            updates.Add(MakeChip("并发队列", p.Accent, "", "标题栏与概览显示并发运行 / 排队等待的任务数"));
            updates.Add(MakeChip("后台转前台续跑", p.Accent, "", "后台模式遇到必须前台的步骤时，询问是否切换前台并自动继续刚才的任务"));
            updates.Add(MakeChip("运行轨迹", p.Accent, "", "托盘与概览入口可打开 %LOCALAPPDATA%\\OpenSkydive\\traces 查看运行轨迹"));
            int upFlowH = chipsOpen ? (6 + FlowHeight(updates, innerW)) : 0;
            int upH = 8 + 24 + upFlowH + 8;
            RectangleF upCard = new RectangleF(cardX, y, cardW, upH);
            HudDraw.FillRound(g, upCard, 14, p.Card);
            HudDraw.StrokeRound(g, upCard, 14, p.Line, 1f);
            HudDraw.DrawIcon(g, "spark", new RectangleF(innerX, y + 14, 13, 13), p.Accent);
            string uh = "今日更新 · " + updates.Count + " 项新功能" + (chipsOpen ? "" : "（已收起）");
            TextRenderer.DrawText(g, uh, host.FontBold, new Rectangle(innerX + 18, y + 8, Math.Max(40, innerW - 80), 24), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            TextRenderer.DrawText(g, chipsOpen ? "收起 ▴" : "展开 ▾", host.FontSmall, new Rectangle(innerX + innerW - 62, y + 8, 62, 24), p.Accent, TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            AddHit(new RectangleF(innerX, y + 6, innerW, 26), "chips", "点击展开 / 收起今日更新功能");
            if (chipsOpen) DrawFlow(g, updates, innerX, y + 8 + 24 + 6, innerW);
            y += upH + 8;

            string[][] defs = new string[][] {
                new string[] { "设置", "settings", "打开设置（模型 / 语音 / 通用）" },
                new string[] { "模型", "model", "管理模型与切换当前大模型" },
                new string[] { "语音模型", "voice", "设置 → 语音：模型列表、安装 / 删除 / 切换引擎" },
                new string[] { "运行轨迹", "traces", "打开 %LOCALAPPDATA%\\OpenSkydive\\traces" },
                new string[] { "打开 app-win", "appwin", "打开 WinUI 3 桌面壳 app-win\\build\\OpenSkydive.exe" },
                new string[] { "账户登录", "account", "登录 / 查看 MarsDataAI 账户" },
                new string[] { "技能目录", "skills", "打开 skills\\ 目录（历史任务 / 技能）" }
            };
            int bx = innerX, by = y;
            foreach (string[] d in defs)
            {
                int bw = TextRenderer.MeasureText(d[0], host.FontSmall, new Size(400, 22), TextFormatFlags.NoPadding).Width + 24;
                if (bx > innerX && bx + bw > innerX + innerW) { bx = innerX; by += 30 + 6; }
                RectangleF br = new RectangleF(bx, by, bw, 30);
                bool hov = hoverKey == d[1] + "|" + bx + "|" + by;
                HudDraw.FillRound(g, br, 10, hov ? Color.FromArgb(30, p.Accent) : p.Card);
                HudDraw.StrokeRound(g, br, 10, hov ? p.Accent : p.Line, 1f);
                TextRenderer.DrawText(g, d[0], host.FontSmall, new Rectangle(bx, by, bw, 30), hov ? p.Accent : p.Text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                AddHit(br, d[1], d[2]);
                bx += bw + 6;
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            Hit found = null;
            foreach (Hit h in hits) { if (h.Rect.Contains(e.X, e.Y)) { found = h; break; } }
            string key = found != null ? HitKey(found) : "";
            if (key != hoverKey) { hoverKey = key; Invalidate(); }
            Cursor = (found != null && found.Action.Length > 0) ? Cursors.Hand : Cursors.Default;
            string tipText = found != null && found.Tip.Length > 0 ? found.Tip : "空闲概览 · 输入指令即可开始任务";
            if (tipText != currentTip) { currentTip = tipText; host.Tip.SetToolTip(this, tipText); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (hoverKey.Length > 0) { hoverKey = ""; Invalidate(); }
            Cursor = Cursors.Default;
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            if (e.Button != MouseButtons.Left) return;
            foreach (Hit h in hits)
            {
                if (!h.Rect.Contains(e.X, e.Y)) continue;
                if (h.Action.Length == 0) return;
                if (h.Action == "chips") { chipsOpen = !chipsOpen; hoverKey = ""; Invalidate(); }
                else host.RunIdleAction(h.Action);
                return;
            }
            MainForm.Log("idle overview click miss at " + e.X + "," + e.Y);
        }
    }
}
