using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    public enum HudItemKind { User, Thinking, Step, Answer, Notice }

    public class HudItem
    {
        public HudItemKind Kind;
        public string Title = "";
        public string Arg = "";
        public string Sub = "";
        public string Meta = "";
        public string Text = "";
        public string Icon = "pen";
        public string State = "ok"; // ok | active | failed
        public int Ms;
        public int Tokens;
        public int Height;
        public bool Open;
        public int StartTick;
        public int TotalMs;
    }

    public class HudTimeline : Panel
    {
        private readonly HudForm host;
        public readonly List<HudItem> Items = new List<HudItem>();
        private readonly Dictionary<HudItem, RectangleF> thinkHits = new Dictionary<HudItem, RectangleF>();
        private readonly VScrollBar bar = new VScrollBar();
        private int scrollY;
        private int contentHeight;

        public HudTimeline(HudForm h)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.StandardClick | ControlStyles.StandardDoubleClick, true);
            DoubleBuffered = true;
            AutoScroll = false;
            BackColor = h.P.Bg;
            TabStop = false;
            bar.Width = 16;
            bar.Minimum = 0;
            bar.Visible = false;
            bar.Scroll += new ScrollEventHandler(delegate(object s, ScrollEventArgs e) { scrollY = -bar.Value; Invalidate(); });
            Controls.Add(bar);
            Resize += new EventHandler(delegate { bar.Location = new Point(Math.Max(0, ClientSize.Width - 17), 0); bar.Height = ClientSize.Height; SyncBar(); });
        }

        private int MaxScroll { get { return Math.Max(0, contentHeight - ClientSize.Height); } }

        private void SyncBar()
        {
            int over = MaxScroll;
            bar.Visible = over > 0;
            bar.LargeChange = Math.Max(1, ClientSize.Height);
            bar.SmallChange = 60;
            bar.Maximum = over + bar.LargeChange - 1;
            int maxVal = Math.Max(0, bar.Maximum - bar.LargeChange + 1);
            if (bar.Value > maxVal) bar.Value = maxVal;
            scrollY = -bar.Value;
        }

        public void WheelBy(int delta)
        {
            if (MaxScroll <= 0) return;
            int maxVal = Math.Max(0, bar.Maximum - bar.LargeChange + 1);
            int nv = Math.Max(0, Math.Min(maxVal, bar.Value - (delta / 120) * 90));
            if (nv != bar.Value) { bar.Value = nv; scrollY = -nv; Invalidate(); }
        }

        private Font FBold { get { return host.FontBold; } }
        private Font FBody { get { return host.FontBody; } }
        private Font FSmall { get { return host.FontSmall; } }
        private Font FMono { get { return host.FontMono; } }
        private int WrapWidth { get { return Math.Max(120, ClientSize.Width - 36); } }

        private int TextHeight(string text, Font f, int width)
        {
            if (string.IsNullOrEmpty(text) || width <= 10) return 0;
            return TextRenderer.MeasureText(text, f, new Size(width, int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.NoPadding).Height;
        }

        public void Relayout(bool scrollToEnd)
        {
            int oldMax = Math.Max(0, bar.Maximum - bar.LargeChange + 1);
            bool atBottom = bar.Value >= oldMax - 4;
            int w = WrapWidth;
            int y = 6;
            foreach (HudItem it in Items)
            {
                int h;
                if (it.Kind == HudItemKind.User)
                {
                    int bw = Math.Min(w - 20, 520);
                    int th = TextHeight(it.Text, FBody, bw - 24);
                    h = Math.Max(38, th + 16) + 8;
                }
                else if (it.Kind == HudItemKind.Thinking)
                {
                    h = 34 + 6;
                    if (it.Open)
                    {
                        int th = TextHeight(it.Text, FSmall, w - 28);
                        h += 8 + Math.Min(th, 130) + 10;
                    }
                }
                else if (it.Kind == HudItemKind.Step)
                {
                    int sh = string.IsNullOrEmpty(it.Sub) ? 0 : 4 + TextHeight(it.Sub, FSmall, w - 64);
                    h = 10 + 22 + sh + (it.State == "active" ? 10 : 0) + 9;
                }
                else if (it.Kind == HudItemKind.Answer)
                {
                    h = TextHeight(it.Text, FBody, w - 26) + 20 + 8;
                }
                else
                {
                    h = TextHeight(it.Text, FSmall, w - 24) + 18 + 8;
                }
                it.Height = Math.Max(h, 34);
                y += it.Height;
            }
            contentHeight = y + 8;
            bar.Location = new Point(Math.Max(0, ClientSize.Width - 17), 0);
            bar.Height = ClientSize.Height;
            SyncBar();
            if (scrollToEnd || atBottom) ScrollToEnd(); else { scrollY = -bar.Value; Invalidate(); }
        }

        public void ScrollToEnd()
        {
            int maxVal = Math.Max(0, bar.Maximum - bar.LargeChange + 1);
            bar.Value = maxVal;
            scrollY = -bar.Value;
            Invalidate();
        }

        public void AddItem(HudItem it, bool scroll)
        {
            Items.Add(it);
            Relayout(scroll);
            host.SyncIdleOverview();
        }

        public void RefreshView()
        {
            Relayout(false);
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            PointF p = new PointF(e.X, e.Y - scrollY);
            foreach (KeyValuePair<HudItem, RectangleF> kv in thinkHits)
            {
                if (kv.Value.Contains(p))
                {
                    kv.Key.Open = !kv.Key.Open;
                    Relayout(false);
                    return;
                }
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            thinkHits.Clear();
            int w = WrapWidth;
            int x = 18;
            int y = 6 + scrollY;
            int tick = Environment.TickCount;

            foreach (HudItem it in Items)
            {
                RectangleF card = new RectangleF(x, y, w, it.Height - 6);
                if (it.Kind == HudItemKind.User)
                {
                    int bw = Math.Min(w - 20, 520);
                    Size sz = TextRenderer.MeasureText(it.Text, FBody, new Size(bw - 24, int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
                    int boxW = Math.Min(bw, sz.Width + 24);
                    int boxH = Math.Max(34, sz.Height + 16);
                    RectangleF box = new RectangleF(x + w - boxW, y + 2, boxW, boxH);
                    HudDraw.FillRound(g, box, 12, p.Bubble);
                    HudDraw.StrokeRound(g, box, 12, p.Line, 1f);
                    TextRenderer.DrawText(g, it.Text, FBody, new Rectangle((int)box.X + 12, (int)box.Y + 8, boxW - 24, boxH - 16), p.Text, TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
                }
                else if (it.Kind == HudItemKind.Thinking)
                {
                    HudDraw.FillRound(g, card, 12, p.Card);
                    HudDraw.StrokeRound(g, card, 12, p.Line, 1f);
                    thinkHits[it] = new RectangleF(card.X, card.Y, card.Width, 34);
                    float ix = card.X + 12, iy = card.Y + 11;
                    if (it.State == "active")
                    {
                        using (Pen pen = new Pen(p.Accent, 1.8f))
                        {
                            pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                            g.DrawArc(pen, ix, iy, 12, 12, (tick / 6) % 360, 250);
                        }
                    }
                    else
                    {
                        Color sc = it.State == "failed" ? p.Danger : p.Ok;
                        HudDraw.FillRound(g, new RectangleF(ix - 2, iy - 2, 16, 16), 5, Color.FromArgb(30, sc));
                        HudDraw.DrawIcon(g, it.State == "failed" ? "x" : "check", new RectangleF(ix + 1, iy + 1, 10, 10), sc);
                    }
                    TextRenderer.DrawText(g, it.Title, FBold, new Rectangle((int)card.X + 36, (int)card.Y + 7, w - 190, 22), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                    TextRenderer.DrawText(g, it.Meta, FMono, new Rectangle((int)(card.Right - 196), (int)card.Y + 7, 180, 22), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.Right | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                    using (Pen pen = new Pen(p.Dim, 1.5f))
                    {
                        pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                        float cx = card.Right - 15, cy = card.Y + 17;
                        if (it.Open) g.DrawLines(pen, new PointF[] { new PointF(cx - 4, cy + 2), new PointF(cx, cy - 2), new PointF(cx + 4, cy + 2) });
                        else g.DrawLines(pen, new PointF[] { new PointF(cx - 4, cy - 2), new PointF(cx, cy + 2), new PointF(cx + 4, cy - 2) });
                    }
                    if (it.Open)
                    {
                        using (Pen pen = new Pen(p.Line, 1f)) { pen.DashStyle = DashStyle.Dash; g.DrawLine(pen, card.X + 12, card.Y + 34, card.Right - 12, card.Y + 34); }
                        Rectangle body = new Rectangle((int)card.X + 14, (int)card.Y + 40, w - 28, Math.Max(10, it.Height - 52));
                        TextRenderer.DrawText(g, it.Text.Length > 0 ? it.Text : "正在分析任务…", FSmall, body, p.Muted, TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                        if (it.State == "active")
                        {
                            RectangleF br = new RectangleF(card.X + 14, card.Bottom - 9, card.Width - 28, 3);
                            HudDraw.FillRound(g, br, 2, p.Line);
                            float sw = 64;
                            float sx = br.X + ((tick / 6) % (int)Math.Max(1, br.Width - sw));
                            HudDraw.FillRound(g, new RectangleF(sx, br.Y, sw, 3), 2, p.Accent);
                        }
                    }
                }
                else if (it.Kind == HudItemKind.Step)
                {
                    HudDraw.FillRound(g, card, 11, p.Card);
                    HudDraw.StrokeRound(g, card, 11, p.Line, 1f);
                    Color sc = it.State == "failed" ? p.Danger : (it.State == "active" ? p.Accent : p.Ok);
                    HudDraw.FillRound(g, new RectangleF(card.X + 10, card.Y + 9, 20, 20), 7, Color.FromArgb(34, sc));
                    if (it.State == "active")
                    {
                        HudDraw.DrawIcon(g, it.Icon, new RectangleF(card.X + 14f, card.Y + 13f, 12f, 12f), sc);
                    }
                    else HudDraw.DrawIcon(g, it.State == "failed" ? "x" : "check", new RectangleF(card.X + 15, card.Y + 14, 11, 11), sc);
                    TextRenderer.DrawText(g, it.Title, FBold, new Rectangle((int)card.X + 38, (int)card.Y + 8, 150, 22), p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                    TextRenderer.DrawText(g, it.Arg, FMono, new Rectangle((int)card.X + 126, (int)card.Y + 8, w - 220, 22), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                    string ms = it.State == "active" ? "处理中" : (it.Ms > 0 ? (it.Ms / 1000.0).ToString("0.0") + "s" : "");
                    TextRenderer.DrawText(g, ms, FMono, new Rectangle((int)card.Right - 78, (int)card.Y + 8, 64, 22), p.Dim, TextFormatFlags.VerticalCenter | TextFormatFlags.Right | TextFormatFlags.NoPadding);
                    if (!string.IsNullOrEmpty(it.Sub))
                    {
                        Rectangle sr = new Rectangle((int)card.X + 38, (int)card.Y + 31, w - 52, (int)(card.Height - 34));
                        TextRenderer.DrawText(g, it.Sub, FSmall, sr, p.Muted, TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                    }
                    if (it.State == "active")
                    {
                        RectangleF br = new RectangleF(card.X + 38, card.Bottom - 10, card.Width - 54, 4);
                        HudDraw.FillRound(g, br, 3, p.Line);
                        if (it.TotalMs > 0 && it.StartTick > 0)
                        {
                            float pct = Math.Max(0f, Math.Min(1f, (Environment.TickCount - it.StartTick) / (float)it.TotalMs));
                            HudDraw.FillRound(g, new RectangleF(br.X, br.Y, Math.Max(4f, br.Width * pct), 4), 3, p.Accent);
                        }
                        else
                        {
                            int span = Math.Max(1, (int)br.Width - 90);
                            float sx = br.X + ((tick / 7) % span);
                            HudDraw.FillRound(g, new RectangleF(sx, br.Y, 90, 4), 3, p.Accent);
                        }
                    }
                }
                else if (it.Kind == HudItemKind.Answer)
                {
                    Color bc = it.State == "failed" ? Color.FromArgb(26, p.Danger) : (it.State == "ok" ? Color.FromArgb(24, p.Ok) : p.Card);
                    Color lc = it.State == "failed" ? Color.FromArgb(110, p.Danger) : (it.State == "ok" ? Color.FromArgb(100, p.Ok) : p.Line);
                    HudDraw.FillRound(g, card, 12, bc);
                    HudDraw.StrokeRound(g, card, 12, lc, 1f);
                    Rectangle tr = new Rectangle((int)card.X + 13, (int)card.Y + 10, w - 26, (int)Math.Max(18f, card.Height - 20f));
                    TextRenderer.DrawText(g, it.Text.Length > 0 ? it.Text : " ", FBody, tr, p.Text, TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
                }
                else
                {
                    HudDraw.FillRound(g, card, 10, p.PanelStrong);
                    HudDraw.StrokeRound(g, card, 10, p.Line, 1f);
                    Rectangle tr = new Rectangle((int)card.X + 12, (int)card.Y + 9, w - 24, (int)(card.Height - 14));
                    TextRenderer.DrawText(g, it.Text, FSmall, tr, p.Muted, TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
                }
                y += it.Height;
            }
        }
    }
}
