using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;

namespace OpenSkydiveHud
{
    public class VoiceModelInfo
    {
        public string Id = "";
        public string Name = "";
        public string Badge = "";
        public string State = "idle";
        public string Error = "";
        public bool Installed;
        public bool Streaming;
        public bool Recommended;
        public bool Builtin;
        public double Progress;
        public long Size;

        public string Display
        {
            get
            {
                string s = Name.Length > 0 ? Name : Id;
                if (Installed) s += "  [已安装]";
                else if (State == "downloading") s += "  [下载中 " + (int)Math.Round(Progress * 100) + "%]";
                else if (State == "failed") s += "  [失败]" + (Error.Length > 0 ? " " + Error : "");
                else s += "  [未安装]";
                if (Recommended) s += "  ★推荐";
                return s;
            }
        }
    }

    public static class VoiceModelsApi
    {
        public static string ServiceUrl = "http://127.0.0.1:18790";

        public static List<VoiceModelInfo> List(out string error, out string active, int timeoutMs)
        {
            error = "";
            active = null;
            List<VoiceModelInfo> outList = new List<VoiceModelInfo>();
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ServiceUrl + "/voice/models");
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(sr.ReadToEnd());
                    object v;
                    if (root.TryGetValue("active", out v) && v != null) active = Convert.ToString(v);
                    if (root.TryGetValue("models", out v) && v is IList)
                    {
                        foreach (object o in (IList)v)
                        {
                            Dictionary<string, object> m = o as Dictionary<string, object>;
                            if (m == null) continue;
                            VoiceModelInfo info = new VoiceModelInfo();
                            info.Id = Str(m, "id");
                            info.Name = Str(m, "name");
                            info.Badge = Str(m, "badge");
                            info.State = Str(m, "state");
                            if (info.State.Length == 0) info.State = "idle";
                            info.Error = Str(m, "error");
                            info.Installed = Bool(m, "installed");
                            info.Streaming = Bool(m, "streaming");
                            info.Recommended = Bool(m, "recommended");
                            info.Builtin = Bool(m, "builtin");
                            info.Progress = Num(m, "progress");
                            info.Size = (long)Num(m, "size");
                            outList.Add(info);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                error = ex.Message;
            }
            return outList;
        }

        public static List<VoiceModelInfo> List(out string error)
        {
            string active;
            return List(out error, out active, 1500);
        }

        public static bool Post(string path, Dictionary<string, object> body, out string error, int timeoutMs = 5000)
        {
            error = "";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(ServiceUrl + path);
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                JavaScriptSerializer ser = new JavaScriptSerializer();
                byte[] data = Encoding.UTF8.GetBytes(ser.Serialize(body ?? new Dictionary<string, object>()));
                req.ContentLength = data.Length;
                using (Stream s = req.GetRequestStream()) s.Write(data, 0, data.Length);
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8)) sr.ReadToEnd();
                return true;
            }
            catch (WebException wex)
            {
                try
                {
                    string txt = "";
                    if (wex.Response != null)
                    {
                        using (StreamReader sr = new StreamReader(wex.Response.GetResponseStream(), Encoding.UTF8)) txt = sr.ReadToEnd();
                    }
                    error = txt.Length > 0 ? txt : wex.Message;
                }
                catch { error = wex.Message; }
                return false;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        /// <summary>Installed model to use for preference ("auto", a model id, "whisper", "sapi"). Null when a legacy engine should run.</summary>
        public static VoiceModelInfo Pick(string preference, out string error)
        {
            error = "";
            string pref = (preference ?? "").Trim();
            if (string.Equals(pref, "whisper", StringComparison.OrdinalIgnoreCase) || string.Equals(pref, "sapi", StringComparison.OrdinalIgnoreCase)) return null;
            List<VoiceModelInfo> models = List(out error);
            if (error.Length > 0 || models.Count == 0) return null;
            if (pref.Length > 0 && !string.Equals(pref, "auto", StringComparison.OrdinalIgnoreCase))
            {
                foreach (VoiceModelInfo m in models) if (m.Id == pref && m.Installed) return m;
                return null;
            }
            VoiceModelInfo best = null;
            foreach (VoiceModelInfo m in models)
            {
                if (!m.Installed) continue;
                if (best == null) best = m;
                else if (m.Recommended && !best.Recommended) best = m;
                else if (m.Recommended == best.Recommended && m.Streaming && !best.Streaming) best = m;
            }
            return best;
        }

        /// <summary>Loads the installed model in the service worker so the first take starts at once (upstream /voice/models/load).</summary>
        public static bool Load(string id, out string error)
        {
            Dictionary<string, object> body = new Dictionary<string, object>();
            body["id"] = id;
            return Post("/voice/models/load", body, out error, 90000);
        }

        static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : "";
        }

        static bool Bool(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v is bool && (bool)v;
        }

        static double Num(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return 0;
            double n;
            return double.TryParse(Convert.ToString(v), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out n) ? n : 0;
        }
    }
}
