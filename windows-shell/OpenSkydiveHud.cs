using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Speech.Recognition;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace OpenSkydiveHud
{
    public class ShellConfig
    {
        public string CommandHotkey { get; set; }
        public string StopHotkey { get; set; }
        public string VoiceHotkey { get; set; }
        public string UpdateRepo { get; set; }
        public bool OnboardingDone { get; set; }
        public int HudAutoHideSeconds { get; set; }
        public string HudTheme { get; set; }
        public string HudReasoning { get; set; }
        public string FeedbackWebhook { get; set; }
        public bool HudBackgroundMode { get; set; }

        public ShellConfig()
        {
            CommandHotkey = "Ctrl+Space";
            StopHotkey = "Ctrl+Alt+Esc";
            VoiceHotkey = "Ctrl+Alt+Space";
            UpdateRepo = "";
            HudAutoHideSeconds = 45;
            HudTheme = "light";
            HudReasoning = "refined";
            FeedbackWebhook = "";
            HudBackgroundMode = false;
        }

        public static string ConfigDir
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "OpenSkydive"); }
        }

        public static ShellConfig Load()
        {
            try
            {
                string file = Path.Combine(ConfigDir, "shell.json");
                if (File.Exists(file))
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ShellConfig cfg = ser.Deserialize<ShellConfig>(File.ReadAllText(file, Encoding.UTF8));
                    if (cfg != null)
                    {
                        if (string.IsNullOrWhiteSpace(cfg.CommandHotkey)) cfg.CommandHotkey = "Ctrl+Space";
                        if (string.IsNullOrWhiteSpace(cfg.StopHotkey)) cfg.StopHotkey = "Ctrl+Alt+Esc";
                        if (string.IsNullOrWhiteSpace(cfg.VoiceHotkey)) cfg.VoiceHotkey = "Ctrl+Alt+Space";
                        if (cfg.UpdateRepo == null) cfg.UpdateRepo = "";
                        if (cfg.HudAutoHideSeconds <= 0) cfg.HudAutoHideSeconds = 45;
                        if (string.IsNullOrWhiteSpace(cfg.HudTheme)) cfg.HudTheme = "light";
                        if (string.IsNullOrWhiteSpace(cfg.HudReasoning)) cfg.HudReasoning = "refined";
                        if (cfg.FeedbackWebhook == null) cfg.FeedbackWebhook = "";
                        return cfg;
                    }
                }
            }
            catch { }
            return new ShellConfig();
        }

        public void Save()
        {
            try
            {
                Directory.CreateDirectory(ConfigDir);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                File.WriteAllText(Path.Combine(ConfigDir, "shell.json"), ser.Serialize(this), new UTF8Encoding(false));
            }
            catch { }
        }
    }

    public static class HotkeyUtil
    {
        public static bool Parse(string text, out uint mods, out uint vk)
        {
            mods = 0;
            vk = 0;
            if (string.IsNullOrWhiteSpace(text)) return false;
            string[] parts = text.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string raw in parts)
            {
                string p = raw.Trim().ToLowerInvariant();
                if (p == "ctrl" || p == "control") { mods |= 0x0002; continue; }
                if (p == "alt" || p == "option") { mods |= 0x0001; continue; }
                if (p == "shift") { mods |= 0x0004; continue; }
                if (p == "win" || p == "windows" || p == "meta") { mods |= 0x0008; continue; }
                if (p.Length == 1)
                {
                    char c = char.ToUpperInvariant(p[0]);
                    if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) { vk = (uint)c; continue; }
                }
                if (p.StartsWith("f") && p.Length >= 2)
                {
                    int n;
                    if (int.TryParse(p.Substring(1), out n) && n >= 1 && n <= 12) { vk = (uint)(0x70 + n - 1); continue; }
                }
                switch (p)
                {
                    case "space": vk = 0x20; break;
                    case "esc": case "escape": vk = 0x1B; break;
                    case "enter": case "return": vk = 0x0D; break;
                    case "tab": vk = 0x09; break;
                    case "backspace": vk = 0x08; break;
                    case "delete": case "del": vk = 0x2E; break;
                    case "insert": case "ins": vk = 0x2D; break;
                    case "home": vk = 0x24; break;
                    case "end": vk = 0x23; break;
                    case "pageup": case "pgup": vk = 0x21; break;
                    case "pagedown": case "pgdn": vk = 0x22; break;
                    case "up": vk = 0x26; break;
                    case "down": vk = 0x28; break;
                    case "left": vk = 0x25; break;
                    case "right": vk = 0x27; break;
                    default: return false;
                }
            }
            return vk != 0;
        }
    }

    public class VoiceDictation : IDisposable
    {
        private SpeechRecognitionEngine engine;
        private Process whisperProcess;
        private string whisperScript = "";
        private string whisperModel = "";
        private bool useWhisper;
        private volatile bool listening;
        private volatile bool whisperCancelled;
        private string whisperError = "";
        private bool whisperGotText;

        public bool Available { get; private set; }
        public string Status { get; private set; }
        public string RecognizerCulture { get; private set; }
        public bool Listening { get { return listening; } }
        public event Action<string> TextRecognized;
        public event Action<string> StatusChanged;

        public VoiceDictation()
        {
            RecognizerCulture = "";
            try
            {
                RecognizerInfo selected = null;
                foreach (RecognizerInfo r in SpeechRecognitionEngine.InstalledRecognizers())
                {
                    if (r.Culture != null && r.Culture.Name.StartsWith("zh")) { selected = r; break; }
                    if (selected == null) selected = r;
                }
                if (selected == null)
                {
                    Available = false;
                    Status = "未安装 Windows 语音识别语言包";
                    return;
                }
                RecognizerCulture = selected.Culture.Name;
                engine = new SpeechRecognitionEngine(selected);
                engine.LoadGrammar(new DictationGrammar());
                engine.SetInputToDefaultAudioDevice();
                engine.SpeechRecognized += delegate(object s, SpeechRecognizedEventArgs e)
                {
                    if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text) && TextRecognized != null)
                        TextRecognized(e.Result.Text);
                };
                engine.RecognizeCompleted += delegate
                {
                    listening = false;
                    SetStatus("听写已停止");
                };
                Available = true;
                Status = "可用 (" + RecognizerCulture + ")";
            }
            catch (Exception ex)
            {
                Available = false;
                Status = "语音不可用: " + ex.Message;
                if (engine != null)
                {
                    try { engine.Dispose(); } catch { }
                    engine = null;
                }
            }
        }

        public void Configure(string scriptPath, string modelPath)
        {
            whisperScript = scriptPath ?? "";
            whisperModel = modelPath ?? "";
            if (File.Exists(whisperScript) && Directory.Exists(whisperModel))
            {
                useWhisper = true;
                Available = true;
                RecognizerCulture = "zh-CN";
                if (engine != null)
                {
                    try { engine.Dispose(); } catch { }
                    engine = null;
                }
                Status = "可用 (Whisper small, zh-CN)";
            }
        }

        public bool Start()
        {
            if (!Available)
            {
                SetStatus(Status);
                return false;
            }
            if (useWhisper) return StartWhisper();
            if (engine == null)
            {
                SetStatus(Status);
                return false;
            }
            try
            {
                engine.RecognizeAsync(RecognizeMode.Multiple);
                listening = true;
                SetStatus("正在听写…");
                return true;
            }
            catch (Exception ex)
            {
                listening = false;
                Status = "麦克风启动失败: " + ex.Message;
                SetStatus(Status);
                return false;
            }
        }

        private bool StartWhisper()
        {
            if (whisperProcess != null)
            {
                try { whisperProcess.Kill(); } catch { }
                whisperProcess = null;
            }
            whisperError = "";
            whisperGotText = false;
            whisperCancelled = false;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("python", "\"" + whisperScript + "\" --model \"" + whisperModel + "\" --language zh");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.WorkingDirectory = Path.GetDirectoryName(whisperScript);
                Process p = new Process();
                p.StartInfo = psi;
                p.EnableRaisingEvents = true;
                p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    string line = e.Data;
                    if (line == null) return;
                    if (line.StartsWith("STATUS:")) SetStatus(line.Substring(7).Trim());
                    else if (line.StartsWith("ERROR:")) whisperError = line.Substring(6).Trim();
                    else if (line.StartsWith("TEXT_B64:"))
                    {
                        try
                        {
                            string text = Encoding.UTF8.GetString(Convert.FromBase64String(line.Substring(9).Trim())).Trim();
                            if (text.Length > 0)
                            {
                                whisperGotText = true;
                                if (TextRecognized != null) TextRecognized(text);
                            }
                        }
                        catch { }
                    }
                };
                p.ErrorDataReceived += delegate { };
                p.Exited += delegate(object s, EventArgs e)
                {
                    bool cancelled = whisperCancelled;
                    Process sender = s as Process;
                    if (sender != null) { try { sender.Dispose(); } catch { } }
                    whisperProcess = null;
                    listening = false;
                    if (cancelled) return;
                    if (!string.IsNullOrEmpty(whisperError)) SetStatus(whisperError);
                    else if (!whisperGotText) SetStatus("没有听清，请重试");
                    else SetStatus("听写完成");
                };
                whisperProcess = p;
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                listening = true;
                SetStatus("正在听写…");
                return true;
            }
            catch (Exception ex)
            {
                listening = false;
                Status = "听写启动失败: " + ex.Message;
                SetStatus(Status);
                return false;
            }
        }

        public void Stop()
        {
            if (useWhisper)
            {
                whisperCancelled = true;
                Process p = whisperProcess;
                if (p != null)
                {
                    try { if (!p.HasExited) p.Kill(); } catch { }
                }
                listening = false;
                SetStatus("听写已停止");
                return;
            }
            if (engine != null)
            {
                try { engine.RecognizeAsyncStop(); } catch { }
            }
            listening = false;
            SetStatus("听写已停止");
        }

        private void SetStatus(string text)
        {
            Status = text;
            if (StatusChanged != null) StatusChanged(text);
        }

        public void Dispose()
        {
            if (whisperProcess != null)
            {
                whisperCancelled = true;
                try { if (!whisperProcess.HasExited) whisperProcess.Kill(); } catch { }
                whisperProcess = null;
            }
            if (engine != null)
            {
                try { engine.RecognizeAsyncCancel(); } catch { }
                try { engine.Dispose(); } catch { }
                engine = null;
            }
        }
    }

    public static class Program
    {
        public static bool StartInSettings;
        public static int InitialSettingsTab;

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        public static void Main()
        {
            try { SetProcessDPIAware(); } catch { }
            bool wantSettings = false;
            foreach (string a in Environment.GetCommandLineArgs())
            {
                if (a == "--settings") wantSettings = true;
                else if (a == "--tab=model") InitialSettingsTab = 1;
                else if (a == "--tab=agents") InitialSettingsTab = 2;
            }
            StartInSettings = wantSettings;
            bool created;
            using (Mutex mutex = new Mutex(true, "Local\\OpenSkydiveHudWin", out created))
            {
                if (!created)
                {
                    try
                    {
                        EventWaitHandle ev = EventWaitHandle.OpenExisting(wantSettings ? "Local\\OpenSkydiveHudSettings" : "Local\\OpenSkydiveHudShow");
                        ev.Set();
                        ev.Dispose();
                    }
                    catch { }
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                ShellConfig cfg = ShellConfig.Load();
                Application.Run(new MainForm(cfg));
            }
        }
    }

    public class MainForm : Form
    {
        public const string ApiBase = "http://127.0.0.1:18790";
        public const string AppVersion = "0.2.0";
        private const int WM_HOTKEY = 0x0312;
        private const int HOTKEY_CMD = 0x1001;
        private const int HOTKEY_STOP = 0x1002;
        private const int HOTKEY_VOICE = 0x1003;

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly NotifyIcon tray = new NotifyIcon();
        private readonly ContextMenuStrip trayMenu = new ContextMenuStrip();
        private ToolStripMenuItem cmdItem;
        private ToolStripMenuItem stopItem;
        private ToolStripMenuItem voiceItem;
        private ToolStripMenuItem autoStartItem;
        private HudForm hud;
        private CommandBarForm commandBar;
        private readonly VoiceDictation voice = new VoiceDictation();
        private ShellConfig config;
        private Thread sseThread;
        private Thread instanceThread;
        private EventWaitHandle showEvent;
        private EventWaitHandle settingsEvent;
        private volatile bool running = true;
        private string lastEventId = "";
        private string currentRunId = "";
        private bool hasStreamedText;
        private bool cmdRegistered;
        private bool stopRegistered;
        private bool voiceRegistered;

        public string ProjectRoot { get; private set; }

        public MainForm(ShellConfig cfg)
        {
            config = cfg;
            ProjectRoot = FindProjectRoot();
            voice.Configure(Path.Combine(ProjectRoot, "windows-shell", "voice_transcribe.py"), Path.Combine("D:\\Apps\\whisper-models", "faster-whisper-small"));
            Text = "OpenSkydive";
            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(1, 1);
            Opacity = 0;

            hud = new HudForm(this);
            commandBar = new CommandBarForm(this);
            voice.TextRecognized += delegate(string text) { Log("voice recognized: " + text); Ui(delegate { if (hud.Visible) hud.InsertDictation(text); else commandBar.InsertDictation(text); }); };
            voice.StatusChanged += delegate(string status) { Ui(delegate { commandBar.SetVoiceStatus(status); hud.SetVoiceStatus(status); Log("voice: " + status); }); };
            BuildTray();

            this.Load += new EventHandler(MainForm_Load);
            this.FormClosing += new FormClosingEventHandler(MainForm_FormClosing);
        }

        private string FindProjectRoot()
        {
            DirectoryInfo dir = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
            for (int i = 0; i < 6 && dir != null; i++)
            {
                if (File.Exists(Path.Combine(dir.FullName, "windows-start.cmd"))) return dir.FullName;
                dir = dir.Parent;
            }
            return AppDomain.CurrentDomain.BaseDirectory;
        }

        private Icon CreateTrayIcon()
        {
            try { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { return SystemIcons.Application; }
        }

        private void BuildTray()
        {
            tray.Icon = CreateTrayIcon();
            tray.Text = "OpenSkydive " + AppVersion;
            tray.Visible = true;
            tray.DoubleClick += new EventHandler(delegate { ShowCommandBar(); });

            cmdItem = new ToolStripMenuItem("打开指令栏");
            cmdItem.Click += new EventHandler(delegate { ShowCommandBar(); });
            stopItem = new ToolStripMenuItem("停止当前任务");
            stopItem.Click += new EventHandler(delegate { StopRun(); });
            voiceItem = new ToolStripMenuItem("语音听写");
            voiceItem.Click += new EventHandler(delegate { ToggleVoice(); });
            ToolStripMenuItem onboardingItem = new ToolStripMenuItem("设备与权限检查...");
            onboardingItem.Click += new EventHandler(delegate { ShowOnboarding(); });
            ToolStripMenuItem hudItem = new ToolStripMenuItem("显示/隐藏 HUD");
            hudItem.Click += new EventHandler(delegate { ToggleHud(); });
            ToolStripMenuItem settingsItem = new ToolStripMenuItem("设置...");
            settingsItem.Click += new EventHandler(delegate { ShowSettings(); });
            autoStartItem = new ToolStripMenuItem("开机自动启动");
            autoStartItem.Checked = IsAutoStart();
            autoStartItem.Click += new EventHandler(delegate { SetAutoStart(!autoStartItem.Checked); });
            ToolStripMenuItem modelItem = new ToolStripMenuItem("模型管理...");
            modelItem.Click += new EventHandler(delegate { ShowModelManager(); });
            ToolStripMenuItem updateItem = new ToolStripMenuItem("检查更新...");
            updateItem.Click += new EventHandler(delegate { CheckForUpdates(); });
            ToolStripMenuItem guideItem = new ToolStripMenuItem("使用说明");
            guideItem.Click += new EventHandler(delegate { OpenManual(); });
            ToolStripMenuItem feedbackItem = new ToolStripMenuItem("意见反馈...");
            feedbackItem.Click += new EventHandler(delegate { ShowFeedback(); });
            ToolStripMenuItem exitItem = new ToolStripMenuItem("退出托盘界面（服务继续运行）");
            exitItem.Click += new EventHandler(delegate { Close(); });

            trayMenu.Items.Add(cmdItem);
            trayMenu.Items.Add(voiceItem);
            trayMenu.Items.Add(hudItem);
            trayMenu.Items.Add(stopItem);
            trayMenu.Items.Add(new ToolStripSeparator());
            trayMenu.Items.Add(settingsItem);
            trayMenu.Items.Add(onboardingItem);
            trayMenu.Items.Add(autoStartItem);
            trayMenu.Items.Add(modelItem);
            trayMenu.Items.Add(updateItem);
            trayMenu.Items.Add(guideItem);
            trayMenu.Items.Add(feedbackItem);
            trayMenu.Items.Add(new ToolStripSeparator());
            trayMenu.Items.Add(exitItem);
            tray.ContextMenuStrip = trayMenu;
        }

        private void MainForm_Load(object sender, EventArgs e)
        {
            StartSecondInstanceListener();
            StartEventStream();
            ThreadPool.QueueUserWorkItem(delegate { EnsureService(true); });
            if (!config.OnboardingDone)
            {
                System.Windows.Forms.Timer firstRun = new System.Windows.Forms.Timer();
                firstRun.Interval = 900;
                firstRun.Tick += new EventHandler(delegate { firstRun.Stop(); firstRun.Dispose(); ShowOnboarding(); });
                firstRun.Start();
            }
            if (Program.StartInSettings)
            {
                System.Windows.Forms.Timer openSettings = new System.Windows.Forms.Timer();
                openSettings.Interval = 350;
                openSettings.Tick += new EventHandler(delegate { openSettings.Stop(); openSettings.Dispose(); ShowSettings(); });
                openSettings.Start();
            }
        }

        private void MainForm_FormClosing(object sender, FormClosingEventArgs e)
        {
            running = false;
            UnregisterHotkeys();
            try { voice.Dispose(); } catch { }
            try { if (showEvent != null) showEvent.Set(); } catch { }
                try { if (settingsEvent != null) settingsEvent.Set(); } catch { }
            tray.Visible = false;
            tray.Dispose();
            hud.ForceClose();
            commandBar.ForceClose();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            if (!cmdRegistered) RegisterHotkeys(config);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HOTKEY_CMD) Ui(delegate { ShowCommandBar(); });
                else if (id == HOTKEY_STOP) StopRun();
                else if (id == HOTKEY_VOICE) Ui(delegate { ToggleVoice(); });
                return;
            }
            base.WndProc(ref m);
        }

        private void Ui(Action action)
        {
            try
            {
                if (IsDisposed) return;
                if (InvokeRequired) BeginInvoke(action);
                else action();
            }
            catch { }
        }

        private void StartSecondInstanceListener()
        {
            bool created;
            showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\OpenSkydiveHudShow", out created);
            settingsEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\OpenSkydiveHudSettings", out created);
            instanceThread = new Thread(new ThreadStart(delegate
            {
                while (running)
                {
                    try
                    {
                        int which = WaitHandle.WaitAny(new WaitHandle[] { showEvent, settingsEvent }, 500);
                        if (which == 0)
                        {
                            if (!running) break;
                            Ui(delegate { ShowCommandBar(); });
                        }
                        else if (which == 1)
                        {
                            if (!running) break;
                            Ui(delegate { ShowSettings(); });
                        }
                    }
                    catch { Thread.Sleep(300); }
                }
            }));
            instanceThread.IsBackground = true;
            instanceThread.Start();
        }

        private void RegisterHotkeys(ShellConfig cfg)
        {
            UnregisterHotkeys();
            uint mods, vk;
            bool okCmd = HotkeyUtil.Parse(cfg.CommandHotkey, out mods, out vk);
            if (okCmd) cmdRegistered = RegisterHotKey(Handle, HOTKEY_CMD, mods | 0x4000, vk);
            bool okStop = HotkeyUtil.Parse(cfg.StopHotkey, out mods, out vk);
            if (okStop) stopRegistered = RegisterHotKey(Handle, HOTKEY_STOP, mods | 0x4000, vk);
            bool okVoice = HotkeyUtil.Parse(cfg.VoiceHotkey, out mods, out vk);
            if (okVoice) voiceRegistered = RegisterHotKey(Handle, HOTKEY_VOICE, mods | 0x4000, vk);
            if (cmdItem != null) cmdItem.Text = "打开指令栏 (" + cfg.CommandHotkey + ")";
            if (stopItem != null) stopItem.Text = "停止当前任务 (" + cfg.StopHotkey + ")";
            if (voiceItem != null) voiceItem.Text = "语音听写 (" + cfg.VoiceHotkey + ")";
            Log("hotkeys command=" + cfg.CommandHotkey + " ok=" + cmdRegistered + "; stop=" + cfg.StopHotkey + " ok=" + stopRegistered + "; voice=" + cfg.VoiceHotkey + " ok=" + voiceRegistered);
            if (!cmdRegistered || !stopRegistered || !voiceRegistered)
            {
                string bad = !cmdRegistered ? cfg.CommandHotkey : (!stopRegistered ? cfg.StopHotkey : cfg.VoiceHotkey);
                ShowBalloon("快捷键注册失败", "无法注册 " + bad + "，可能被其他程序占用。可在托盘菜单中修改快捷键。", ToolTipIcon.Warning);
            }
        }

        private void UnregisterHotkeys()
        {
            if (IsHandleCreated)
            {
                if (cmdRegistered) UnregisterHotKey(Handle, HOTKEY_CMD);
                if (stopRegistered) UnregisterHotKey(Handle, HOTKEY_STOP);
                if (voiceRegistered) UnregisterHotKey(Handle, HOTKEY_VOICE);
            }
            cmdRegistered = false;
            stopRegistered = false;
            voiceRegistered = false;
        }

        public ShellConfig GetShellConfig() { return config; }

        public void ApplyShellConfig(ShellConfig cfg)
        {
            config = cfg;
            config.Save();
            RegisterHotkeys(config);
            ShowBalloon("OpenSkydive 设置已保存", "指令栏: " + config.CommandHotkey + "；停止: " + config.StopHotkey + "；语音: " + config.VoiceHotkey, ToolTipIcon.Info);
        }

        public VoiceDictation Voice { get { return voice; } }

        public string GetHotkeyStatus()
        {
            return "指令栏 " + (cmdRegistered ? "正常" : "失败") + " / 停止 " + (stopRegistered ? "正常" : "失败") + " / 语音 " + (voiceRegistered ? "正常" : "失败");
        }

        public void ToggleVoice()
        {
            if (!voice.Available)
            {
                ShowBalloon("语音听写不可用", voice.Status, ToolTipIcon.Warning);
                return;
            }
            if (!hud.Visible && !commandBar.Visible) hud.ShowHud();
            if (voice.Listening) voice.Stop();
            else voice.Start();
            hud.SetVoiceListening(voice.Listening);
            commandBar.SetVoiceListening(voice.Listening);
        }

        public void ShowOnboarding()
        {
            using (OnboardingForm f = new OnboardingForm(this))
            {
                f.ShowDialog();
            }
        }

        public void MarkOnboardingDone()
        {
            config.OnboardingDone = true;
            config.Save();
        }

        public void ShowCommandBar()
        {
            if (hud.Visible && hud.ContainsFocus) hud.HideHud();
            else hud.ShowAndFocus();
        }

        public void ToggleHud()
        {
            if (hud.Visible) hud.HideHud();
            else hud.ShowHud();
        }

        public void ShowSettings()
        {
            using (FullSettingsForm f = new FullSettingsForm(this, config, Program.InitialSettingsTab))
            {
                f.ShowDialog();
            }
        }

        public void ShowSettingsTab(int tab)
        {
            using (FullSettingsForm f = new FullSettingsForm(this, config, tab))
            {
                f.ShowDialog();
            }
            hud.RefreshFailLimit();
        }

        public void ShowModelManager()
        {
            using (ModelManagerForm f = new ModelManagerForm(this))
            {
                f.ShowDialog();
            }
            hud.RefreshModels();
            hud.RefreshFailLimit();
        }

        public void ShowFeedback()
        {
            using (FeedbackForm f = new FeedbackForm(this))
            {
                f.ShowDialog();
            }
        }

        public void OpenManual()
        {
            string html = Path.Combine(ProjectRoot, "docs", "OpenSkydive-HUD-Manual.html");
            if (File.Exists(html))
            {
                try { Process.Start(new ProcessStartInfo(html) { UseShellExecute = true }); return; } catch { }
            }
            OpenFile(Path.Combine(ProjectRoot, "WINDOWS-INSTALL.md"));
        }

        public void ReloadConfigAndRefresh()
        {
            try { PostJson("/config/reload", "{}"); }
            catch (Exception ex) { Log("config reload failed: " + ex.Message); }
            hud.RefreshModels();
            hud.RefreshFailLimit();
        }

        private void ShowBalloon(string title, string text, ToolTipIcon icon)
        {
            try { tray.ShowBalloonTip(3000, title, text, icon); } catch { }
        }

        public bool IsAutoStart()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run", false))
                    return k != null && k.GetValue("OpenSkydiveHud") != null;
            }
            catch { return false; }
        }

        public void SetAutoStart(bool enable)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run"))
                {
                    if (enable) k.SetValue("OpenSkydiveHud", "\"" + Application.ExecutablePath + "\"");
                    else k.DeleteValue("OpenSkydiveHud", false);
                }
                autoStartItem.Checked = enable;
                ShowBalloon("开机自动启动", enable ? "已开启，登录 Windows 后自动启动托盘界面。" : "已关闭。", ToolTipIcon.Info);
            }
            catch (Exception ex)
            {
                autoStartItem.Checked = IsAutoStart();
                ShowBalloon("设置失败", ex.Message, ToolTipIcon.Error);
            }
        }

        private void OpenFile(string path)
        {
            try
            {
                if (!File.Exists(path))
                {
                    ShowBalloon("文件不存在", path, ToolTipIcon.Warning);
                    return;
                }
                ProcessStartInfo psi = new ProcessStartInfo(path);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex) { ShowBalloon("无法打开文件", ex.Message, ToolTipIcon.Error); }
        }

        private void EnsureService(bool notify)
        {
            if (ServiceHealthy()) return;
            try
            {
                string script = Path.Combine(ProjectRoot, "scripts\\windows-start.ps1");
                ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"");
                psi.WorkingDirectory = ProjectRoot;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
            for (int i = 0; i < 80; i++)
            {
                if (ServiceHealthy())
                {
                    return;
                }
                Thread.Sleep(250);
            }
            if (notify) Ui(delegate { ShowBalloon("OpenSkydive 服务未启动", "请运行 windows-start.cmd 或查看日志。", ToolTipIcon.Error); });
        }

        private bool ServiceHealthy()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBase + "/health");
                req.Method = "GET";
                req.Proxy = null;
                req.Timeout = 1200;
                req.ReadWriteTimeout = 1200;
                using (WebResponse resp = req.GetResponse()) return true;
            }
            catch { return false; }
        }

        public string PostJson(string path, string body)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBase + path);
            req.Method = "POST";
            req.ContentType = "application/json; charset=utf-8";
            req.Proxy = null;
            req.Timeout = 20000;
            req.ReadWriteTimeout = 20000;
            byte[] data = Encoding.UTF8.GetBytes(body);
            using (Stream s = req.GetRequestStream()) s.Write(data, 0, data.Length);
            using (WebResponse resp = req.GetResponse())
            using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                return sr.ReadToEnd();
        }

        public string GetJson(string path)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBase + path);
            req.Method = "GET";
            req.Proxy = null;
            req.Timeout = 8000;
            req.ReadWriteTimeout = 8000;
            using (WebResponse resp = req.GetResponse())
            using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                return sr.ReadToEnd();
        }

        public Dictionary<string, object> LoadServiceConfig()
        {
            string file = Path.Combine(ShellConfig.ConfigDir, "config.json");
            if (!File.Exists(file)) return new Dictionary<string, object>();
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                Dictionary<string, object> cfg = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
                Log("config loaded keys=" + (cfg == null ? 0 : cfg.Count));
                return cfg ?? new Dictionary<string, object>();
            }
            catch (Exception ex) { Log("config load failed: " + ex.Message); return new Dictionary<string, object>(); }
        }

        public bool SaveServiceConfig(Dictionary<string, object> cfg, out string error)
        {
            error = "";
            try
            {
                Directory.CreateDirectory(ShellConfig.ConfigDir);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                string file = Path.Combine(ShellConfig.ConfigDir, "config.json");
                File.WriteAllText(file, ser.Serialize(cfg), new UTF8Encoding(false));
                Log("config.json saved");
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        private void RunScriptHidden(string fileName)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c \"" + Path.Combine(ProjectRoot, fileName) + "\"");
                psi.WorkingDirectory = ProjectRoot;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process p = Process.Start(psi)) { if (p != null) p.WaitForExit(15000); }
            }
            catch { }
        }

        public void RestartServiceAsync()
        {
            Log("restart service requested");
            ThreadPool.QueueUserWorkItem(delegate
            {
                RunScriptHidden("windows-stop.cmd");
                RunScriptHidden("windows-start.cmd");
                for (int i = 0; i < 40; i++)
                {
                    if (ServiceHealthy())
                    {
                        Ui(delegate { ShowBalloon("OpenSkydive 服务已重启", ApiBase + "/mcp", ToolTipIcon.Info); });
                        return;
                    }
                    Thread.Sleep(250);
                }
                Ui(delegate { ShowBalloon("服务重启失败", "请查看 openskydive.log", ToolTipIcon.Error); });
            });
        }

        public void CheckForUpdates()
        {
            ThreadPool.QueueUserWorkItem(delegate { DoCheckUpdates(); });
        }

        private static string CleanVersion(string value)
        {
            string v = (value ?? "").Trim();
            if (v.StartsWith("v") || v.StartsWith("V")) v = v.Substring(1);
            int dash = v.IndexOf('-');
            if (dash >= 0) v = v.Substring(0, dash);
            return v;
        }

        private static int CompareVersions(string a, string b)
        {
            string[] pa = CleanVersion(a).Split('.');
            string[] pb = CleanVersion(b).Split('.');
            int n = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < n; i++)
            {
                int va = 0, vb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out va);
                if (i < pb.Length) int.TryParse(pb[i], out vb);
                if (va != vb) return va > vb ? 1 : -1;
            }
            return 0;
        }

        private void DoCheckUpdates()
        {
            string repo = (config.UpdateRepo ?? "").Trim();
            if (repo.Length == 0)
            {
                Ui(delegate { MessageBox.Show("请先在 设置 → 通用 中填写 GitHub 仓库（owner/repo）。", "OpenSkydive 更新", MessageBoxButtons.OK, MessageBoxIcon.Information); });
                return;
            }
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("https://api.github.com/repos/" + repo + "/releases/latest");
                req.Method = "GET";
                req.Proxy = null;
                req.UserAgent = "OpenSkydive-Windows/" + AppVersion;
                req.Accept = "application/vnd.github+json";
                req.Timeout = 12000;
                req.ReadWriteTimeout = 12000;
                string raw;
                using (WebResponse resp = req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    raw = sr.ReadToEnd();
                Dictionary<string, object> release = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(raw);
                string tag = Str(release, "tag_name");
                string body = Str(release, "body");
                string html = Str(release, "html_url");
                string assetUrl = "", assetName = "";
                System.Collections.IList assets = release.ContainsKey("assets") ? release["assets"] as System.Collections.IList : null;
                if (assets != null)
                {
                    foreach (object o in assets)
                    {
                        Dictionary<string, object> asset = o as Dictionary<string, object>;
                        if (asset == null) continue;
                        string name = Str(asset, "name");
                        if (name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                        {
                            assetName = name;
                            assetUrl = Str(asset, "browser_download_url");
                            break;
                        }
                    }
                }
                if (CompareVersions(tag, AppVersion) <= 0)
                {
                    Ui(delegate { MessageBox.Show("当前已是最新版本：v" + AppVersion, "OpenSkydive 更新", MessageBoxButtons.OK, MessageBoxIcon.Information); });
                    return;
                }
                Log("update available: " + tag);
                Ui(delegate
                {
                    string notes = body.Length > 600 ? body.Substring(0, 600) + "…" : body;
                    string message = "发现新版本 " + tag + "（当前 v" + AppVersion + "）\n\n" + (notes.Length > 0 ? notes + "\n\n" : "") +
                        (assetUrl.Length > 0 ? "是否下载 Windows 更新包？" : "是否打开 GitHub Release 页面？");
                    if (MessageBox.Show(message, "OpenSkydive 更新", MessageBoxButtons.YesNo, MessageBoxIcon.Information) != DialogResult.Yes) return;
                    if (assetUrl.Length > 0) ThreadPool.QueueUserWorkItem(delegate { DownloadUpdate(assetUrl, assetName); });
                    else if (html.Length > 0) OpenUri(html);
                });
            }
            catch (WebException ex)
            {
                string msg = ex.Message;
                HttpWebResponse r = ex.Response as HttpWebResponse;
                if (r != null && r.StatusCode == HttpStatusCode.NotFound) msg = "仓库没有 Release，或仓库地址不存在：" + repo;
                Ui(delegate { MessageBox.Show("检查更新失败：" + msg, "OpenSkydive 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning); });
            }
            catch (Exception ex)
            {
                Ui(delegate { MessageBox.Show("检查更新失败：" + ex.Message, "OpenSkydive 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning); });
            }
        }

        private void DownloadUpdate(string url, string assetName)
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenSkydive", "updates");
                Directory.CreateDirectory(dir);
                string safe = Path.GetFileName(assetName);
                if (string.IsNullOrEmpty(safe)) safe = "OpenSkydive-Windows.zip";
                string file = Path.Combine(dir, safe);
                using (WebClient wc = new WebClient())
                {
                    wc.Headers.Add("User-Agent", "OpenSkydive-Windows/" + AppVersion);
                    wc.DownloadFile(url, file);
                }
                Log("update downloaded: " + file);
                Ui(delegate
                {
                    string msg = "更新包已下载到：\n" + file + "\n\n是否打开所在文件夹？";
                    if (MessageBox.Show(msg, "OpenSkydive 更新", MessageBoxButtons.YesNo, MessageBoxIcon.Information) != DialogResult.Yes) return;
                    ProcessStartInfo psi = new ProcessStartInfo("explorer.exe", "/select,\"" + file + "\"");
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                });
            }
            catch (Exception ex)
            {
                Ui(delegate { MessageBox.Show("下载更新包失败：" + ex.Message, "OpenSkydive 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning); });
            }
        }

        private static void OpenUri(string uri)
        {
            ProcessStartInfo psi = new ProcessStartInfo(uri);
            psi.UseShellExecute = true;
            Process.Start(psi);
        }

        public void SendInstruction(string text)
        {
            text = (text ?? "").Trim();
            if (text.Length == 0) return;
            Log("send: " + text);
            Ui(delegate { hud.BeginTask(text); });
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Dictionary<string, object> body = new Dictionary<string, object>();
                    body["instruction"] = text;
                    body["max_turns"] = 20;
                    string prov = hud.SelectedProvider;
                    if (!string.IsNullOrEmpty(prov)) body["provider"] = prov;
                    string effort = hud.SelectedEffort;
                    if (!string.IsNullOrEmpty(effort)) body["effort"] = effort;
                    if (hud.BackgroundMode) body["background"] = true;
                    PostJson("/agent", new JavaScriptSerializer().Serialize(body));
                }
                catch (Exception ex)
                {
                    Ui(delegate { hud.ShowError("发送失败: " + ex.Message); });
                }
            });
        }

        public void StopRun()
        {
            Log("stop requested");
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    string reply = PostJson("/agent/stop", "{}");
                    bool stopped = false;
                    try
                    {
                        Dictionary<string, object> res = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(reply);
                        stopped = Bool(res, "stopped");
                    }
                    catch { }
                    Ui(delegate { hud.SetStatus(stopped ? "已停止" : "就绪"); hud.ShowHud(); });
                }
                catch (Exception ex)
                {
                    Ui(delegate { ShowBalloon("停止失败", ex.Message, ToolTipIcon.Error); });
                }
            });
        }

        private void StartEventStream()
        {
            sseThread = new Thread(new ThreadStart(EventLoop));
            sseThread.IsBackground = true;
            sseThread.Start();
        }

        private void EventLoop()
        {
            while (running)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ApiBase + "/events");
                    req.Method = "GET";
                    req.Proxy = null;
                    req.Accept = "text/event-stream";
                    req.Timeout = 600000;
                    req.ReadWriteTimeout = 600000;
                    if (lastEventId.Length > 0) req.Headers["Last-Event-ID"] = lastEventId;
                    using (WebResponse resp = req.GetResponse())
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        string line;
                        string data = null;
                        while (running && (line = sr.ReadLine()) != null)
                        {
                            if (line.StartsWith("id:")) lastEventId = line.Substring(3).Trim();
                            else if (line.StartsWith("data:"))
                            {
                                string part = line.Substring(5).Trim();
                                data = data == null ? part : data + "\n" + part;
                            }
                            else if (line.Length == 0 && data != null)
                            {
                                DispatchEvent(data);
                                data = null;
                            }
                        }
                    }
                }
                catch { }
                if (running) Thread.Sleep(1500);
            }
        }

        private void DispatchEvent(string data)
        {
            try
            {
                Dictionary<string, object> ev = json.Deserialize<Dictionary<string, object>>(data);
                if (ev == null) return;
                Ui(delegate { HandleEvent(ev); });
            }
            catch { }
        }

        private static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }

        private static int Num(Dictionary<string, object> d, string k)
        {
            object v;
            if (d.TryGetValue(k, out v) && v != null)
            {
                try { return Convert.ToInt32(v); } catch { }
            }
            return 0;
        }

        private static bool Bool(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v is bool && (bool)v;
        }

        private void HandleEvent(Dictionary<string, object> ev)
        {
            string type = Str(ev, "type");
            try { hud.ApplyEvent(ev); } catch (Exception ex) { Log("hud event failed: " + ex.Message); }
            if (type == "final")
            {
                bool ok = Bool(ev, "ok");
                string text = Str(ev, "text");
                Log("final ok=" + ok + " turns=" + Num(ev, "turns") + " text=" + (text.Length > 120 ? text.Substring(0, 120) : text));
            }
        }

        public static void Log(string message)
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenSkydive");
                Directory.CreateDirectory(dir);
                File.AppendAllText(Path.Combine(dir, "shell.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + message + Environment.NewLine, new UTF8Encoding(false));
            }
            catch { }
        }
    }

    public class LegacyHudForm : Form
    {
        private readonly MainForm owner;
        private readonly Label statusLabel = new Label();
        private readonly Label detailLabel = new Label();
        private readonly RichTextBox bodyBox = new RichTextBox();
        private readonly System.Windows.Forms.Timer hideTimer = new System.Windows.Forms.Timer();
        private bool allowClose;

        public LegacyHudForm(MainForm owner)
        {
            this.owner = owner;
            Text = "OpenSkydive HUD";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(430, 230);
            BackColor = Color.FromArgb(24, 28, 36);
            Padding = new Padding(12);

            Label brand = new Label();
            brand.Text = "OpenSkydive";
            brand.AutoSize = true;
            brand.Location = new Point(14, 12);
            brand.ForeColor = Color.FromArgb(147, 197, 253);
            brand.Font = new Font("Segoe UI", 10F, FontStyle.Bold);

            statusLabel.Text = "就绪";
            statusLabel.AutoSize = true;
            statusLabel.Location = new Point(128, 12);
            statusLabel.ForeColor = Color.White;
            statusLabel.Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Bold);

            detailLabel.Text = "等待任务";
            detailLabel.AutoEllipsis = true;
            detailLabel.Location = new Point(14, 38);
            detailLabel.Size = new Size(400, 18);
            detailLabel.ForeColor = Color.FromArgb(156, 163, 175);
            detailLabel.Font = new Font("Microsoft YaHei UI", 9F);
            detailLabel.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;

            bodyBox.Location = new Point(12, 62);
            bodyBox.Size = new Size(406, 156);
            bodyBox.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            bodyBox.BorderStyle = BorderStyle.None;
            bodyBox.BackColor = Color.FromArgb(24, 28, 36);
            bodyBox.ForeColor = Color.FromArgb(229, 231, 235);
            bodyBox.Font = new Font("Microsoft YaHei UI", 9.5F);
            bodyBox.ReadOnly = true;
            bodyBox.DetectUrls = false;
            bodyBox.ScrollBars = RichTextBoxScrollBars.Vertical;

            Controls.Add(brand);
            Controls.Add(statusLabel);
            Controls.Add(detailLabel);
            Controls.Add(bodyBox);

            hideTimer.Interval = Math.Max(5, owner.GetShellConfig().HudAutoHideSeconds) * 1000;
            hideTimer.Tick += new EventHandler(delegate { hideTimer.Stop(); Hide(); });
            Paint += new PaintEventHandler(delegate(object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(Color.FromArgb(59, 130, 246), 1))
                    e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
            });
            FormClosing += new FormClosingEventHandler(delegate(object s, FormClosingEventArgs e)
            {
                if (!allowClose) { e.Cancel = true; Hide(); }
            });
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x08000000 | 0x00000080 | 0x00000008;
                return cp;
            }
        }

        private void Safe(Action action)
        {
            try
            {
                if (IsDisposed) return;
                if (InvokeRequired) BeginInvoke(action);
                else action();
            }
            catch { }
        }

        public void BeginTask(string instruction)
        {
            Safe(delegate
            {
                hideTimer.Stop();
                bodyBox.Clear();
                statusLabel.Text = "准备中…";
                string text = instruction.Length > 110 ? instruction.Substring(0, 110) + "…" : instruction;
                detailLabel.Text = text;
                ShowHud();
            });
        }

        public void SetStatus(string text) { Safe(delegate { statusLabel.Text = text; }); }
        public void SetDetail(string text) { Safe(delegate { detailLabel.Text = text; }); }

        public void Append(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            Safe(delegate
            {
                if (bodyBox.TextLength > 12000)
                {
                    bodyBox.Select(0, 4000);
                    bodyBox.SelectedText = "";
                }
                bodyBox.AppendText(text);
                bodyBox.SelectionStart = bodyBox.TextLength;
                bodyBox.ScrollToCaret();
            });
        }

        public void AppendLine(string text)
        {
            Append((text ?? "") + Environment.NewLine);
        }

        public void ShowError(string text)
        {
            Safe(delegate
            {
                statusLabel.Text = "出错";
                AppendLine(text);
                ShowHud();
            });
        }

        public void ShowHud()
        {
            Safe(delegate
            {
                if (!Visible)
                {
                    Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
                    Left = area.Right - Width - 18;
                    Top = area.Bottom - Height - 18;
                    Show();
                }
            });
        }

        public void HideHud()
        {
            Safe(delegate { hideTimer.Stop(); Hide(); });
        }

        public void ScheduleAutoHide()
        {
            Safe(delegate
            {
                hideTimer.Stop();
                hideTimer.Interval = Math.Max(5, owner.GetShellConfig().HudAutoHideSeconds) * 1000;
                hideTimer.Start();
            });
        }

        public void ForceClose()
        {
            allowClose = true;
            Close();
        }
    }

    public class CommandBarForm : Form
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);

        private readonly MainForm owner;
        private readonly TextBox input = new TextBox();
        private readonly Label hint = new Label();
        private readonly Button sendButton = new Button();
        private readonly Button voiceButton = new Button();
        private string voiceStatus = "";
        private bool allowClose;

        public CommandBarForm(MainForm main)
        {
            owner = main;
            Text = "OpenSkydive 指令栏";
            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(760, 88);
            BackColor = Color.FromArgb(17, 24, 39);
            Padding = new Padding(1);

            input.BorderStyle = BorderStyle.None;
            input.BackColor = Color.FromArgb(17, 24, 39);
            input.ForeColor = Color.White;
            input.Font = new Font("Microsoft YaHei UI", 13F);
            input.Location = new Point(18, 17);
            input.Size = new Size(588, 34);
            input.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            input.KeyDown += new KeyEventHandler(Input_KeyDown);

            sendButton.Text = "发送";
            sendButton.FlatStyle = FlatStyle.Flat;
            sendButton.FlatAppearance.BorderSize = 0;
            sendButton.BackColor = Color.FromArgb(37, 99, 235);
            sendButton.ForeColor = Color.White;
            sendButton.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold);
            sendButton.Location = new Point(680, 13);
            sendButton.Size = new Size(62, 36);
            sendButton.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            sendButton.Cursor = Cursors.Hand;
            sendButton.Click += new EventHandler(delegate { SendAndHide(); });

            voiceButton.Text = "语音";
            voiceButton.FlatStyle = FlatStyle.Flat;
            voiceButton.FlatAppearance.BorderSize = 0;
            voiceButton.BackColor = Color.FromArgb(51, 65, 85);
            voiceButton.ForeColor = Color.White;
            voiceButton.Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Bold);
            voiceButton.Location = new Point(612, 13);
            voiceButton.Size = new Size(62, 36);
            voiceButton.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            voiceButton.Cursor = Cursors.Hand;
            voiceButton.Click += new EventHandler(delegate { owner.ToggleVoice(); });

            hint.Text = "Enter 发送 · Esc 隐藏 · " + owner.GetShellConfig().CommandHotkey + " 切换显示";
            hint.AutoSize = true;
            hint.Location = new Point(18, 58);
            hint.ForeColor = Color.FromArgb(148, 163, 184);
            hint.Font = new Font("Microsoft YaHei UI", 8.5F);

            Controls.Add(input);
            Controls.Add(voiceButton);
            Controls.Add(sendButton);
            Controls.Add(hint);

            Paint += new PaintEventHandler(delegate(object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(Color.FromArgb(59, 130, 246), 1))
                    e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
            });
            Deactivate += new EventHandler(delegate { if (Visible) Hide(); });
            VisibleChanged += new EventHandler(delegate
            {
                if (!Visible && owner.Voice.Listening)
                {
                    owner.Voice.Stop();
                    SetVoiceListening(false);
                }
            });
            Shown += new EventHandler(delegate
            {
                try { SendMessage(input.Handle, 0x1501, (IntPtr)1, "告诉 OpenSkydive 要做什么…"); } catch { }
                input.Focus();
            });
            FormClosing += new FormClosingEventHandler(delegate(object s, FormClosingEventArgs e)
            {
                if (!allowClose) { e.Cancel = true; Hide(); }
            });
        }

        private void Input_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter && !e.Shift)
            {
                e.SuppressKeyPress = true;
                SendAndHide();
            }
            else if (e.KeyCode == Keys.Escape)
            {
                e.SuppressKeyPress = true;
                Hide();
            }
        }

        public void ShowBar()
        {
            UpdateHint();
            Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
            Left = area.Left + (area.Width - Width) / 2;
            Top = area.Top + 90;
            Show();
            Activate();
            BringToFront();
            input.Focus();
            input.SelectAll();
        }

        private void UpdateHint()
        {
            ShellConfig cfg = owner.GetShellConfig();
            hint.Text = "Enter 发送 · Esc 隐藏 · " + cfg.CommandHotkey + " 显示/隐藏 · " + cfg.VoiceHotkey + " 听写" + (voiceStatus.Length > 0 ? " · " + voiceStatus : "");
        }

        public void SetVoiceStatus(string status)
        {
            voiceStatus = status ?? "";
            UpdateHint();
        }

        public void SetVoiceListening(bool listening)
        {
            voiceButton.Text = listening ? "停止" : "语音";
            voiceButton.BackColor = listening ? Color.FromArgb(220, 38, 38) : Color.FromArgb(51, 65, 85);
        }

        public void InsertDictation(string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return;
            if (!Visible) ShowBar();
            if (input.TextLength > 0 && !input.Text.EndsWith(" ")) input.AppendText(" ");
            input.AppendText(text.Trim());
            input.Focus();
            input.SelectionStart = input.TextLength;
        }

        private void SendAndHide()
        {
            string text = input.Text.Trim();
            if (text.Length == 0) return;
            if (owner.Voice.Listening) owner.Voice.Stop();
            SetVoiceListening(false);
            input.Clear();
            Hide();
            owner.SendInstruction(text);
        }

        public void ForceClose()
        {
            allowClose = true;
            Close();
        }
    }

    public class SettingsForm : Form
    {
        private readonly MainForm owner;
        private readonly TextBox cmdBox = new TextBox();
        private readonly TextBox stopBox = new TextBox();
        private readonly CheckBox autoStartCheck = new CheckBox();

        public SettingsForm(MainForm main, ShellConfig cfg)
        {
            owner = main;
            Text = "OpenSkydive 快捷键与启动设置";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(430, 228);
            Font = new Font("Microsoft YaHei UI", 9.5F);
            BackColor = Color.FromArgb(249, 250, 251);

            Label title = new Label();
            title.Text = "全局快捷键";
            title.Font = new Font("Microsoft YaHei UI", 12F, FontStyle.Bold);
            title.AutoSize = true;
            title.Location = new Point(22, 18);

            Label l1 = new Label();
            l1.Text = "打开指令栏";
            l1.AutoSize = true;
            l1.Location = new Point(24, 62);
            cmdBox.Location = new Point(160, 58);
            cmdBox.Size = new Size(242, 28);
            cmdBox.Text = cfg.CommandHotkey;

            Label l2 = new Label();
            l2.Text = "停止当前任务";
            l2.AutoSize = true;
            l2.Location = new Point(24, 102);
            stopBox.Location = new Point(160, 98);
            stopBox.Size = new Size(242, 28);
            stopBox.Text = cfg.StopHotkey;

            Label tip = new Label();
            tip.Text = "示例：Ctrl+Space、Ctrl+Alt+Esc、Ctrl+Shift+K、Win+Alt+Space";
            tip.AutoSize = true;
            tip.ForeColor = Color.FromArgb(107, 114, 128);
            tip.Font = new Font("Microsoft YaHei UI", 8.5F);
            tip.Location = new Point(24, 138);

            autoStartCheck.Text = "登录 Windows 后自动启动托盘界面";
            autoStartCheck.AutoSize = true;
            autoStartCheck.Location = new Point(24, 166);
            autoStartCheck.Checked = owner.IsAutoStart();

            Button save = new Button();
            save.Text = "保存";
            save.Location = new Point(236, 190);
            save.Size = new Size(78, 30);
            save.Click += new EventHandler(delegate { SaveSettings(cfg); });

            Button cancel = new Button();
            cancel.Text = "取消";
            cancel.Location = new Point(324, 190);
            cancel.Size = new Size(78, 30);
            cancel.DialogResult = DialogResult.Cancel;

            Controls.Add(title);
            Controls.Add(l1);
            Controls.Add(cmdBox);
            Controls.Add(l2);
            Controls.Add(stopBox);
            Controls.Add(tip);
            Controls.Add(autoStartCheck);
            Controls.Add(save);
            Controls.Add(cancel);
            AcceptButton = save;
            CancelButton = cancel;
        }

        private void SaveSettings(ShellConfig old)
        {
            string cmd = cmdBox.Text.Trim();
            string stop = stopBox.Text.Trim();
            uint mods, vk;
            if (!HotkeyUtil.Parse(cmd, out mods, out vk))
            {
                MessageBox.Show(this, "无法识别指令栏快捷键: " + cmd + "\n请使用类似 Ctrl+Space 的格式。", "快捷键格式错误", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                cmdBox.Focus();
                return;
            }
            if (!HotkeyUtil.Parse(stop, out mods, out vk))
            {
                MessageBox.Show(this, "无法识别停止快捷键: " + stop + "\n请使用类似 Ctrl+Alt+Esc 的格式。", "快捷键格式错误", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                stopBox.Focus();
                return;
            }
            ShellConfig cfg = new ShellConfig();
            cfg.CommandHotkey = cmd;
            cfg.StopHotkey = stop;
            owner.ApplyShellConfig(cfg);
            if (autoStartCheck.Checked != owner.IsAutoStart()) owner.SetAutoStart(autoStartCheck.Checked);
            DialogResult = DialogResult.OK;
            Close();
        }

        public void ForceClose()
        {
            Close();
        }
    }

    public class FullSettingsForm : Form
    {
        private readonly MainForm owner;
        private readonly ShellConfig shell;
        private readonly Dictionary<string, object> cfg;
        private readonly System.Collections.IList providers;

        private readonly TextBox cmdBox = new TextBox();
        private readonly TextBox stopBox = new TextBox();
        private readonly TextBox voiceBox = new TextBox();
        private readonly TextBox repoBox = new TextBox();
        private readonly TextBox hideBox = new TextBox();
        private readonly CheckBox autoStartCheck = new CheckBox();

        private readonly ComboBox providerCombo = new ComboBox();
        private readonly TextBox baseUrlBox = new TextBox();
        private readonly TextBox modelBox = new TextBox();
        private readonly ComboBox conventionCombo = new ComboBox();
        private readonly TextBox apiKeyEnvBox = new TextBox();
        private readonly CheckBox streamCheck = new CheckBox();
        private readonly CheckBox canDrawCheck = new CheckBox();

        private readonly ComboBox agentProviderCombo = new ComboBox();
        private readonly ComboBox speedCombo = new ComboBox();
        private readonly ComboBox deciderCombo = new ComboBox();
        private readonly ComboBox memoryCombo = new ComboBox();
        private readonly TextBox maxTurnsBox = new TextBox();
        private readonly TextBox failLimitBox = new TextBox();
        private readonly TextBox instructionsBox = new TextBox();
        private readonly CheckBox realtimeCheck = new CheckBox();

        public FullSettingsForm(MainForm main, ShellConfig shellCfg, int initialTab)
        {
            owner = main;
            shell = shellCfg;
            cfg = owner.LoadServiceConfig();
            providers = cfg.ContainsKey("providers") ? (cfg["providers"] as System.Collections.IList) : null;
            if (providers == null) providers = new object[0];

            Text = "OpenSkydive 设置";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(660, 560);
            Font = new Font("Microsoft YaHei UI", 9.5F);
            BackColor = Color.FromArgb(249, 250, 251);

            TabControl tabs = new TabControl();
            tabs.Location = new Point(12, 12);
            tabs.Size = new Size(636, 490);
            tabs.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            tabs.Font = new Font("Microsoft YaHei UI", 9.5F);

            TabPage general = new TabPage("通用");
            TabPage model = new TabPage("模型");
            TabPage agents = new TabPage("代理");
            general.BackColor = Color.White;
            model.BackColor = Color.White;
            agents.BackColor = Color.White;
            tabs.TabPages.Add(general);
            tabs.TabPages.Add(model);
            tabs.TabPages.Add(agents);

            BuildGeneralTab(general);
            BuildModelTab(model);
            BuildAgentsTab(agents);
            if (initialTab >= 0 && initialTab < tabs.TabPages.Count) tabs.SelectedIndex = initialTab;

            Button save = new Button();
            save.Text = "保存";
            save.Location = new Point(462, 516);
            save.Size = new Size(82, 32);
            save.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
            save.Click += new EventHandler(delegate { SaveAll(); });

            Button cancel = new Button();
            cancel.Text = "取消";
            cancel.Location = new Point(554, 516);
            cancel.Size = new Size(82, 32);
            cancel.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
            cancel.DialogResult = DialogResult.Cancel;

            Controls.Add(tabs);
            Controls.Add(save);
            Controls.Add(cancel);
            AcceptButton = save;
            CancelButton = cancel;
        }

        private static Label AddLabel(Control page, string text, int x, int y, int width = 160)
        {
            Label l = new Label();
            l.Text = text;
            l.Location = new Point(x, y + 3);
            l.Size = new Size(width, 24);
            page.Controls.Add(l);
            return l;
        }

        private void BuildGeneralTab(TabPage page)
        {
            AddLabel(page, "打开指令栏", 22, 26);
            cmdBox.Location = new Point(190, 22);
            cmdBox.Size = new Size(240, 28);
            cmdBox.Text = shell.CommandHotkey;
            page.Controls.Add(cmdBox);

            AddLabel(page, "停止当前任务", 22, 66);
            stopBox.Location = new Point(190, 62);
            stopBox.Size = new Size(240, 28);
            stopBox.Text = shell.StopHotkey;
            page.Controls.Add(stopBox);

            AddLabel(page, "语音听写", 22, 106);
            voiceBox.Location = new Point(190, 102);
            voiceBox.Size = new Size(240, 28);
            voiceBox.Text = shell.VoiceHotkey;
            page.Controls.Add(voiceBox);

            AddLabel(page, "GitHub 仓库 (只读)", 22, 146);
            repoBox.Location = new Point(190, 142);
            repoBox.Size = new Size(300, 28);
            repoBox.Text = shell.UpdateRepo ?? "";
            repoBox.ReadOnly = true;
            repoBox.TabStop = false;
            repoBox.BackColor = Color.FromArgb(241, 245, 249);
            page.Controls.Add(repoBox);

            AddLabel(page, "HUD 自动隐藏（秒）", 22, 186);
            hideBox.Location = new Point(190, 182);
            hideBox.Size = new Size(100, 28);
            hideBox.Text = shell.HudAutoHideSeconds.ToString();
            page.Controls.Add(hideBox);

            autoStartCheck.Text = "登录 Windows 后自动启动托盘界面";
            autoStartCheck.AutoSize = true;
            autoStartCheck.Location = new Point(22, 226);
            autoStartCheck.Checked = owner.IsAutoStart();
            page.Controls.Add(autoStartCheck);

            Label auth = new Label();
            auth.Text = "使用下面的“设备与权限检查”检查 OpenSkydive 服务、UI Automation、窗口捕获、麦克风隐私和语音识别器。";
            auth.Location = new Point(22, 262);
            auth.Size = new Size(570, 52);
            auth.ForeColor = Color.FromArgb(75, 85, 99);
            page.Controls.Add(auth);

            Button onboarding = new Button();
            onboarding.Text = "设备与权限检查...";
            onboarding.Location = new Point(22, 326);
            onboarding.Size = new Size(160, 32);
            onboarding.Click += new EventHandler(delegate { owner.ShowOnboarding(); });
            page.Controls.Add(onboarding);

            Button restart = new Button();
            restart.Text = "重启 OpenSkydive 服务";
            restart.Location = new Point(194, 326);
            restart.Size = new Size(170, 32);
            restart.Click += new EventHandler(delegate { owner.RestartServiceAsync(); });
            page.Controls.Add(restart);

            Button feedbackBtn = new Button();
            feedbackBtn.Text = "意见反馈...";
            feedbackBtn.Location = new Point(374, 326);
            feedbackBtn.Size = new Size(150, 32);
            feedbackBtn.Click += new EventHandler(delegate { owner.ShowFeedback(); });
            page.Controls.Add(feedbackBtn);

            Button micPrivacy = new Button();
            micPrivacy.Text = "麦克风隐私设置";
            micPrivacy.Location = new Point(22, 372);
            micPrivacy.Size = new Size(160, 32);
            micPrivacy.Click += new EventHandler(delegate { OpenSettingsUri("ms-settings:privacy-microphone"); });
            page.Controls.Add(micPrivacy);

            Button sound = new Button();
            sound.Text = "声音设置";
            sound.Location = new Point(194, 372);
            sound.Size = new Size(170, 32);
            sound.Click += new EventHandler(delegate { OpenSettingsUri("ms-settings:sound"); });
            page.Controls.Add(sound);

            Label voiceInfo = new Label();
            voiceInfo.Text = "语音识别器：" + owner.Voice.Status;
            voiceInfo.Location = new Point(22, 418);
            voiceInfo.Size = new Size(570, 24);
            voiceInfo.ForeColor = Color.FromArgb(37, 99, 235);
            page.Controls.Add(voiceInfo);

            Label shortcutInfo = new Label();
            shortcutInfo.Text = "当前快捷键状态：" + owner.GetHotkeyStatus();
            shortcutInfo.Location = new Point(22, 444);
            shortcutInfo.Size = new Size(570, 24);
            shortcutInfo.ForeColor = Color.FromArgb(75, 85, 99);
            page.Controls.Add(shortcutInfo);
        }

        private void OpenSettingsUri(string uri)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(uri);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "无法打开 Windows 设置", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            object v;
            return d != null && d.TryGetValue(key, out v) && v != null ? v.ToString() : "";
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool fallback)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v is bool) return (bool)v;
            return fallback;
        }

        private static void SetOrRemove(Dictionary<string, object> d, string key, string value)
        {
            if (string.IsNullOrWhiteSpace(value)) d.Remove(key);
            else d[key] = value;
        }

        private Dictionary<string, object> FindProvider(string name)
        {
            foreach (object o in providers)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                if (d != null && GetStr(d, "name") == name) return d;
            }
            return null;
        }

        private void BuildModelTab(TabPage page)
        {
            AddLabel(page, "模型服务", 22, 24);
            providerCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            providerCombo.Location = new Point(190, 20);
            providerCombo.Size = new Size(260, 28);
            foreach (object o in providers)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                if (d != null) providerCombo.Items.Add(GetStr(d, "name"));
            }
            providerCombo.SelectedIndexChanged += new EventHandler(delegate { LoadProviderFields(); });
            page.Controls.Add(providerCombo);

            AddLabel(page, "Base URL", 22, 66);
            baseUrlBox.Location = new Point(190, 62);
            baseUrlBox.Size = new Size(400, 28);
            page.Controls.Add(baseUrlBox);

            AddLabel(page, "模型名称", 22, 108);
            modelBox.Location = new Point(190, 104);
            modelBox.Size = new Size(400, 28);
            page.Controls.Add(modelBox);

            AddLabel(page, "坐标约定", 22, 150);
            conventionCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            conventionCombo.Items.AddRange(new object[] { "norm1000", "norm1", "pixels" });
            conventionCombo.Location = new Point(190, 146);
            conventionCombo.Size = new Size(160, 28);
            page.Controls.Add(conventionCombo);

            AddLabel(page, "API Key 环境变量", 22, 192);
            apiKeyEnvBox.Location = new Point(190, 188);
            apiKeyEnvBox.Size = new Size(250, 28);
            page.Controls.Add(apiKeyEnvBox);

            streamCheck.Text = "启用流式返回 (stream)";
            streamCheck.AutoSize = true;
            streamCheck.Location = new Point(190, 232);
            page.Controls.Add(streamCheck);

            canDrawCheck.Text = "允许规划绘制 (canDraw)";
            canDrawCheck.AutoSize = true;
            canDrawCheck.Location = new Point(190, 264);
            page.Controls.Add(canDrawCheck);

            Label note = new Label();
            note.Text = "模型服务修改保存后，视觉/grounding 需要重启服务生效；内置 Agent 会在下一轮任务开始时重新读取配置。";
            note.Location = new Point(22, 314);
            note.Size = new Size(570, 48);
            note.ForeColor = Color.FromArgb(107, 114, 128);
            page.Controls.Add(note);

            Button manageModels = new Button();
            manageModels.Text = "打开模型管理（添加 / 删除 / 切换默认）...";
            manageModels.Location = new Point(190, 370);
            manageModels.Size = new Size(300, 32);
            manageModels.Click += new EventHandler(delegate { owner.ShowModelManager(); });
            page.Controls.Add(manageModels);

            string current = cfg.ContainsKey("provider") ? GetStr(cfg, "provider") : "";
            if (current.Length > 0) providerCombo.SelectedItem = current;
            if (providerCombo.SelectedIndex < 0 && providerCombo.Items.Count > 0) providerCombo.SelectedIndex = 0;
            LoadProviderFields();
        }

        private void LoadProviderFields()
        {
            if (providerCombo.SelectedItem == null) return;
            Dictionary<string, object> d = FindProvider(providerCombo.SelectedItem.ToString());
            if (d == null) return;
            baseUrlBox.Text = GetStr(d, "baseUrl");
            modelBox.Text = GetStr(d, "model");
            apiKeyEnvBox.Text = GetStr(d, "apiKeyEnv");
            string conv = GetStr(d, "convention");
            if (conv.Length == 0) conv = "norm1000";
            conventionCombo.SelectedItem = conv;
            if (conventionCombo.SelectedIndex < 0) conventionCombo.SelectedIndex = 0;
            streamCheck.Checked = GetBool(d, "stream", true);
            canDrawCheck.Checked = GetBool(d, "canDraw", false);
        }

        private void BuildAgentsTab(TabPage page)
        {
            Dictionary<string, object> agent = cfg.ContainsKey("agent") ? cfg["agent"] as Dictionary<string, object> : null;
            if (agent == null) agent = new Dictionary<string, object>();

            AddLabel(page, "规划器模型", 22, 22);
            agentProviderCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            agentProviderCombo.Items.Add("(跟随模型服务)");
            foreach (object o in providers)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                if (d != null) agentProviderCombo.Items.Add(GetStr(d, "name"));
            }
            agentProviderCombo.Location = new Point(190, 18);
            agentProviderCombo.Size = new Size(250, 28);
            string chosen = GetStr(agent, "provider");
            if (chosen.Length > 0 && agentProviderCombo.Items.Contains(chosen)) agentProviderCombo.SelectedItem = chosen;
            else agentProviderCombo.SelectedIndex = 0;
            page.Controls.Add(agentProviderCombo);

            AddLabel(page, "规划速度", 22, 62);
            speedCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            speedCombo.Items.AddRange(new object[] { "fast", "balanced", "thorough" });
            speedCombo.Location = new Point(190, 58);
            speedCombo.Size = new Size(160, 28);
            string speed = GetStr(agent, "speed");
            speedCombo.SelectedItem = speed == "balanced" || speed == "thorough" ? speed : "fast";
            page.Controls.Add(speedCombo);

            AddLabel(page, "任务决策器", 22, 102);
            deciderCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            deciderCombo.Items.AddRange(new object[] { "auto", "mcp", "local" });
            deciderCombo.Location = new Point(190, 98);
            deciderCombo.Size = new Size(160, 28);
            string decider = "auto";
            try
            {
                Dictionary<string, object> info = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(owner.GetJson("/agent/decider"));
                string d = GetStr(info, "decider");
                if (d.Length > 0) decider = d;
            }
            catch { }
            deciderCombo.SelectedItem = decider;
            if (deciderCombo.SelectedIndex < 0) deciderCombo.SelectedIndex = 0;
            page.Controls.Add(deciderCombo);

            AddLabel(page, "记忆模型", 22, 142);
            memoryCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            memoryCombo.Items.Add("(默认：跟随规划器)");
            foreach (object o in providers)
            {
                Dictionary<string, object> d = o as Dictionary<string, object>;
                if (d != null) memoryCombo.Items.Add(GetStr(d, "name"));
            }
            memoryCombo.Location = new Point(190, 138);
            memoryCombo.Size = new Size(250, 28);
            string mem = GetStr(agent, "memoryProvider");
            if (mem.Length > 0 && memoryCombo.Items.Contains(mem)) memoryCombo.SelectedItem = mem;
            else memoryCombo.SelectedIndex = 0;
            page.Controls.Add(memoryCombo);

            AddLabel(page, "最大轮数", 22, 182);
            maxTurnsBox.Location = new Point(190, 178);
            maxTurnsBox.Size = new Size(100, 28);
            maxTurnsBox.Text = GetStr(agent, "maxTurns");
            page.Controls.Add(maxTurnsBox);

            AddLabel(page, "连续失败上限", 320, 182, 100);
            failLimitBox.Location = new Point(430, 178);
            failLimitBox.Size = new Size(70, 28);
            failLimitBox.Text = agent.ContainsKey("failLimit") && agent["failLimit"] != null ? agent["failLimit"].ToString() : "3";
            page.Controls.Add(failLimitBox);

            realtimeCheck.Text = "启用实时语音模型 (agent.realtime)";
            realtimeCheck.AutoSize = true;
            realtimeCheck.Location = new Point(190, 218);
            realtimeCheck.Checked = GetBool(agent, "realtime", false);
            page.Controls.Add(realtimeCheck);

            AddLabel(page, "常驻指令", 22, 256);
            instructionsBox.Location = new Point(190, 252);
            instructionsBox.Size = new Size(400, 120);
            instructionsBox.Multiline = true;
            instructionsBox.ScrollBars = ScrollBars.Vertical;
            instructionsBox.Text = GetStr(agent, "instructions");
            page.Controls.Add(instructionsBox);

            Button reset = new Button();
            reset.Text = "清空 Agent 记忆";
            reset.Location = new Point(190, 384);
            reset.Size = new Size(150, 32);
            reset.Click += new EventHandler(delegate
            {
                try
                {
                    owner.PostJson("/agent/memory/reset", "{}");
                    MessageBox.Show(this, "Agent 记忆已清空。", "OpenSkydive", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                catch (Exception ex) { MessageBox.Show(this, ex.Message, "清空失败", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
            });
            page.Controls.Add(reset);

            Label note = new Label();
            note.Text = "常驻指令会追加到内置 Agent 的系统提示词；速度与模型在下一轮任务开始时生效。";
            note.Location = new Point(22, 436);
            note.Size = new Size(570, 22);
            note.ForeColor = Color.FromArgb(107, 114, 128);
            page.Controls.Add(note);
        }

        private void SaveAll()
        {
            string cmd = cmdBox.Text.Trim();
            string stop = stopBox.Text.Trim();
            string voiceKey = voiceBox.Text.Trim();
            uint mods, vk;
            if (!HotkeyUtil.Parse(cmd, out mods, out vk) || !HotkeyUtil.Parse(stop, out mods, out vk) || !HotkeyUtil.Parse(voiceKey, out mods, out vk))
            {
                MessageBox.Show(this, "快捷键格式无效。请使用类似 Ctrl+Space、Ctrl+Alt+Esc、Ctrl+Alt+Space 的格式。", "快捷键格式错误", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            int hideSeconds;
            if (!int.TryParse(hideBox.Text.Trim(), out hideSeconds) || hideSeconds < 5 || hideSeconds > 600)
            {
                MessageBox.Show(this, "HUD 自动隐藏时间必须是 5 到 600 秒。", "格式错误", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            ShellConfig nextShell = new ShellConfig();
            nextShell.CommandHotkey = cmd;
            nextShell.StopHotkey = stop;
            nextShell.VoiceHotkey = voiceKey;
            nextShell.HudAutoHideSeconds = hideSeconds;
            nextShell.OnboardingDone = shell.OnboardingDone;
            nextShell.UpdateRepo = repoBox.Text.Trim();
            nextShell.HudTheme = shell.HudTheme;
            nextShell.HudReasoning = shell.HudReasoning;
            nextShell.FeedbackWebhook = shell.FeedbackWebhook;
            nextShell.HudBackgroundMode = shell.HudBackgroundMode;
            owner.ApplyShellConfig(nextShell);
            if (autoStartCheck.Checked != owner.IsAutoStart()) owner.SetAutoStart(autoStartCheck.Checked);

            if (providerCombo.SelectedItem != null)
            {
                string pname = providerCombo.SelectedItem.ToString();
                Dictionary<string, object> pd = FindProvider(pname);
                if (pd != null)
                {
                    pd["baseUrl"] = baseUrlBox.Text.Trim();
                    pd["model"] = modelBox.Text.Trim();
                    pd["convention"] = conventionCombo.SelectedItem != null ? conventionCombo.SelectedItem.ToString() : "norm1000";
                    pd["apiKeyEnv"] = apiKeyEnvBox.Text.Trim();
                    pd["stream"] = streamCheck.Checked;
                    pd["canDraw"] = canDrawCheck.Checked;
                }
                cfg["provider"] = pname;
            }

            Dictionary<string, object> agent = cfg.ContainsKey("agent") ? cfg["agent"] as Dictionary<string, object> : null;
            if (agent == null)
            {
                agent = new Dictionary<string, object>();
                cfg["agent"] = agent;
            }
            string ap = agentProviderCombo.SelectedIndex > 0 && agentProviderCombo.SelectedItem != null ? agentProviderCombo.SelectedItem.ToString() : "";
            SetOrRemove(agent, "provider", ap);
            agent["speed"] = speedCombo.SelectedItem != null ? speedCombo.SelectedItem.ToString() : "fast";
            SetOrRemove(agent, "instructions", instructionsBox.Text.Trim());
            string mp = memoryCombo.SelectedIndex > 0 && memoryCombo.SelectedItem != null ? memoryCombo.SelectedItem.ToString() : "";
            SetOrRemove(agent, "memoryProvider", mp);
            agent["realtime"] = realtimeCheck.Checked;
            int maxTurns;
            if (int.TryParse(maxTurnsBox.Text.Trim(), out maxTurns) && maxTurns > 0) agent["maxTurns"] = maxTurns;
            else agent.Remove("maxTurns");
            int failLimit;
            if (int.TryParse(failLimitBox.Text.Trim(), out failLimit) && failLimit > 0) agent["failLimit"] = Math.Min(20, failLimit);
            else agent["failLimit"] = 3;

            string error;
            if (!owner.SaveServiceConfig(cfg, out error))
            {
                MessageBox.Show(this, "保存 config.json 失败: " + error, "保存失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            try
            {
                Dictionary<string, object> body = new Dictionary<string, object>();
                body["decider"] = deciderCombo.SelectedItem != null ? deciderCombo.SelectedItem.ToString() : "auto";
                owner.PostJson("/agent/decider", new JavaScriptSerializer().Serialize(body));
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "配置已保存，但更新 decider 失败: " + ex.Message, "部分保存", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            DialogResult = DialogResult.OK;
            Close();
        }
    }

    public class OnboardingForm : Form
    {
        private readonly MainForm owner;
        private readonly RichTextBox report = new RichTextBox();
        private readonly Button recheck = new Button();

        public OnboardingForm(MainForm main)
        {
            owner = main;
            Text = "OpenSkydive 设备与权限检查";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(680, 560);
            Font = new Font("Microsoft YaHei UI", 9.5F);
            BackColor = Color.FromArgb(249, 250, 251);

            Label title = new Label();
            title.Text = "设备与权限检查（Windows）";
            title.Font = new Font("Microsoft YaHei UI", 14F, FontStyle.Bold);
            title.AutoSize = true;
            title.Location = new Point(22, 18);

            Label subtitle = new Label();
            subtitle.Text = "检查 OpenSkydive 服务、UI Automation、窗口捕获、麦克风隐私和语音识别器是否就绪。";
            subtitle.Location = new Point(24, 52);
            subtitle.Size = new Size(630, 24);
            subtitle.ForeColor = Color.FromArgb(75, 85, 99);

            report.Location = new Point(22, 84);
            report.Size = new Size(636, 382);
            report.ReadOnly = true;
            report.BorderStyle = BorderStyle.FixedSingle;
            report.BackColor = Color.White;
            report.Font = new Font("Microsoft YaHei UI", 9F);
            report.Text = "正在自检…";

            recheck.Text = "重新自检";
            recheck.Location = new Point(22, 484);
            recheck.Size = new Size(104, 32);
            recheck.Click += new EventHandler(delegate { RunChecks(); });

            Button mic = new Button();
            mic.Text = "麦克风隐私设置";
            mic.Location = new Point(138, 484);
            mic.Size = new Size(140, 32);
            mic.Click += new EventHandler(delegate { OpenUri("ms-settings:privacy-microphone"); });

            Button sound = new Button();
            sound.Text = "声音设置";
            sound.Location = new Point(290, 484);
            sound.Size = new Size(104, 32);
            sound.Click += new EventHandler(delegate { OpenUri("ms-settings:sound"); });

            Button done = new Button();
            done.Text = "完成";
            done.Location = new Point(554, 484);
            done.Size = new Size(104, 32);
            done.Click += new EventHandler(delegate { Close(); });

            Controls.Add(title);
            Controls.Add(subtitle);
            Controls.Add(report);
            Controls.Add(recheck);
            Controls.Add(mic);
            Controls.Add(sound);
            Controls.Add(done);
            AcceptButton = done;
            Shown += new EventHandler(delegate { RunChecks(); });
            FormClosed += new FormClosedEventHandler(delegate { owner.MarkOnboardingDone(); });
        }

        private void OpenUri(string uri)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(uri);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "无法打开 Windows 设置", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        private void RunChecks()
        {
            recheck.Enabled = false;
            report.Text = "正在自检…";
            ThreadPool.QueueUserWorkItem(delegate
            {
                StringBuilder sb = new StringBuilder();
                sb.AppendLine("OpenSkydive Windows 环境自检");
                sb.AppendLine("========================================");
                sb.AppendLine();
                try
                {
                    string health = owner.GetJson("/health");
                    Dictionary<string, object> h = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(health);
                    sb.AppendLine("[通过] OpenSkydive 服务：" + GetStr(h, "version") + " / 模型 " + GetStr(h, "model"));
                }
                catch (Exception ex)
                {
                    sb.AppendLine("[需处理] OpenSkydive 服务不可达：" + ex.Message);
                    sb.AppendLine("         请运行 windows-start.cmd。");
                }
                string micValue = ReadMicPrivacy();
                sb.AppendLine((micValue == "Allow" ? "[通过] " : "[需处理] ") + "Windows 麦克风隐私：" + (micValue.Length > 0 ? micValue : "未设置/未知"));
                sb.AppendLine((owner.Voice.Available ? "[通过] " : "[需处理] ") + "语音听写：" + owner.Voice.Status);
                sb.AppendLine("[信息] 全局快捷键：" + owner.GetHotkeyStatus());
                sb.AppendLine("[信息] 管理员窗口需由管理员 helper 控制；普通窗口可在后台操作。");
                sb.AppendLine();
                sb.AppendLine("执行器 doctor：");
                string doc = RunDoctor();
                if (doc.Length == 0) sb.AppendLine("  [需处理] 未获得 doctor 输出");
                else
                {
                    string[] lines = doc.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                    int shown = 0;
                    foreach (string line in lines)
                    {
                        if (line.IndexOf("executor[native", StringComparison.OrdinalIgnoreCase) >= 0 || line.IndexOf("vision", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            sb.AppendLine("  " + line.Trim());
                            shown++;
                        }
                    }
                    if (shown == 0) sb.AppendLine("  " + doc.Trim());
                }
                string text = sb.ToString();
                if (!IsDisposed) BeginInvoke(new Action(delegate { report.Text = text; recheck.Enabled = true; }));
            });
        }

        private string RunDoctor()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c openskydive.cmd doctor");
                psi.WorkingDirectory = owner.ProjectRoot;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return "";
                    string output = p.StandardOutput.ReadToEnd();
                    string err = p.StandardError.ReadToEnd();
                    if (!p.WaitForExit(10000)) { try { p.Kill(); } catch { } }
                    return (output + "\n" + err).Trim();
                }
            }
            catch (Exception ex) { return "doctor 运行失败: " + ex.Message; }
        }

        private static string ReadMicPrivacy()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone", false))
                    return k != null ? Convert.ToString(k.GetValue("Value")) : "";
            }
            catch { return ""; }
        }

        private static string GetStr(Dictionary<string, object> d, string key)
        {
            object v;
            return d != null && d.TryGetValue(key, out v) && v != null ? v.ToString() : "";
        }
    }
}
