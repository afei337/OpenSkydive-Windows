using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    public class HudForm : Form
    {
        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);

        private readonly MainForm owner;
        private readonly ToolTip tip = new ToolTip();
        private bool light;
        private string effortMode = "refined";
        private bool running, allowClose;
        private string statusText = "就绪";
        private Color statusColor = Color.Gray;
        private string currentRunId = "", selectedProvider = "";
        private int round, failLimit = 3, failCount, thoughtChars, runStartTick;
        private string lastFailureExplain = "";
        private HudItem answerItem, activeThink;
        private HudItem verifyItem;
        private int wechatPending, wechatNew;
        private string wechatTip = "";
        private string lanesText = "";
        private Panel approvalBar;
        private Label approvalText;
        private string approvalRunId = "", approvalId = "";
        private bool backgroundBlockedHint;
        private readonly List<Dictionary<string, object>> providers = new List<Dictionary<string, object>>();

        private Panel header;
        private HudTimeline timeline;
        private HudIdleOverview idleOverview;
        private Label modelLabel, reasonLabel, footDot, footStatus, footRight;
        private HudModelButton modelBtn;
        private readonly HudModeButton[] modeBtns = new HudModeButton[3];
        private HudFailChip failChip;
        private HudRunModeSwitch runModeSwitch;
        private bool backgroundMode;
        private Panel composer;
        private TextBox input;
        private HudIconButton themeBtn, settingsBtn, minBtn, closeBtn, micBtn;
        private HudActionButton actionBtn;
        private ContextMenuStrip modelMenu;
        private readonly System.Windows.Forms.Timer tickTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer hideTimer = new System.Windows.Forms.Timer();

        private static readonly string[] ModeKeys = new string[] { "refined", "precise", "fast" };
        private static readonly string[] ModeEfforts = new string[] { "high", "low", "none" };
        private static readonly string[] ModeNames = new string[] { "精致模式", "精确模式", "快速简易" };
        private static readonly string[] ModeIcons = new string[] { "spark", "target", "bolt" };
        private static readonly string[] ModeTips = new string[] {
            "精致模式：更充分地构思与细节，画图/复杂任务效果更好，耗时较长（reasoning_effort=high）",
            "精确模式：按明确步骤精确执行，速度与质量均衡（reasoning_effort=low）",
            "快速简易：跳过深度思考，响应最快，适合简单任务（reasoning_effort=none）"
        };

        public HudPalette P { get { return light ? HudPalette.Light : HudPalette.Dark; } }
        public ToolTip Tip { get { return tip; } }
        public Font FontBold { get; private set; }
        public Font FontBody { get; private set; }
        public Font FontSmall { get; private set; }
        public Font FontMono { get; private set; }
        private Font FontBrand, FontSub;

        public string SelectedEffort
        {
            get
            {
                for (int i = 0; i < ModeKeys.Length; i++) if (ModeKeys[i] == effortMode) return ModeEfforts[i];
                return "high";
            }
        }
        public string SelectedProvider { get { return selectedProvider; } }
        public bool IsRunning { get { return running; } }
        public string ModelName { get { return modelBtn != null ? modelBtn.ModelName : ""; } }
        public string ModelProvider { get { return selectedProvider ?? ""; } }
        public bool MultiCursorEnabled { get { return owner.MultiCursorEnabled; } }
        public string ReasoningName
        {
            get
            {
                for (int i = 0; i < ModeKeys.Length; i++) if (ModeKeys[i] == effortMode) return ModeNames[i];
                return ModeNames[0];
            }
        }

        public HudForm(MainForm main)
        {
            owner = main;
            ShellConfig sc = owner.GetShellConfig();
            light = !string.Equals(sc.HudTheme, "dark", StringComparison.OrdinalIgnoreCase);
            if (sc.HudReasoning == "precise" || sc.HudReasoning == "fast") effortMode = sc.HudReasoning;
            backgroundMode = sc.HudBackgroundMode;

            FontBold = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold);
            FontBody = new Font("Microsoft YaHei UI", 8.8F);
            FontSmall = new Font("Microsoft YaHei UI", 8F);
            FontMono = new Font("Consolas", 8F);
            FontBrand = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Bold);
            FontSub = new Font("Microsoft YaHei UI", 7.5F);

            Text = "OpenSkydive";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = true; // minimizing puts the HUD on the taskbar
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(640, 604);
            DoubleBuffered = true;
            BackColor = P.Bg;
            Icon = HudDraw.LoadAppIcon();
            tip.AutoPopDelay = 9000; tip.InitialDelay = 320; tip.ReshowDelay = 80; tip.ShowAlways = true;

            header = new Panel();
            header.Location = new Point(0, 0); header.Size = new Size(640, 60); header.BackColor = P.Bg;
            header.Cursor = Cursors.SizeAll;
            header.Paint += new PaintEventHandler(Header_Paint);
            header.MouseDown += new MouseEventHandler(Header_MouseDown);
            Controls.Add(header);

            themeBtn = new HudIconButton(this, light ? "sun" : "moon", "切换深色 / 浅色主题");
            themeBtn.Location = new Point(490, 14);
            themeBtn.Click += new EventHandler(delegate { ToggleTheme(); });
            header.Controls.Add(themeBtn);

            settingsBtn = new HudIconButton(this, "settings", "设置：模型、语音、快捷键、失败上限");
            settingsBtn.Location = new Point(526, 14);
            settingsBtn.Click += new EventHandler(delegate { owner.ShowSettings(); });
            header.Controls.Add(settingsBtn);

            minBtn = new HudIconButton(this, "min", "最小化到任务栏");
            minBtn.Location = new Point(562, 14);
            minBtn.Click += new EventHandler(delegate { WindowState = FormWindowState.Minimized; });
            header.Controls.Add(minBtn);

            closeBtn = new HudIconButton(this, "x", "关闭窗口（隐藏 HUD，可从托盘或快捷键重新打开）");
            closeBtn.Location = new Point(598, 14);
            closeBtn.Click += new EventHandler(delegate { HideHud(); });
            header.Controls.Add(closeBtn);

            timeline = new HudTimeline(this);
            timeline.Location = new Point(14, 60); timeline.Size = new Size(612, 354);
            timeline.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            Controls.Add(timeline);

            idleOverview = new HudIdleOverview(this);
            idleOverview.Location = timeline.Location; idleOverview.Size = timeline.Size;
            idleOverview.Anchor = timeline.Anchor;
            idleOverview.Visible = false;
            Controls.Add(idleOverview);

            modelLabel = MakeLabel("模型", 18, 424, 46, 38);
            modelBtn = new HudModelButton(this);
            modelBtn.Location = new Point(68, 424); modelBtn.Size = new Size(554, 38);
            modelBtn.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            modelBtn.Click += new EventHandler(delegate { ShowModelMenu(); });
            Controls.Add(modelBtn);

            reasonLabel = MakeLabel("推理", 18, 470, 46, 32);
            for (int i = 0; i < 3; i++)
            {
                HudModeButton b = new HudModeButton(this, ModeIcons[i], ModeNames[i], ModeTips[i]);
                b.Location = new Point(68 + i * 104, 470);
                b.Size = new Size(100, 32);
                int idx = i;
                b.Click += new EventHandler(delegate { SelectMode(idx); });
                Controls.Add(b);
                modeBtns[i] = b;
            }
            failChip = new HudFailChip(this);
            failChip.Location = new Point(506, 471); failChip.Size = new Size(120, 30);
            failChip.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            failChip.Click += new EventHandler(delegate { owner.ShowSettingsTab(2); });
            Controls.Add(failChip);
            failChip.Visible = false; // the failure limit is configured in Settings; no chip in the HUD

            runModeSwitch = new HudRunModeSwitch(this, "点击切换前台运行 / 后台运行。后台运行时不会移动鼠标或抢占键盘输入（绘制等前台操作会禁用），下一次任务生效。");
            runModeSwitch.Location = new Point(506, 471); runModeSwitch.Size = new Size(120, 30);
            runModeSwitch.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            runModeSwitch.Background = backgroundMode;
            runModeSwitch.Click += new EventHandler(delegate { ToggleBackgroundMode(); });
            Controls.Add(runModeSwitch);

            composer = new Panel();
            composer.Location = new Point(14, 508); composer.Size = new Size(612, 58); composer.BackColor = P.Bg;
            composer.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            composer.Paint += new PaintEventHandler(Composer_Paint);
            Controls.Add(composer);

            input = new TextBox();
            input.BorderStyle = BorderStyle.None;
            input.BackColor = P.InputBg; input.ForeColor = P.Text;
            input.Font = new Font("Microsoft YaHei UI", 10F);
            input.Location = new Point(14, 16); input.Size = new Size(442, 28);
            input.KeyDown += new KeyEventHandler(Input_KeyDown);
            composer.Controls.Add(input);

            micBtn = new HudIconButton(this, "mic", "语音输入 (" + sc.VoiceHotkey + ")");
            micBtn.Location = new Point(464, 11); micBtn.Size = new Size(38, 36);
            micBtn.Click += new EventHandler(delegate { owner.ToggleVoice(); });
            composer.Controls.Add(micBtn);

            actionBtn = new HudActionButton(this);
            actionBtn.Location = new Point(510, 11); actionBtn.Size = new Size(86, 36);
            actionBtn.Click += new EventHandler(delegate { if (running) owner.StopRun(); else SendFromInput(); });
            composer.Controls.Add(actionBtn);

            footDot = MakeLabel("●", 18, 570, 14, 22);
            footStatus = MakeLabel("就绪", 34, 570, 420, 22);
            footRight = MakeLabel("工具失败 0 / 3", 420, 570, 204, 22);
            footRight.TextAlign = ContentAlignment.MiddleRight;
            footStatus.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;
            footRight.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
            footDot.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;

            approvalBar = new Panel();
            approvalBar.Location = new Point(18, 340); approvalBar.Size = new Size(604, 66);
            approvalBar.BackColor = P.PanelStrong; approvalBar.Visible = false;
            approvalText = new Label();
            approvalText.Location = new Point(12, 8); approvalText.Size = new Size(406, 50);
            approvalText.Font = FontSmall; approvalText.ForeColor = P.Text; approvalText.BackColor = Color.Transparent;
            approvalBar.Controls.Add(approvalText);
            Button allowBtn = new Button(); allowBtn.Text = "允许"; allowBtn.Location = new Point(430, 18); allowBtn.Size = new Size(72, 30);
            allowBtn.Click += new EventHandler(delegate { AnswerApproval(true); });
            Button denyBtn = new Button(); denyBtn.Text = "拒绝"; denyBtn.Location = new Point(510, 18); denyBtn.Size = new Size(72, 30);
            denyBtn.Click += new EventHandler(delegate { AnswerApproval(false); });
            approvalBar.Controls.Add(allowBtn); approvalBar.Controls.Add(denyBtn);
            Controls.Add(approvalBar);

            tickTimer.Interval = 250;
            tickTimer.Tick += new EventHandler(TickTimer_Tick);
            hideTimer.Tick += new EventHandler(HideTimer_Tick);

            FormClosing += new FormClosingEventHandler(delegate(object s, FormClosingEventArgs e) { if (!allowClose) { e.Cancel = true; Hide(); } });
            Resize += new EventHandler(delegate { UpdateRegion(); if (running) owner.UpdateRunBadge(statusText); });
            SizeChanged += new EventHandler(delegate { UpdateRegion(); });
            HandleCreated += new EventHandler(delegate { try { SendMessage(input.Handle, 0x1501, (IntPtr)1, "输入指令，Enter 发送…"); } catch { } });

            UpdateRegion();
            ApplyModeSelection();
            RefreshModels();
            RefreshFailLimit();
            SetRunning(false);
            ApplyTheme();
            HookWheel(this);
        }

        private void HookWheel(Control c)
        {
            c.MouseWheel += new MouseEventHandler(delegate(object s, MouseEventArgs e) { timeline.WheelBy(e.Delta); });
            foreach (Control ch in c.Controls) HookWheel(ch);
        }

        private Label MakeLabel(string text, int x, int y, int w, int h)
        {
            Label l = new Label();
            l.Text = text; l.AutoSize = false; l.Location = new Point(x, y); l.Size = new Size(w, h);
            l.BackColor = P.Bg; l.ForeColor = P.Muted; l.Font = FontSmall;
            l.TextAlign = ContentAlignment.MiddleLeft;
            l.MouseDown += new MouseEventHandler(Header_MouseDown);
            Controls.Add(l);
            return l;
        }

        private void UpdateRegion()
        {
            if (Width <= 0 || Height <= 0) return;
            try { using (GraphicsPath p = HudDraw.RoundRect(new RectangleF(0, 0, Width, Height), 20)) Region = new Region(p); } catch { }
        }

        private void Header_MouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            try { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); } catch { }
        }

        private void Header_Paint(object sender, PaintEventArgs e)
        {
            HudPalette p = P;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            HudDraw.DrawLogo(g, new RectangleF(18, 12, 36, 36));
            TextRenderer.DrawText(g, "OpenSkydive", FontBrand, new Rectangle(62, 9, 190, 22), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            string subtitle = "Windows · 桌面代理" + (lanesText.Length > 0 ? " · " + lanesText : "");
            TextRenderer.DrawText(g, subtitle, FontSub, new Rectangle(62, 31, 204, 16), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            Size sz = TextRenderer.MeasureText(statusText, FontSmall, new Size(400, 20), TextFormatFlags.NoPadding);
            int sx = 482 - sz.Width - 12;
            if (sx < 220) sx = 220;
            using (SolidBrush b = new SolidBrush(statusColor))
                g.FillEllipse(b, sx, 26, 7, 7);
            TextRenderer.DrawText(g, statusText, FontSmall, new Rectangle(sx + 12, 14, 220, 32), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            int wechatCount = wechatPending > 0 ? wechatPending : wechatNew;
            if (wechatCount > 0)
            {
                string wtxt = "微信 " + wechatCount;
                Size wsz = TextRenderer.MeasureText(wtxt, FontSmall, new Size(200, 20), TextFormatFlags.NoPadding);
                Rectangle wb = new Rectangle(268, 17, wsz.Width + 14, 22);
                HudDraw.FillRound(g, new RectangleF(wb.X, wb.Y, wb.Width, wb.Height), 9f, Color.FromArgb(34, p.Ok));
                TextRenderer.DrawText(g, wtxt, FontSmall, new Rectangle(wb.X + 7, wb.Y, wsz.Width + 2, wb.Height), p.Ok, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
            using (Pen pen = new Pen(p.Line, 1f)) g.DrawLine(pen, 14, 59, Width - 14, 59);
        }

        private void Composer_Paint(object sender, PaintEventArgs e)
        {
            HudPalette p = P;
            RectangleF r = new RectangleF(0.5f, 0.5f, composer.Width - 1, composer.Height - 1);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            HudDraw.FillRound(e.Graphics, r, 14, p.InputBg);
            HudDraw.StrokeRound(e.Graphics, r, 14, p.Line, 1f);
        }

        private void Input_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                SendFromInput();
            }
            else if (e.KeyCode == Keys.Escape)
            {
                e.SuppressKeyPress = true;
                HideHud();
            }
        }

        private void SendFromInput()
        {
            string text = input.Text.Trim();
            if (text.Length == 0) return;
            input.Clear();
            owner.SendInstruction(text);
        }

        public void InsertDictation(string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return;
            if (input.TextLength > 0 && !input.Text.EndsWith(" ")) input.AppendText(" ");
            input.AppendText(text.Trim());
            input.Focus(); input.SelectionStart = input.TextLength;
        }

        private string dictBase = "";
        private bool dictPreview;

        public void ShowDictationPreview(string text)
        {
            if (!dictPreview) { dictBase = input.Text; dictPreview = true; }
            string t = (text ?? "").Trim();
            string sep = dictBase.Length > 0 && !dictBase.EndsWith(" ") && t.Length > 0 ? " " : "";
            input.Text = dictBase + (t.Length > 0 ? sep + t : "");
            input.SelectionStart = input.TextLength;
        }

        public void CompleteDictation(string text)
        {
            if (!dictPreview) dictBase = input.Text;
            ShowDictationPreview(text);
            dictPreview = false;
            dictBase = "";
            input.Focus();
            input.SelectionStart = input.TextLength;
        }

        public void SetVoiceListening(bool listening)
        {
            micBtn.Active = listening;
            if (!listening) micBtn.Level = 0f;
            micBtn.Invalidate();
        }

        public void SetLanes(string text)
        {
            text = text ?? "";
            if (lanesText == text) return;
            lanesText = text;
            header.Invalidate();
        }

        public void ShowApproval(string runId, string id, string name, string app, string target)
        {
            approvalRunId = runId ?? "";
            approvalId = id ?? "";
            string what = (app ?? "") + (name != null && name.Length > 0 ? " · " + name : "") + (target != null && target.Length > 0 ? " · " + target : "");
            approvalText.Text = "外部任务请求：" + what + "\n允许这一步在本机执行吗？";
            approvalBar.Visible = true;
            approvalBar.BringToFront();
            AddNotice("等待确认：" + what);
        }

        private void AnswerApproval(bool allow)
        {
            if (approvalId.Length == 0) return;
            Dictionary<string, object> body = new Dictionary<string, object>();
            body["run_id"] = approvalRunId;
            body["approval_id"] = approvalId;
            body["allow"] = allow;
            body["reason"] = allow ? "approved in HUD" : "declined in HUD";
            try { owner.PostJson("/agent/task/approve", new JavaScriptSerializer().Serialize(body)); } catch { }
            approvalId = ""; approvalRunId = "";
            approvalBar.Visible = false;
            AddNotice(allow ? "已允许该步骤" : "已拒绝该步骤");
        }

        public void SetVoiceLevel(double level)
        {
            micBtn.Level = (float)Math.Max(0.0, Math.Min(1.0, level));
            micBtn.Invalidate();
        }

        public void SetWechatBadge(int pending, int newCount, string tipText)
        {
            wechatPending = Math.Max(0, pending);
            wechatNew = Math.Max(0, newCount);
            wechatTip = tipText ?? "";
            if (idleOverview != null) idleOverview.SetWechat(wechatPending);
            try { tip.SetToolTip(header, wechatTip.Length > 0 ? wechatTip : "微信本地读者（只读）"); } catch { }
            header.Invalidate();
        }

        public void SetVoiceStatus(string status)
        {
            try { tip.SetToolTip(micBtn, "语音输入 (" + owner.GetShellConfig().VoiceHotkey + ")" + (string.IsNullOrEmpty(status) ? "" : "\n" + status)); } catch { }
        }

        private void ToggleTheme()
        {
            light = !light;
            ShellConfig sc = owner.GetShellConfig();
            sc.HudTheme = light ? "light" : "dark";
            sc.Save();
            ApplyTheme();
        }

        private void ApplyTheme()
        {
            HudPalette p = P;
            if (statusText == "出错") statusColor = p.Danger;
            else if (statusText == "就绪" || statusText == "已完成" || statusText == "已停止") statusColor = p.Ok;
            else statusColor = p.Warn;
            BackColor = p.Bg;
            header.BackColor = p.Bg;
            timeline.BackColor = p.Bg;
            composer.BackColor = p.Bg;
            input.BackColor = p.InputBg; input.ForeColor = p.Text;
            modelLabel.BackColor = p.Bg; reasonLabel.BackColor = p.Bg;
            modelLabel.ForeColor = p.Muted; reasonLabel.ForeColor = p.Muted;
            footDot.BackColor = p.Bg; footStatus.BackColor = p.Bg; footRight.BackColor = p.Bg;
            footDot.ForeColor = statusColor; footStatus.ForeColor = p.Muted; footRight.ForeColor = p.Dim;
            if (approvalBar != null) { approvalBar.BackColor = p.PanelStrong; approvalText.ForeColor = p.Text; }
            themeBtn.SetIcon(light ? "sun" : "moon");
            runModeSwitch.Invalidate();
            Invalidate(true);
            timeline.RefreshView();
            if (idleOverview != null) idleOverview.RefreshUi();
        }

        private void ApplyModeSelection()
        {
            for (int i = 0; i < modeBtns.Length; i++) modeBtns[i].Selected = (ModeKeys[i] == effortMode);
            for (int i = 0; i < modeBtns.Length; i++) modeBtns[i].Invalidate();
            if (idleOverview != null) idleOverview.Invalidate();
        }

        public void SelectModeByKey(string key)
        {
            if (key != "precise" && key != "fast") key = "refined";
            effortMode = key;
            ShellConfig sc = owner.GetShellConfig();
            sc.HudReasoning = key;
            sc.Save();
            ApplyModeSelection();
        }

        private void SelectMode(int index)
        {
            SelectModeByKey(ModeKeys[index]);
        }

        public bool BackgroundMode { get { return backgroundMode; } }

        private void ToggleBackgroundMode()
        {
            backgroundMode = !backgroundMode;
            ShellConfig sc = owner.GetShellConfig();
            sc.HudBackgroundMode = backgroundMode;
            sc.Save();
            runModeSwitch.Background = backgroundMode;
            if (idleOverview != null) idleOverview.Invalidate();
            MainForm.Log("background mode=" + backgroundMode);
        }

        private static bool IsBackgroundBlockedText(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            if (!Regex.IsMatch(text, "后台|background", RegexOptions.IgnoreCase)) return false;
            return Regex.IsMatch(text, "前台|foreground|needs-focus|切换|无法|不能|只能读取|限制|blocked|cannot|unable", RegexOptions.IgnoreCase);
        }

        // User accepted the "switch to foreground and continue" dialog: flip the mode on, persist it,
        // and let MainForm send the continuation instruction.
        public void SwitchToForegroundAndContinue()
        {
            backgroundMode = false;
            ShellConfig sc = owner.GetShellConfig();
            sc.HudBackgroundMode = false;
            sc.Save();
            runModeSwitch.Background = false;
            runModeSwitch.Invalidate();
            if (idleOverview != null) idleOverview.Invalidate();
            MainForm.Log("background mode=false (switched for foreground continuation)");
            owner.ContinueInForeground();
        }

        private static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }
        private static int Num(Dictionary<string, object> d, string k)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v) && v != null) { try { return Convert.ToInt32(v); } catch { } }
            return 0;
        }
        private static bool Bool(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v is bool && (bool)v;
        }
        private static string Clip(string s, int n)
        {
            s = (s ?? "").Trim();
            return s.Length <= n ? s : s.Substring(0, n) + "…";
        }

        public void RefreshModels()
        {
            providers.Clear();
            selectedProvider = "";
            Dictionary<string, object> cfg = owner.LoadServiceConfig();
            object po;
            if (cfg.TryGetValue("providers", out po) && po is IList)
            {
                foreach (object o in (IList)po)
                {
                    Dictionary<string, object> d = o as Dictionary<string, object>;
                    if (d != null) providers.Add(d);
                }
            }
            string cur = Str(cfg, "provider");
            if (cur.Length == 0)
            {
                object ao;
                if (cfg.TryGetValue("agent", out ao) && ao is Dictionary<string, object>) cur = Str((Dictionary<string, object>)ao, "provider");
            }
            Dictionary<string, object> pick = null;
            foreach (Dictionary<string, object> d in providers)
                if (Str(d, "name") == cur) pick = d;
            if (pick == null && providers.Count > 0) pick = providers[0];
            if (pick != null)
            {
                selectedProvider = Str(pick, "name");
                string model = Str(pick, "model");
                modelBtn.SetModel(model.Length > 0 ? model : selectedProvider, selectedProvider);
            }
            else modelBtn.SetModel("未配置模型", "");
            if (idleOverview != null) idleOverview.Invalidate();
        }

        private void ShowModelMenu()
        {
            if (modelMenu != null) modelMenu.Dispose();
            modelMenu = new ContextMenuStrip();
            foreach (Dictionary<string, object> d in providers)
            {
                string name = Str(d, "name");
                string model = Str(d, "model");
                string label = (model.Length > 0 ? model : name) + "  ·  " + name;
                ToolStripMenuItem mi = new ToolStripMenuItem(label);
                mi.Checked = (name == selectedProvider);
                string captured = name;
                mi.Click += new EventHandler(delegate { SelectProvider(captured); });
                modelMenu.Items.Add(mi);
            }
            modelMenu.Items.Add(new ToolStripSeparator());
            ToolStripMenuItem manage = new ToolStripMenuItem("管理模型 / 添加新模型…");
            manage.Click += new EventHandler(delegate { owner.ShowModelManager(); RefreshModels(); });
            modelMenu.Items.Add(manage);
            modelMenu.Show(modelBtn, new Point(0, modelBtn.Height));
        }

        private void SelectProvider(string name)
        {
            Dictionary<string, object> cfg = owner.LoadServiceConfig();
            cfg["provider"] = name;
            object ao;
            Dictionary<string, object> agent = null;
            if (cfg.TryGetValue("agent", out ao)) agent = ao as Dictionary<string, object>;
            if (agent == null) { agent = new Dictionary<string, object>(); cfg["agent"] = agent; }
            agent["provider"] = name;
            string error;
            if (!owner.SaveServiceConfig(cfg, out error))
            {
                MessageBox.Show(this, "保存模型选择失败: " + error, "OpenSkydive", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            selectedProvider = name;
            RefreshModels();
            ThreadPool.QueueUserWorkItem(delegate { try { owner.PostJson("/config/reload", "{}"); } catch { } });
        }

        public void RefreshFailLimit()
        {
            failLimit = 3;
            Dictionary<string, object> cfg = owner.LoadServiceConfig();
            object ao;
            if (cfg.TryGetValue("agent", out ao) && ao is Dictionary<string, object>)
            {
                object v;
                if (((Dictionary<string, object>)ao).TryGetValue("failLimit", out v) && v != null)
                { try { failLimit = Math.Min(20, Math.Max(1, Convert.ToInt32(v))); } catch { } }
            }
            failChip.SetLimit(failLimit);
            footRight.Text = "工具失败 " + failCount + " / " + failLimit;
        }

        private void SetRunning(bool run)
        {
            running = run;
            actionBtn.SetStopping(run);
            SyncIdleOverview();
        }

        // The idle overview and the timeline share the same rectangle: show the overview only
        // while there is no conversation and no run in progress.
        public void SyncIdleOverview()
        {
            if (idleOverview == null || timeline == null) return;
            bool show = !running && timeline.Items.Count == 0;
            timeline.Visible = !show;
            idleOverview.Visible = show;
            if (show) idleOverview.BringToFront();
            if (show) idleOverview.Invalidate();
        }

        public void SetHealthOverview(bool ok, string version, bool lanesKnown, int runningLanes, int waitingLanes)
        {
            if (idleOverview != null) idleOverview.SetHealth(ok, version, lanesKnown, runningLanes, waitingLanes);
        }

        public void RefreshOverview()
        {
            if (idleOverview != null) idleOverview.Invalidate();
        }

        public void SetAccountOverview(bool signedIn, string email, string plan, string credits)
        {
            if (idleOverview != null) idleOverview.SetAccount(signedIn, email, plan, credits);
        }

        public void SetVoiceOverview(string modelId, bool ready, string stateText)
        {
            if (idleOverview != null) idleOverview.SetVoice(modelId, ready, stateText);
        }

        public void RunIdleAction(string action)
        {
            MainForm.Log("idle action: " + action);
            if (action == "settings") owner.ShowSettings();
            else if (action == "model") owner.ShowModelManager();
            else if (action == "voice") owner.ShowSettingsTab(3);
            else if (action == "traces") owner.OpenTraces();
            else if (action == "appwin") owner.OpenAppWin();
            else if (action == "account") owner.AccountLogin();
            else if (action == "skills") owner.OpenSkills();
            else if (action == "multicursor") owner.SetMultiCursor(!owner.MultiCursorEnabled);
            if (idleOverview != null) idleOverview.Invalidate();
        }

        public void BeginTask(string instruction)
        {
            hideTimer.Stop();
            SetRunning(true);
            round = 0; failCount = 0; thoughtChars = 0;
            lastFailureExplain = "";
            answerItem = null; activeThink = null;
            runStartTick = Environment.TickCount;
            timeline.Items.Clear();
            verifyItem = null;
            backgroundBlockedHint = false;
            HudItem u = new HudItem(); u.Kind = HudItemKind.User; u.Text = instruction;
            timeline.AddItem(u, true);
            statusText = "准备中"; statusColor = P.Warn;
            footDot.ForeColor = statusColor;
            footStatus.Text = "准备中…";
            footRight.Text = "工具失败 " + failCount + " / " + failLimit;
            tickTimer.Start();
            header.Invalidate();
            ShowHud();
        }

        public void ShowError(string text)
        {
            if (running) FinishRun(false, text, Math.Max(round, 1), 0, Math.Max(0, Environment.TickCount - runStartTick));
            else
            {
                HudItem n = new HudItem(); n.Kind = HudItemKind.Notice; n.Text = text;
                timeline.AddItem(n, true);
                ShowHud();
            }
        }

        // Legacy helpers kept for older call sites.
        public void SetStatus(string text) { statusText = text; header.Invalidate(); }
        public void SetDetail(string text) { }
        public void Append(string text) { }
        public void AppendLine(string text) { if (!string.IsNullOrEmpty(text)) { HudItem n = new HudItem(); n.Kind = HudItemKind.Notice; n.Text = text; timeline.AddItem(n, true); } }

        public void ShowHud()
        {
            try
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                if (!Visible)
                {
                    Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
                    Left = area.Right - Width - 18;
                    Top = area.Bottom - Height - 18;
                    Show();
                }
                owner.UpdateRunBadge(statusText);
            }
            catch { }
        }

        public void ShowAndFocus()
        {
            ShowHud();
            try { Activate(); BringToFront(); input.Focus(); input.SelectAll(); } catch { }
        }

        public void HideHud()
        {
            hideTimer.Stop();
            Hide();
            if (running) owner.UpdateRunBadge(statusText);
        }

        public void ScheduleAutoHide()
        {
            hideTimer.Stop();
            hideTimer.Interval = Math.Max(5, owner.GetShellConfig().HudAutoHideSeconds) * 1000;
            hideTimer.Start();
        }

        public void ForceClose() { allowClose = true; Close(); }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00000008; // topmost; no tool-window style so minimize shows a taskbar button
                return cp;
            }
        }

        private void HideTimer_Tick(object sender, EventArgs e)
        {
            hideTimer.Stop();
            if (running) return;
            if (ContainsFocus) { hideTimer.Start(); return; }
            Hide();
        }

        private void TickTimer_Tick(object sender, EventArgs e)
        {
            if (!running) return;
            int elapsed = Math.Max(0, Environment.TickCount - runStartTick) / 1000;
            if (activeThink != null)
            {
                int ts = Math.Max(0, Environment.TickCount - activeThink.StartTick) / 1000;
                activeThink.Tokens = (int)(thoughtChars / 3.4);
                activeThink.Meta = "已思考 " + ts + "s · ≈ " + activeThink.Tokens + " tokens";
            }
            footStatus.Text = "运行中 · 第 " + Math.Max(1, round) + " 轮 · " + (elapsed / 60).ToString("00") + ":" + (elapsed % 60).ToString("00");
            timeline.Invalidate();
            header.Invalidate();
        }

        private string ArgSummary(string name, Dictionary<string, object> args)
        {
            if (args == null) return "";
            if (name == "search_apps") return "winget · " + Str(args, "query");
            if (name == "install_app") return "winget · " + Str(args, "package");
            string app = Str(args, "app");
            string extra = "";
            if (name == "draw" && args.ContainsKey("lines"))
            {
                try
                {
                    IList lines = args["lines"] as IList;
                    if (lines != null)
                    {
                        int segs = 0;
                        foreach (object o in lines) { IList pts = o as IList; if (pts != null && pts.Count > 1) segs += pts.Count - 1; }
                        extra = " · " + lines.Count + " 条折线 / " + segs + " 段";
                    }
                }
                catch { }
            }
            else if (name == "observe" && Bool(args, "screenshot")) extra = " · screenshot";
            else if (name == "press_key") { string k = Str(args, "key"); if (k.Length > 0) extra = " · " + k; }
            else if (name == "wait_for")
            {
                string c = Str(args, "contains");
                if (c.Length == 0) c = Str(args, "gone");
                if (c.Length == 0) c = Str(args, "question");
                if (c.Length > 0) extra = " · 等待「" + c + "」";
            }
            else if (name == "click")
            {
                object el;
                if (args.TryGetValue("element", out el) && el != null) extra = " · 元素 " + el;
                else if (args.ContainsKey("x")) extra = " · " + Str(args, "x") + "," + Str(args, "y");
            }
            return (app + extra).Trim();
        }

        private static string ToolIcon(string name)
        {
            switch (name)
            {
                case "observe": return "eye";
                case "click": case "scroll": case "drag": case "locate_click": return "mouse";
                case "type_text": case "press_key": return "keyboard";
                case "wait_for": return "wait";
                case "draw": return "pen";
                case "open_app": case "activate_app": return "window";
                case "quit_app": return "x";
                case "open_settings": case "change_settings": case "resize_bar": return "settings";
                case "read_wechat": case "read_wechat_image": return "chat";
                case "search_apps": case "install_app": return "spark";
                default: return "pen";
            }
        }

        private HudItem AddThinkIfNeeded()
        {
            if (activeThink != null) return activeThink;
            HudItem it = new HudItem();
            it.Kind = HudItemKind.Thinking;
            it.Title = "正在思考 · 规划步骤";
            it.State = "active"; it.Open = true;
            it.StartTick = Environment.TickCount;
            it.Meta = "已思考 0s · ≈ 0 tokens";
            timeline.AddItem(it, true);
            activeThink = it;
            return it;
        }

        public void ApplyEvent(Dictionary<string, object> ev)
        {
            if (ev == null) return;
            string type = Str(ev, "type");
            string rid = Str(ev, "run_id");
            if (rid.Length > 0 && rid != currentRunId)
            {
                currentRunId = rid;
                if (!running) BeginExternalRun();
            }
            if (type == "status")
            {
                string state = Str(ev, "state");
                string msg = Str(ev, "message");
                if (state == "planning")
                {
                    AddThinkIfNeeded();
                    statusText = msg == "verifying" ? "自检中" : "正在思考"; statusColor = P.Warn;
                }
                else if (state == "acting") { statusText = "正在操作"; statusColor = P.Warn; }
                else if (state == "done") { statusText = "已完成"; statusColor = P.Ok; }
                else if (state == "stopped") { statusText = "已停止"; statusColor = P.Ok; }
                else if (state == "error") { statusText = "出错"; statusColor = P.Danger; }
                footDot.ForeColor = statusColor;
                owner.UpdateRunBadge(statusText);
                header.Invalidate();
            }
            else if (type == "thought")
            {
                string delta = Str(ev, "delta");
                if (delta.Length == 0) return;
                HudItem it = AddThinkIfNeeded();
                it.Text = ClipText(it.Text + delta, 6000);
                thoughtChars += delta.Length;
                timeline.RefreshView();
            }
            else if (type == "text")
            {
                string delta = Str(ev, "delta");
                if (delta.Length == 0) return;
                if (answerItem == null)
                {
                    answerItem = new HudItem(); answerItem.Kind = HudItemKind.Answer; answerItem.State = "active";
                    timeline.AddItem(answerItem, true);
                }
                answerItem.Text += delta;
                timeline.RefreshView();
            }
            else if (type == "tool")
            {
                string name = Str(ev, "name");
                string state = Str(ev, "state");
                if (state == "started")
                {
                    Dictionary<string, object> args = ev.ContainsKey("args") ? ev["args"] as Dictionary<string, object> : null;
                    HudItem s = new HudItem(); s.Kind = HudItemKind.Step; s.Title = name; s.Arg = ArgSummary(name, args); s.State = "active"; s.Icon = ToolIcon(name);
                    s.StartTick = Environment.TickCount;
                    if (name == "wait_for")
                    {
                        int tmo = args != null ? Num(args, "timeout_ms") : 0;
                        s.TotalMs = tmo > 0 ? Math.Min(tmo, 30000) : 5000;
                    }
                    timeline.AddItem(s, true);
                    statusText = "正在操作"; statusColor = P.Warn;
                    footDot.ForeColor = statusColor;
                    owner.UpdateRunBadge("正在操作：" + name);
                    header.Invalidate();
                }
                else
                {
                    HudItem s = null;
                    for (int i = timeline.Items.Count - 1; i >= 0; i--)
                    {
                        HudItem it = timeline.Items[i];
                        if (it.Kind == HudItemKind.Step && it.Title == name && it.State == "active") { s = it; break; }
                    }
                    if (s != null)
                    {
                        bool failed = state == "failed";
                        s.State = failed ? "failed" : "ok";
                        s.Ms = Num(ev, "ms");
                        string note = Str(ev, "note");
                        if (note.StartsWith("ok: ")) note = note.Substring(4);
                        if (failed) { failCount++; lastFailureExplain = HudText.ToolError(note); s.Sub = Clip(lastFailureExplain, 260); }
                        else s.Sub = Clip(note, 220);
                    }
                    footRight.Text = "工具失败 " + failCount + " / " + failLimit;
                    timeline.RefreshView();
                }
            }
            else if (type == "step")
            {
                string action = Str(ev, "action");
                string label = Str(ev, "label");
                if (action.Length > 0) owner.UpdateRunBadge("执行：" + action + (label.Length > 0 ? " · " + label : ""));
                for (int i = timeline.Items.Count - 1; i >= 0; i--)
                {
                    HudItem it = timeline.Items[i];
                    if (it.Kind == HudItemKind.Step && it.State == "active") { it.Sub = Clip("正在执行：" + action + (label.Length > 0 ? " · " + label : ""), 160); break; }
                }
                timeline.RefreshView();
            }
            else if (type == "verify")
            {
                string vstate = Str(ev, "state");
                string reason = Str(ev, "reason");
                if (verifyItem == null)
                {
                    verifyItem = new HudItem();
                    verifyItem.Kind = HudItemKind.Step; verifyItem.Title = "结果自检"; verifyItem.Arg = "复查屏幕";
                    verifyItem.Icon = "shield"; verifyItem.State = "active";
                    timeline.AddItem(verifyItem, true);
                }
                if (vstate == "asking")
                {
                    verifyItem.State = "active"; verifyItem.Sub = "模型改动了应用，正在要求复查结果…";
                    statusText = "自检中"; statusColor = P.Warn;
                }
                else if (vstate == "checking")
                {
                    verifyItem.State = "active"; verifyItem.Sub = "正在对照用户请求检查最新状态与截图…";
                    statusText = "自检中"; statusColor = P.Warn;
                }
                else if (vstate == "passed")
                {
                    verifyItem.State = "ok"; verifyItem.Sub = "自检通过：结果与用户请求一致";
                }
                else if (vstate == "not_done")
                {
                    verifyItem.State = "failed"; verifyItem.Sub = Clip("自检未通过：" + (reason.Length > 0 ? reason : "结果未显示完成") + "（已退回继续处理）", 200);
                    if (IsBackgroundBlockedText(reason)) { backgroundBlockedHint = true; owner.OfferForegroundSwitch(); }
                }
                else if (vstate == "failed")
                {
                    verifyItem.State = "failed"; verifyItem.Sub = Clip("自检未通过：" + (reason.Length > 0 ? reason : "结果未显示完成"), 200);
                    if (IsBackgroundBlockedText(reason)) { backgroundBlockedHint = true; owner.OfferForegroundSwitch(); }
                }
                footDot.ForeColor = statusColor;
                owner.UpdateRunBadge(statusText);
                timeline.RefreshView();
                header.Invalidate();
            }
            else if (type == "approval")
            {
                ShowApproval(rid, Str(ev, "approval_id"), Str(ev, "name"), Str(ev, "app"), Str(ev, "target"));
                statusText = "等待确认"; statusColor = P.Warn;
                footDot.ForeColor = statusColor;
                owner.UpdateRunBadge(statusText);
                header.Invalidate();
            }
            else if (type == "turn")
            {
                round = Num(ev, "n");
                if (activeThink != null)
                {
                    activeThink.State = "ok";
                    activeThink.Title = "思考完成";
                    activeThink.Open = false;
                    int ms = Num(ev, "ms");
                    activeThink.Meta = (ms > 0 ? (ms / 1000.0).ToString("0.0") + "s" : "完成") + (activeThink.Tokens > 0 ? " · ≈ " + activeThink.Tokens + " tokens" : "");
                    activeThink = null;
                }
                timeline.RefreshView();
            }
            else if (type == "needs-front")
            {
                if (backgroundMode) owner.OfferForegroundSwitch();
            }
            else if (type == "final")
            {
                string ftext = Str(ev, "text");
                FinishRun(Bool(ev, "ok"), ftext, Num(ev, "turns"), Num(ev, "tool_calls"), Num(ev, "ms"));
                if (backgroundMode && (backgroundBlockedHint || IsBackgroundBlockedText(ftext))) owner.OfferForegroundSwitch();
            }
        }

        private static string ClipText(string s, int max)
        {
            if (s == null || s.Length <= max) return s ?? "";
            return "…" + s.Substring(s.Length - max);
        }

        private void BeginExternalRun()
        {
            hideTimer.Stop();
            SetRunning(true);
            round = 0; failCount = 0; thoughtChars = 0; answerItem = null; activeThink = null; verifyItem = null; backgroundBlockedHint = false;
            lastFailureExplain = "";
            runStartTick = Environment.TickCount;
            timeline.Items.Clear();
            statusText = "正在处理"; statusColor = P.Warn;
            footDot.ForeColor = statusColor;
            footStatus.Text = "运行中…";
            footRight.Text = "工具失败 " + failCount + " / " + failLimit;
            tickTimer.Start();
            header.Invalidate();
        }

        private void AddNotice(string text)
        {
            HudItem n = new HudItem(); n.Kind = HudItemKind.Notice; n.Text = text;
            timeline.AddItem(n, true);
        }

        private void FinishRun(bool ok, string text, int turns, int tools, int ms)
        {
            bool wasRunning = running;
            SetRunning(false);
            approvalId = ""; approvalRunId = "";
            if (approvalBar != null) approvalBar.Visible = false;
            tickTimer.Stop();
            if (activeThink != null) { activeThink.State = ok ? "ok" : "failed"; activeThink.Title = ok ? "思考完成" : "思考结束"; activeThink.Open = false; activeThink = null; }
            foreach (HudItem it in timeline.Items)
                if (it.Kind == HudItemKind.Step && it.State == "active") it.State = ok ? "ok" : "failed";
            if (answerItem == null)
            {
                answerItem = new HudItem(); answerItem.Kind = HudItemKind.Answer; answerItem.State = "active";
                timeline.AddItem(answerItem, false);
            }
            answerItem.State = ok ? "ok" : "failed";
            string shown = text ?? "";
            if (!ok)
            {
                string fl = HudText.FailLimit(shown, lastFailureExplain);
                shown = fl.Length > 0 ? fl : HudText.Final(shown, false);
            }
            if (shown.Trim().Length > 0) answerItem.Text = shown.Trim();
            if (answerItem.Text.Length == 0) answerItem.Text = ok ? "已完成。" : "未完成。";
            timeline.Relayout(true);
            statusText = ok ? "已完成" : "已停止"; statusColor = ok ? P.Ok : P.Danger;
            footDot.ForeColor = statusColor;
            footStatus.Text = (ok ? "已完成" : "未完成") + " · " + turns + " 轮 · " + tools + " 次工具调用 · " + (ms / 1000.0).ToString("0.0") + " 秒";
            footRight.Text = "工具失败 " + failCount + " / " + failLimit;
            statusText = ok ? "已完成" : "未完成"; statusColor = ok ? P.Ok : P.Danger;
            owner.UpdateRunBadge(statusText);
            header.Invalidate();
            if (idleOverview != null)
            {
                string runPreview = "";
                for (int i = 0; i < timeline.Items.Count; i++)
                    if (timeline.Items[i].Kind == HudItemKind.User) { runPreview = timeline.Items[i].Text; break; }
                if (runPreview.Length == 0) runPreview = shown;
                idleOverview.RecordRun(ok, turns, tools, ms, runPreview);
            }
            if (wasRunning) { ShowHud(); ScheduleAutoHide(); }
        }
    }
}
