using System;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace OpenSkydiveHud
{
    public class HudLastRun
    {
        public bool Has { get; set; }
        public bool Ok { get; set; }
        public int Turns { get; set; }
        public int Tools { get; set; }
        public int Ms { get; set; }
        public string Ended { get; set; }
        public string Preview { get; set; }
    }

    // Persists the summary of the most recent run for the HUD idle overview.
    public static class HudLastRunStore
    {
        private static string FilePath
        {
            get { return Path.Combine(ShellConfig.ConfigDir, "hud-last-run.json"); }
        }

        public static HudLastRun Load()
        {
            try
            {
                if (!File.Exists(FilePath)) return null;
                HudLastRun r = new JavaScriptSerializer().Deserialize<HudLastRun>(File.ReadAllText(FilePath, Encoding.UTF8));
                if (r != null) r.Has = true;
                return r;
            }
            catch { return null; }
        }

        public static HudLastRun Record(bool ok, int turns, int tools, int ms, string preview)
        {
            string text = (preview ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
            if (text.Length > 90) text = text.Substring(0, 90) + "…";
            HudLastRun r = new HudLastRun();
            r.Has = true; r.Ok = ok; r.Turns = turns; r.Tools = tools; r.Ms = ms;
            r.Ended = DateTime.Now.ToString("MM-dd HH:mm"); r.Preview = text;
            try
            {
                Directory.CreateDirectory(ShellConfig.ConfigDir);
                File.WriteAllText(FilePath, new JavaScriptSerializer().Serialize(r), new UTF8Encoding(false));
            }
            catch { }
            return r;
        }
    }
}
