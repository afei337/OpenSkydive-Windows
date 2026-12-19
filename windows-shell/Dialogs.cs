using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    public static class AgentConfigStore
    {
        public static string FilePath { get { return Path.Combine(ShellConfig.ConfigDir, "config.json"); } }

        public static Dictionary<string, object> Load()
        {
            try
            {
                if (File.Exists(FilePath))
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    Dictionary<string, object> d = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(FilePath, Encoding.UTF8));
                    if (d != null) return d;
                }
            }
            catch { }
            return new Dictionary<string, object>();
        }

        public static bool Save(Dictionary<string, object> cfg, out string error)
        {
            error = "";
            try
            {
                Directory.CreateDirectory(ShellConfig.ConfigDir);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                File.WriteAllText(FilePath, ser.Serialize(cfg), new UTF8Encoding(false));
                return true;
            }
            catch (Exception ex) { error = ex.Message; return false; }
        }

        public static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }
    }

    public class ModelManagerForm : Form
    {
        private readonly MainForm owner;
        private readonly Dictionary<string, object> cfg;
        private readonly List<Dictionary<string, object>> providers = new List<Dictionary<string, object>>();
        private readonly ListBox list = new ListBox();
        private readonly TextBox nameBox = new TextBox();
        private readonly TextBox modelBox = new TextBox();
        private readonly TextBox baseUrlBox = new TextBox();
        private readonly TextBox apiKeyEnvBox = new TextBox();
        private readonly ComboBox conventionCombo = new ComboBox();
        private readonly TextBox maxTokensBox = new TextBox();
        private readonly TextBox timeoutBox = new TextBox();
        private readonly CheckBox streamCheck = new CheckBox();
        private readonly CheckBox canDrawCheck = new CheckBox();
        private readonly CheckBox realtimeCheck = new CheckBox();
        private readonly CheckBox chatVideoCheck = new CheckBox();
        private readonly Label status = new Label();
        private bool loading;
        private bool changed;

        public ModelManagerForm(MainForm main)
        {
            owner = main;
            cfg = AgentConfigStore.Load();
            object po;
            if (cfg.TryGetValue("providers", out po) && po is IList)
                foreach (object o in (IList)po) { Dictionary<string, object> d = o as Dictionary<string, object>; if (d != null) providers.Add(d); }

            Text = "OpenSkydive 模型管理";
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
            ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(700, 520); Font = new Font("Microsoft YaHei UI", 9.5F);
            BackColor = Color.FromArgb(249, 250, 251);

            Label l0 = new Label(); l0.Text = "已接入的模型"; l0.AutoSize = true; l0.Location = new Point(20, 18);
            Controls.Add(l0);
            list.Location = new Point(20, 44); list.Size = new Size(210, 390); list.IntegralHeight = false;
            list.SelectedIndexChanged += new EventHandler(delegate { LoadFields(); });
            Controls.Add(list);

            Button add = MakeButton("新增", 20, 450, 96); add.Click += new EventHandler(delegate { AddProvider(); });
            Button del = MakeButton("删除", 124, 450, 96); del.Click += new EventHandler(delegate { DeleteProvider(); });

            AddField("名称", 250, 24, nameBox, 390, 26, 280);
            AddField("模型 ID", 250, 64, modelBox, 390, 66, 280);
            AddField("Base URL", 250, 104, baseUrlBox, 390, 106, 280);
            AddField("API Key 环境变量", 250, 144, apiKeyEnvBox, 390, 146, 280);

            Label lc = new Label(); lc.Text = "坐标约定"; lc.AutoSize = true; lc.Location = new Point(250, 188); Controls.Add(lc);
            conventionCombo.DropDownStyle = ComboBoxStyle.DropDownList;
            conventionCombo.Items.AddRange(new object[] { "pixels", "norm1000", "norm1" });
            conventionCombo.Location = new Point(390, 184); conventionCombo.Size = new Size(120, 28);
            Controls.Add(conventionCombo);

            AddField("最大输出 tokens", 520, 188, maxTokensBox, 520, 210, 100, 100);
            AddField("超时 ms", 250, 228, timeoutBox, 390, 226, 100);

            streamCheck.Text = "流式返回 (stream)"; streamCheck.AutoSize = true; streamCheck.Location = new Point(250, 268); Controls.Add(streamCheck);
            canDrawCheck.Text = "允许规划绘画 (canDraw)"; canDrawCheck.AutoSize = true; canDrawCheck.Location = new Point(430, 268); Controls.Add(canDrawCheck);
            realtimeCheck.Text = "实时模型（Gemini Live WebSocket）"; realtimeCheck.AutoSize = true; realtimeCheck.Location = new Point(250, 292); Controls.Add(realtimeCheck);
            chatVideoCheck.Text = "每轮附带最新帧（Chat）"; chatVideoCheck.AutoSize = true; chatVideoCheck.Location = new Point(430, 292); Controls.Add(chatVideoCheck);

            Label note = new Label();
            note.Text = "支持 OpenAI 兼容接口与 Gemini Live。API Key 填环境变量名（AGENT2API_KEY / GEMINI_API_KEY）。实时模型：gemini-3.1-flash-live-preview，Base URL 留空，并在「设置→代理」勾选启用。Chat 模型可勾「每轮附带最新帧」。保存后热重载。";
            note.Location = new Point(250, 316); note.Size = new Size(420, 70); note.ForeColor = Color.FromArgb(107, 114, 128);
            Controls.Add(note);

            status.Location = new Point(250, 388); status.Size = new Size(420, 30); status.ForeColor = Color.FromArgb(37, 99, 235);
            Controls.Add(status);

            Button test = MakeButton("测试连接", 250, 430, 100); test.Click += new EventHandler(delegate { TestConnection(); });
            Button save = MakeButton("保存此模型", 358, 430, 112); save.Click += new EventHandler(delegate { SaveCurrent(); status.Text = "已保存。"; RefreshList(list.SelectedIndex); });
            Button def = MakeButton("设为默认", 478, 430, 100); def.Click += new EventHandler(delegate { SetDefault(); });
            Button close = MakeButton("关闭", 586, 430, 94); close.Click += new EventHandler(delegate { Close(); });
            CancelButton = close;

            RefreshList(0);
            FormClosing += new FormClosingEventHandler(delegate(object s, FormClosingEventArgs e)
            {
                if (!SaveAll()) e.Cancel = true;
            });
        }

        private Button MakeButton(string text, int x, int y, int w)
        {
            Button b = new Button(); b.Text = text; b.Location = new Point(x, y); b.Size = new Size(w, 30); Controls.Add(b); return b;
        }

        private void AddField(string label, int lx, int ly, TextBox box, int bx, int by, int bw, int extraWidth = 0)
        {
            Label l = new Label(); l.Text = label; l.AutoSize = true; l.Location = new Point(lx, ly); Controls.Add(l);
            box.Location = new Point(bx, by); box.Size = new Size(bw, 26); Controls.Add(box);
        }

        private Dictionary<string, object> Current
        {
            get { return list.SelectedIndex >= 0 && list.SelectedIndex < providers.Count ? providers[list.SelectedIndex] : null; }
        }

        private void RefreshList(int select)
        {
            loading = true;
            list.Items.Clear();
            foreach (Dictionary<string, object> d in providers) list.Items.Add(AgentConfigStore.Str(d, "name"));
            if (list.Items.Count > 0)
            {
                if (select < 0) select = 0;
                if (select >= list.Items.Count) select = list.Items.Count - 1;
                list.SelectedIndex = select;
            }
            loading = false;
            LoadFields();
        }

        private void LoadFields()
        {
            if (loading) return;
            Dictionary<string, object> d = Current;
            if (d == null)
            {
                nameBox.Text = modelBox.Text = baseUrlBox.Text = apiKeyEnvBox.Text = maxTokensBox.Text = timeoutBox.Text = "";
                return;
            }
            nameBox.Text = AgentConfigStore.Str(d, "name");
            modelBox.Text = AgentConfigStore.Str(d, "model");
            baseUrlBox.Text = AgentConfigStore.Str(d, "baseUrl");
            apiKeyEnvBox.Text = AgentConfigStore.Str(d, "apiKeyEnv");
            string conv = AgentConfigStore.Str(d, "convention"); if (conv.Length == 0) conv = "pixels";
            conventionCombo.SelectedItem = conv; if (conventionCombo.SelectedIndex < 0) conventionCombo.SelectedIndex = 0;
            maxTokensBox.Text = d.ContainsKey("agentMaxTokens") && d["agentMaxTokens"] != null ? d["agentMaxTokens"].ToString() : "";
            timeoutBox.Text = d.ContainsKey("timeoutMs") && d["timeoutMs"] != null ? d["timeoutMs"].ToString() : "";
            object v;
            streamCheck.Checked = !d.TryGetValue("stream", out v) || !(v is bool) || (bool)v;
            canDrawCheck.Checked = d.TryGetValue("canDraw", out v) && v is bool && (bool)v;
            realtimeCheck.Checked = AgentConfigStore.Str(d, "realtime") == "gemini-live";
            chatVideoCheck.Checked = d.ContainsKey("video") ? !(d["video"] is bool && (bool)d["video"] == false) : realtimeCheck.Checked;
        }

        private bool SaveCurrent()
        {
            Dictionary<string, object> d = Current;
            if (d == null) return true;
            string name = nameBox.Text.Trim();
            if (name.Length == 0) { status.Text = "名称不能为空。"; return false; }
            foreach (Dictionary<string, object> other in providers)
                if (other != d && AgentConfigStore.Str(other, "name") == name) { status.Text = "已存在同名模型：" + name; return false; }
            d["name"] = name;
            d["model"] = modelBox.Text.Trim();
            d["baseUrl"] = baseUrlBox.Text.Trim();
            if (apiKeyEnvBox.Text.Trim().Length > 0) d["apiKeyEnv"] = apiKeyEnvBox.Text.Trim(); else d.Remove("apiKeyEnv");
            d["convention"] = conventionCombo.SelectedItem != null ? conventionCombo.SelectedItem.ToString() : "pixels";
            d["stream"] = streamCheck.Checked;
            d["canDraw"] = canDrawCheck.Checked;
            if (realtimeCheck.Checked) d["realtime"] = "gemini-live";
            else if (AgentConfigStore.Str(d, "realtime") == "gemini-live") d.Remove("realtime");
            if (chatVideoCheck.Checked) { if (!(d.ContainsKey("video") && d["video"] is Dictionary<string, object>)) d["video"] = true; }
            else d["video"] = false;
            int n;
            if (int.TryParse(maxTokensBox.Text.Trim(), out n) && n > 0) d["agentMaxTokens"] = n; else d.Remove("agentMaxTokens");
            if (int.TryParse(timeoutBox.Text.Trim(), out n) && n > 0) d["timeoutMs"] = n; else d.Remove("timeoutMs");
            changed = true;
            return true;
        }

        private void AddProvider()
        {
            if (!SaveCurrent()) return;
            string baseName = "new-model";
            string name = baseName; int n = 2;
            while (NameExists(name)) name = baseName + "-" + (n++);
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["name"] = name; d["baseUrl"] = "http://127.0.0.1:3071/v1"; d["model"] = "";
            d["convention"] = "pixels"; d["stream"] = true; d["canDraw"] = true;
            d["agentMaxTokens"] = 32768; d["timeoutMs"] = 300000;
            providers.Add(d);
            changed = true;
            RefreshList(providers.Count - 1);
            nameBox.Focus(); nameBox.SelectAll();
        }

        private bool NameExists(string name)
        {
            foreach (Dictionary<string, object> d in providers) if (AgentConfigStore.Str(d, "name") == name) return true;
            return false;
        }

        private void DeleteProvider()
        {
            Dictionary<string, object> d = Current;
            if (d == null) return;
            if (MessageBox.Show(this, "确定删除模型 \"" + AgentConfigStore.Str(d, "name") + "\" 吗？", "模型管理", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            string name = AgentConfigStore.Str(d, "name");
            providers.Remove(d);
            changed = true;
            if (providers.Count == 0)
            {
                status.Text = "至少需要保留一个模型。";
                providers.Add(d);
                return;
            }
            if (AgentConfigStore.Str(cfg, "provider") == name)
            {
                cfg["provider"] = AgentConfigStore.Str(providers[0], "name");
            }
            RefreshList(Math.Min(list.SelectedIndex, providers.Count - 1));
        }

        private void SetDefault()
        {
            if (!SaveCurrent()) return;
            string name = nameBox.Text.Trim();
            cfg["provider"] = name;
            object ao;
            Dictionary<string, object> agent = null;
            if (cfg.TryGetValue("agent", out ao)) agent = ao as Dictionary<string, object>;
            if (agent == null) { agent = new Dictionary<string, object>(); cfg["agent"] = agent; }
            agent["provider"] = name;
            changed = true;
            status.Text = "已设为默认模型：" + name;
        }

        private void TestConnection()
        {
            string url = baseUrlBox.Text.Trim().TrimEnd('/');
            string env = apiKeyEnvBox.Text.Trim();
            status.Text = "正在测试连接…";
            ThreadPool.QueueUserWorkItem(delegate
            {
                string msg;
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url + "/models");
                    req.Method = "GET"; req.Proxy = null; req.Timeout = 6000; req.ReadWriteTimeout = 6000;
                    if (env.Length > 0) { string key = Environment.GetEnvironmentVariable(env); if (!string.IsNullOrEmpty(key)) req.Headers["Authorization"] = "Bearer " + key; }
                    using (WebResponse resp = req.GetResponse())
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = sr.ReadToEnd();
                        msg = "连接成功：HTTP " + (int)((HttpWebResponse)resp).StatusCode + "，返回 " + body.Length + " 字节。";
                    }
                }
                catch (Exception ex) { msg = "连接失败：" + ex.Message; }
                if (!IsDisposed) BeginInvoke(new Action(delegate { status.Text = msg; }));
            });
        }

        private bool SaveAll()
        {
            if (!SaveCurrent()) return false;
            List<object> arr = new List<object>();
            foreach (Dictionary<string, object> d in providers) arr.Add(d);
            cfg["providers"] = arr;
            object ao;
            Dictionary<string, object> agent = null;
            if (cfg.TryGetValue("agent", out ao)) agent = ao as Dictionary<string, object>;
            if (agent != null && providers.Count > 0)
            {
                string ap = AgentConfigStore.Str(agent, "provider");
                if (!NameExists(ap)) agent["provider"] = AgentConfigStore.Str(cfg, "provider");
            }
            string err;
            if (!AgentConfigStore.Save(cfg, out err))
            {
                MessageBox.Show(this, "保存 config.json 失败：" + err, "保存失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
            if (changed || true) owner.ReloadConfigAndRefresh();
            return true;
        }
    }

    public class FeedbackForm : Form
    {
        // After deploying feedback-worker, put its URL here (or leave empty and let the user fill the
        // "反馈服务地址" field once; the value is saved in shell.json FeedbackWebhook).
        private const string DefaultFeedbackApi = "https://openskydive-feedback.afei337.workers.dev/feedback";
        private readonly MainForm owner;
        private readonly ComboBox typeBox = new ComboBox();
        private readonly TextBox bodyBox = new TextBox();
        private readonly CheckBox attachLog = new CheckBox();
        private readonly TextBox webhookBox = new TextBox();
        private readonly Label status = new Label();

        public FeedbackForm(MainForm main)
        {
            owner = main;
            Text = "OpenSkydive 意见反馈";
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
            ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(620, 472); Font = new Font("Microsoft YaHei UI", 9.5F);
            BackColor = Color.FromArgb(249, 250, 251);

            Label title = new Label(); title.Text = "意见反馈"; title.Font = new Font("Microsoft YaHei UI", 13F, FontStyle.Bold); title.AutoSize = true; title.Location = new Point(22, 16); Controls.Add(title);
            Label lt = new Label(); lt.Text = "反馈内容"; lt.AutoSize = true; lt.Location = new Point(22, 58); Controls.Add(lt);
            typeBox.DropDownStyle = ComboBoxStyle.DropDownList; typeBox.Items.AddRange(new object[] { "问题反馈", "功能建议", "其他" }); typeBox.SelectedIndex = 0;
            typeBox.Location = new Point(92, 54); typeBox.Size = new Size(130, 28); Controls.Add(typeBox);

            bodyBox.Multiline = true; bodyBox.ScrollBars = ScrollBars.Vertical; bodyBox.Location = new Point(22, 92); bodyBox.Size = new Size(576, 140);
            bodyBox.Text = ""; Controls.Add(bodyBox);

            attachLog.Text = "附带最近一次运行日志（自动隐藏密钥）"; attachLog.AutoSize = true; attachLog.Checked = true; attachLog.Location = new Point(22, 244); Controls.Add(attachLog);

            Label note = new Label();
            note.Text = "填写反馈服务地址（Cloudflare Worker 中转）后，点“提交”会直接在 GitHub 创建 Issue；留空时打开预填好的 GitHub Issue 页面。";
            note.Location = new Point(22, 272); note.Size = new Size(576, 36); note.ForeColor = Color.FromArgb(107, 114, 128); Controls.Add(note);

            Label lw = new Label(); lw.Text = "反馈服务地址（可选）"; lw.AutoSize = true; lw.Location = new Point(22, 320); Controls.Add(lw);
            webhookBox.Location = new Point(160, 316); webhookBox.Size = new Size(438, 28);
            webhookBox.Text = owner.GetShellConfig().FeedbackWebhook ?? "";
            if (webhookBox.Text.Length == 0 && DefaultFeedbackApi.Length > 0) webhookBox.Text = DefaultFeedbackApi;
            Controls.Add(webhookBox);

            status.Location = new Point(22, 356); status.Size = new Size(576, 40); status.ForeColor = Color.FromArgb(37, 99, 235); Controls.Add(status);

            Button submit = new Button(); submit.Text = "提交"; submit.Location = new Point(340, 416); submit.Size = new Size(84, 32);
            submit.Click += new EventHandler(delegate { Submit(); }); Controls.Add(submit);
            Button copy = new Button(); copy.Text = "复制内容"; copy.Location = new Point(432, 416); copy.Size = new Size(84, 32);
            copy.Click += new EventHandler(delegate { try { Clipboard.SetText(BuildContent()); status.Text = "已复制到剪贴板。"; } catch (Exception ex) { status.Text = "复制失败：" + ex.Message; } }); Controls.Add(copy);
            Button close = new Button(); close.Text = "关闭"; close.Location = new Point(524, 416); close.Size = new Size(84, 32);
            close.Click += new EventHandler(delegate { Close(); }); Controls.Add(close);
            AcceptButton = submit;
            CancelButton = close;
        }

        private string BuildContent()
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("【" + typeBox.SelectedItem + "】");
            sb.AppendLine(bodyBox.Text.Trim());
            sb.AppendLine();
            sb.AppendLine("版本：" + MainForm.AppVersion + "　系统：" + Environment.OSVersion.VersionString + "　时间：" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            if (attachLog.Checked)
            {
                try
                {
                    string logFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenSkydive", "openskydive.log");
                    if (File.Exists(logFile))
                    {
                        string[] lines = File.ReadAllLines(logFile, Encoding.UTF8);
                        int from = Math.Max(0, lines.Length - 30);
                        sb.AppendLine(); sb.AppendLine("最近日志：");
                        for (int i = from; i < lines.Length; i++)
                        {
                            string line = lines[i];
                            if (line.Length > 300) line = line.Substring(0, 300) + "…";
                            sb.AppendLine(line);
                        }
                    }
                }
                catch { }
            }
            string s = sb.ToString();
            s = Regex.Replace(s, @"sk-[A-Za-z0-9_\-]{8,}", "sk-***");
            s = Regex.Replace(s, @"(?i)(bearer\s+)[A-Za-z0-9._\-]{8,}", "$1***");
            s = Regex.Replace(s, @"(?i)(api[_-]?key\s*[=:]\s*)\S+", "$1***");
            if (s.Length > 6000) s = s.Substring(0, 6000) + "…";
            return s;
        }

        private void Submit()
        {
            if (bodyBox.Text.Trim().Length == 0) { status.Text = "请先填写反馈内容。"; bodyBox.Focus(); return; }
            ShellConfig sc = owner.GetShellConfig();
            sc.FeedbackWebhook = webhookBox.Text.Trim();
            sc.Save();
            string content = BuildContent();
            string webhook = sc.FeedbackWebhook;
            if (webhook.Length > 0)
            {
                status.Text = "正在提交反馈…";
                string type = typeBox.SelectedItem.ToString();
                ThreadPool.QueueUserWorkItem(delegate
                {
                    string msg;
                    try
                    {
                        JavaScriptSerializer ser = new JavaScriptSerializer();
                        Dictionary<string, object> payload = new Dictionary<string, object>();
                        payload["type"] = type; payload["text"] = bodyBox.Text.Trim(); payload["content"] = content; payload["version"] = MainForm.AppVersion;
                        byte[] data = Encoding.UTF8.GetBytes(ser.Serialize(payload));
                        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(webhook);
                        req.Method = "POST"; req.ContentType = "application/json; charset=utf-8"; req.Proxy = null; req.Timeout = 10000; req.ReadWriteTimeout = 10000;
                        using (Stream s = req.GetRequestStream()) s.Write(data, 0, data.Length);
                        using (WebResponse resp = req.GetResponse())
                        using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                        {
                            string reply = sr.ReadToEnd();
                            string issueUrl = "", number = "";
                            try
                            {
                                Dictionary<string, object> res = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(reply);
                                if (res != null)
                                {
                                    if (res.ContainsKey("issue_url") && res["issue_url"] != null) issueUrl = res["issue_url"].ToString();
                                    if (res.ContainsKey("number") && res["number"] != null) number = res["number"].ToString();
                                }
                            }
                            catch { }
                            msg = issueUrl.Length > 0 ? "已提交到 GitHub Issues" + (number.Length > 0 ? "（#" + number + "）" : "") + "。谢谢反馈！" : "已提交反馈（HTTP " + (int)((HttpWebResponse)resp).StatusCode + "）。谢谢反馈！";
                        }
                    }
                    catch (Exception ex) { msg = "提交失败：" + ex.Message + "（可留空地址改用 GitHub 页面提交）"; }
                    if (!IsDisposed) BeginInvoke(new Action(delegate { status.Text = msg; }));
                });
                return;
            }
            string repo = (sc.UpdateRepo ?? "").Trim();
            if (repo.Length == 0) repo = "afei337/OpenSkydive-Windows";
            string title = "[反馈] " + typeBox.SelectedItem + " - " + (bodyBox.Text.Trim().Length > 36 ? bodyBox.Text.Trim().Substring(0, 36) : bodyBox.Text.Trim());
            string url = "https://github.com/" + repo + "/issues/new?title=" + Uri.EscapeDataString(title) + "&body=" + Uri.EscapeDataString(content);
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); status.Text = "已在浏览器打开预填的 GitHub Issue 页面。"; }
            catch (Exception ex) { status.Text = "打开浏览器失败：" + ex.Message; }
        }
    }
}
