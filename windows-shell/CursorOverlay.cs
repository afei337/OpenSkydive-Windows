using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    /// <summary>
    /// Transparent click-through overlay showing one named, coloured cursor per agent_id, like the
    /// upstream app-win CommandBar/Companion/AgentCursorWindow (multi-cursor: several agents acting
    /// at once, each step event moves its own cursor to the global screen point).
    /// </summary>
    public class CursorOverlay : Form
    {
        const int WS_EX_LAYERED = 0x80000;
        const int WS_EX_TRANSPARENT = 0x20;
        const int WS_EX_TOOLWINDOW = 0x80;
        const int WS_EX_NOACTIVATE = 0x8000000;
        const int LifeMs = 2600;
        const int FadeMs = 600;
        const int MaxCursors = 8;

        [StructLayout(LayoutKind.Sequential)]
        struct POINT { public int X, Y; }

        delegate bool EnumMonitorsProc(IntPtr hMonitor, IntPtr hdc, ref RECT lprc, IntPtr data);
        [StructLayout(LayoutKind.Sequential)]
        struct RECT { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")]
        static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
        [DllImport("shcore.dll")]
        static extern int GetScaleFactorForMonitor(IntPtr hMonitor, out int scale);

        class CursorState
        {
            public string Id = "";
            public string Name = "";
            public float X, Y, TX, TY;
            public Color Color;
            public int LastTick;
            public int RippleTick = -10000;
        }

        readonly Dictionary<string, CursorState> cursors = new Dictionary<string, CursorState>();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly Font pillFont = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Bold);
        readonly int[] palette = new int[] {
            0x5B8DEF, 0x22C55E, 0xF59E0B, 0xEF4444, 0xA855F7, 0x14B8A6, 0xEC4899, 0x84CC16
        };
        int nextColor;

        public CursorOverlay()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.Magenta;
            TransparencyKey = Color.Magenta;
            DoubleBuffered = true;
            Bounds = SystemInformation.VirtualScreen;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            timer.Interval = 30;
            timer.Tick += new EventHandler(delegate { Tick(); });
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                return cp;
            }
        }

        // The step event points are physical pixels; this process is DPI-unaware, so convert per monitor.
        static Point ToLogical(int x, int y)
        {
            try
            {
                POINT p = new POINT(); p.X = x; p.Y = y;
                IntPtr mon = MonitorFromPoint(p, 2); // MONITOR_DEFAULTTONEAREST
                int factor = 100;
                if (GetScaleFactorForMonitor(mon, out factor) == 0 && factor > 0)
                {
                    float s = factor / 100f;
                    return new Point((int)Math.Round(x / s), (int)Math.Round(y / s));
                }
            }
            catch { }
            return new Point(x, y);
        }

        public void OnStep(Dictionary<string, object> ev)
        {
            if (ev == null) return;
            int x, y;
            if (!TryPoint(ev, out x, out y)) return;
            string id = Str(ev, "agent_id");
            string name = Str(ev, "agent");
            if (id.Length == 0) id = name.Length > 0 ? name : "agent";
            if (name.Length == 0) name = id.StartsWith("mcp:") ? id.Substring(4) : id;
            Point lp = new Point(x, y); // HUD process is DPI-aware (SetProcessDPIAware): step points are already screen pixels
            CursorState c;
            if (!cursors.TryGetValue(id, out c))
            {
                if (cursors.Count >= MaxCursors)
                {
                    string oldest = null; int oldestTick = int.MaxValue;
                    foreach (KeyValuePair<string, CursorState> kv in cursors)
                        if (kv.Value.LastTick < oldestTick) { oldestTick = kv.Value.LastTick; oldest = kv.Key; }
                    if (oldest != null) cursors.Remove(oldest);
                }
                c = new CursorState();
                c.Id = id;
                c.Name = ClipName(name);
                c.Color = Color.FromArgb(255, Color.FromArgb(palette[nextColor++ % palette.Length]));
                c.X = lp.X; c.Y = lp.Y; c.TX = lp.X; c.TY = lp.Y;
                cursors[id] = c;
            }
            c.Name = ClipName(name);
            c.TX = lp.X; c.TY = lp.Y;
            c.LastTick = Environment.TickCount;
            string action = Str(ev, "action").ToLowerInvariant();
            if (action == "click" || action == "locate_click" || action == "drag") c.RippleTick = Environment.TickCount;
            if (!Visible) ShowOverlay();
            if (!timer.Enabled) timer.Start();
        }

        public void Clear()
        {
            cursors.Clear();
            timer.Stop();
            Invalidate();
        }

        public void ShowOverlay()
        {
            try
            {
                Bounds = SystemInformation.VirtualScreen;
                Show();
            }
            catch { }
        }

        void Tick()
        {
            int now = Environment.TickCount;
            List<string> gone = null;
            foreach (CursorState c in cursors.Values)
            {
                float dx = c.TX - c.X, dy = c.TY - c.Y;
                if (Math.Abs(dx) > 0.5f || Math.Abs(dy) > 0.5f) { c.X += dx * 0.35f; c.Y += dy * 0.35f; }
                else { c.X = c.TX; c.Y = c.TY; }
                if (now - c.LastTick > LifeMs + FadeMs)
                {
                    if (gone == null) gone = new List<string>();
                    gone.Add(c.Id);
                }
            }
            if (gone != null) foreach (string id in gone) cursors.Remove(id);
            Invalidate();
            if (cursors.Count == 0) { timer.Stop(); Invalidate(); }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (cursors.Count == 0) return;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            int now = Environment.TickCount;
            foreach (CursorState c in cursors.Values)
            {
                int age = now - c.LastTick;
                float alpha = 1f;
                if (age > LifeMs) alpha = Math.Max(0f, 1f - (age - LifeMs) / (float)FadeMs);
                if (alpha <= 0f) continue;
                int a = (int)(255 * alpha);

                int rippleAge = now - c.RippleTick;
                if (rippleAge >= 0 && rippleAge < 480)
                {
                    float r = 6 + rippleAge * 0.045f;
                    int ra = (int)(200 * (1f - rippleAge / 480f) * alpha);
                    using (Pen rp = new Pen(Color.FromArgb(Math.Max(0, ra), c.Color), 2f))
                        g.DrawEllipse(rp, c.X - r, c.Y - r, r * 2, r * 2);
                }

                PointF[] arrow = new PointF[] {
                    new PointF(c.X, c.Y), new PointF(c.X, c.Y + 16f), new PointF(c.X + 4.2f, c.Y + 12.2f),
                    new PointF(c.X + 7.2f, c.Y + 18.4f), new PointF(c.X + 9.6f, c.Y + 17.3f),
                    new PointF(c.X + 6.7f, c.Y + 11.2f), new PointF(c.X + 12f, c.Y + 11f)
                };
                using (SolidBrush shadow = new SolidBrush(Color.FromArgb((int)(90 * alpha), 0, 0, 0)))
                {
                    PointF[] sh = new PointF[arrow.Length];
                    for (int i = 0; i < arrow.Length; i++) sh[i] = new PointF(arrow[i].X + 1.2f, arrow[i].Y + 1.5f);
                    g.FillPolygon(shadow, sh);
                }
                using (SolidBrush fill = new SolidBrush(Color.FromArgb(a, c.Color)))
                    g.FillPolygon(fill, arrow);
                using (Pen edge = new Pen(Color.FromArgb(a, 255, 255, 255), 1.4f))
                    g.DrawPolygon(edge, arrow);

                string name = c.Name;
                SizeF sz = g.MeasureString(name, pillFont);
                float pw = sz.Width + 14f, ph = sz.Height + 4f;
                RectangleF pill = new RectangleF(c.X + 12f, c.Y + 18f, pw, ph);
                using (SolidBrush pb = new SolidBrush(Color.FromArgb((int)(235 * alpha), c.Color)))
                    HudDraw.FillRound(g, pill, 7f, Color.FromArgb((int)(235 * alpha), c.Color));
                using (SolidBrush tb = new SolidBrush(Color.FromArgb((int)(255 * alpha), 255, 255, 255)))
                    g.DrawString(name, pillFont, tb, pill.X + 7f, pill.Y + 2f);
            }
        }

        static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }

        static int IntOf(object v)
        {
            if (v == null) return int.MinValue;
            try { return Convert.ToInt32(v); } catch { return int.MinValue; }
        }

        static bool TryPoint(Dictionary<string, object> ev, out int x, out int y)
        {
            x = IntOf(ev.ContainsKey("x") ? ev["x"] : null);
            y = IntOf(ev.ContainsKey("y") ? ev["y"] : null);
            if (x != int.MinValue && y != int.MinValue) return true;
            object pt;
            if (ev.TryGetValue("point", out pt) && pt is IList)
            {
                IList l = (IList)pt;
                if (l.Count >= 2)
                {
                    x = IntOf(l[0]); y = IntOf(l[1]);
                    if (x != int.MinValue && y != int.MinValue) return true;
                }
            }
            x = 0; y = 0;
            return false;
        }

        static string ClipName(string s)
        {
            s = string.IsNullOrEmpty(s) ? "Agent" : s.Trim();
            return s.Length > 18 ? s.Substring(0, 17) + "…" : s;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { try { timer.Dispose(); pillFont.Dispose(); } catch { } }
            base.Dispose(disposing);
        }
    }
}
