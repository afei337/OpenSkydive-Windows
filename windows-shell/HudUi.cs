using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    // Colour palette for the two HUD themes.
    public class HudPalette
    {
        public Color Bg, Bg2, Panel, PanelStrong, Line, Text, Muted, Dim, Accent, Accent2, Ok, Warn, Danger, Bubble, Card, InputBg;

        public static readonly HudPalette Dark = Make(false);
        public static readonly HudPalette Light = Make(true);

        private static HudPalette Make(bool light)
        {
            HudPalette p = new HudPalette();
            if (!light)
            {
                p.Bg = Color.FromArgb(11, 19, 34);
                p.Bg2 = Color.FromArgb(14, 25, 44);
                p.Panel = Color.FromArgb(14, 255, 255, 255);
                p.PanelStrong = Color.FromArgb(22, 255, 255, 255);
                p.Line = Color.FromArgb(38, 148, 163, 184);
                p.Text = Color.FromArgb(238, 244, 255);
                p.Muted = Color.FromArgb(143, 163, 192);
                p.Dim = Color.FromArgb(109, 129, 159);
                p.Accent = Color.FromArgb(91, 157, 255);
                p.Accent2 = Color.FromArgb(57, 213, 245);
                p.Ok = Color.FromArgb(52, 211, 153);
                p.Warn = Color.FromArgb(251, 191, 36);
                p.Danger = Color.FromArgb(248, 113, 113);
                p.Bubble = Color.FromArgb(22, 38, 63);
                p.Card = Color.FromArgb(12, 255, 255, 255);
                p.InputBg = Color.FromArgb(18, 28, 48);
            }
            else
            {
                p.Bg = Color.FromArgb(248, 250, 253);
                p.Bg2 = Color.FromArgb(238, 243, 250);
                p.Panel = Color.FromArgb(10, 15, 23, 42);
                p.PanelStrong = Color.FromArgb(16, 15, 23, 42);
                p.Line = Color.FromArgb(30, 15, 23, 42);
                p.Text = Color.FromArgb(16, 26, 46);
                p.Muted = Color.FromArgb(95, 111, 138);
                p.Dim = Color.FromArgb(124, 140, 165);
                p.Accent = Color.FromArgb(47, 111, 237);
                p.Accent2 = Color.FromArgb(14, 165, 201);
                p.Ok = Color.FromArgb(5, 150, 105);
                p.Warn = Color.FromArgb(202, 138, 4);
                p.Danger = Color.FromArgb(220, 38, 38);
                p.Bubble = Color.FromArgb(227, 237, 255);
                p.Card = Color.FromArgb(255, 255, 255);
                p.InputBg = Color.FromArgb(232, 239, 249);
            }
            return p;
        }
    }

    public static class HudDraw
    {
        public static GraphicsPath RoundRect(RectangleF r, float rad)
        {
            float d = Math.Min(rad * 2f, Math.Min(r.Width, r.Height));
            GraphicsPath p = new GraphicsPath();
            if (d <= 0.5f) { p.AddRectangle(r); return p; }
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        public static void FillRound(Graphics g, RectangleF r, float rad, Color c)
        {
            using (GraphicsPath p = RoundRect(r, rad)) using (SolidBrush b = new SolidBrush(c)) g.FillPath(b, p);
        }

        public static void StrokeRound(Graphics g, RectangleF r, float rad, Color c, float width)
        {
            using (GraphicsPath p = RoundRect(r, rad)) using (Pen pen = new Pen(c, width)) g.DrawPath(pen, p);
        }

        public static Color Blend(Color a, Color b, float t)
        {
            return Color.FromArgb((int)(a.A + (b.A - a.A) * t), (int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t));
        }

        public static void DrawLogo(Graphics g, RectangleF r)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (GraphicsPath path = RoundRect(r, r.Width * 0.28f))
            using (LinearGradientBrush br = new LinearGradientBrush(r, Color.FromArgb(122, 166, 255), Color.FromArgb(47, 211, 239), 45f))
                g.FillPath(br, path);
            float w = r.Width, h = r.Height;
            float x = r.X, y = r.Y;
            using (Pen p = new Pen(Color.White, w * 0.065f))
            {
                p.StartCap = LineCap.Round; p.EndCap = LineCap.Round;
                g.DrawArc(p, x + w * 0.2f, y + h * 0.26f, w * 0.6f, h * 0.46f, 200, 140);
                p.Color = Color.FromArgb(205, 255, 255, 255);
                p.Width = w * 0.045f;
                g.DrawLine(p, x + w * 0.30f, y + h * 0.53f, x + w * 0.50f, y + h * 0.75f);
                g.DrawLine(p, x + w * 0.70f, y + h * 0.53f, x + w * 0.50f, y + h * 0.75f);
            }
            using (SolidBrush b = new SolidBrush(Color.White))
                g.FillEllipse(b, x + w * 0.45f, y + h * 0.70f, w * 0.10f, h * 0.10f);
        }

        public static Icon LoadAppIcon()
        {
            try { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { return SystemIcons.Application; }
        }

        // Vector icons on a 24x24 grid, matching the HTML preview.
        public static void DrawIcon(Graphics g, string name, RectangleF r, Color color)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float x = r.X, y = r.Y, w = r.Width, h = r.Height;
            Func<float, float> X = delegate(float u) { return x + u * w / 24f; };
            Func<float, float> Y = delegate(float u) { return y + u * h / 24f; };
            float sw = Math.Max(1.3f, w / 12.5f);
            using (Pen pen = new Pen(color, sw))
            {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round;
                if (name == "sun")
                {
                    g.DrawEllipse(pen, X(8), Y(8), w * 8f / 24f, h * 8f / 24f);
                    g.DrawLine(pen, X(12), Y(2.5f), X(12), Y(4.7f)); g.DrawLine(pen, X(12), Y(19.3f), X(12), Y(21.5f));
                    g.DrawLine(pen, X(2.5f), Y(12), X(4.7f), Y(12)); g.DrawLine(pen, X(19.3f), Y(12), X(21.5f), Y(12));
                    g.DrawLine(pen, X(5.2f), Y(5.2f), X(6.8f), Y(6.8f)); g.DrawLine(pen, X(17.2f), Y(17.2f), X(18.8f), Y(18.8f));
                    g.DrawLine(pen, X(18.8f), Y(5.2f), X(17.2f), Y(6.8f)); g.DrawLine(pen, X(6.8f), Y(17.2f), X(5.2f), Y(18.8f));
                }
                else if (name == "moon")
                {
                    using (GraphicsPath p = new GraphicsPath())
                    {
                        p.FillMode = FillMode.Alternate;
                        p.AddEllipse(X(4), Y(4), w * 16f / 24f, h * 16f / 24f);
                        p.AddEllipse(X(9), Y(1.5f), w * 15f / 24f, h * 15f / 24f);
                        using (SolidBrush b = new SolidBrush(color)) g.FillPath(b, p);
                    }
                }
                else if (name == "settings")
                {
                    g.DrawLine(pen, X(4), Y(7), X(12), Y(7)); g.DrawLine(pen, X(17), Y(7), X(20), Y(7));
                    g.DrawLine(pen, X(4), Y(12), X(6), Y(12)); g.DrawLine(pen, X(11), Y(12), X(20), Y(12));
                    g.DrawLine(pen, X(4), Y(17), X(14), Y(17)); g.DrawLine(pen, X(19), Y(17), X(20), Y(17));
                    g.DrawEllipse(pen, X(12.5f), Y(5), w * 4f / 24f, h * 4f / 24f);
                    g.DrawEllipse(pen, X(6.5f), Y(10), w * 4f / 24f, h * 4f / 24f);
                    g.DrawEllipse(pen, X(14.5f), Y(15), w * 4f / 24f, h * 4f / 24f);
                }
                else if (name == "mic")
                {
                    g.DrawArc(pen, X(9), Y(3), w * 6f / 24f, h * 12f / 24f, 180, 180);
                    g.DrawLine(pen, X(9), Y(9), X(9), Y(10)); g.DrawLine(pen, X(15), Y(9), X(15), Y(10));
                    g.DrawArc(pen, X(5.8f), Y(5.5f), w * 12.4f / 24f, h * 12.4f / 24f, 0, 180);
                    g.DrawLine(pen, X(12), Y(17.8f), X(12), Y(20.5f));
                    g.DrawLine(pen, X(8.8f), Y(20.5f), X(15.2f), Y(20.5f));
                }
                else if (name == "stop")
                {
                    using (SolidBrush b = new SolidBrush(color)) FillRound(g, new RectangleF(X(6), Y(6), w * 12f / 24f, h * 12f / 24f), w * 2.2f / 24f, color);
                }
                else if (name == "send")
                {
                    g.DrawLine(pen, X(12), Y(19), X(12), Y(5));
                    g.DrawLine(pen, X(6.5f), Y(10.5f), X(12), Y(5));
                    g.DrawLine(pen, X(17.5f), Y(10.5f), X(12), Y(5));
                }
                else if (name == "spark")
                {
                    PointF[] pts = new PointF[] { new PointF(X(12), Y(3)), new PointF(X(13.8f), Y(8.2f)), new PointF(X(19), Y(10)), new PointF(X(13.8f), Y(11.8f)), new PointF(X(12), Y(17)), new PointF(X(10.2f), Y(11.8f)), new PointF(X(5), Y(10)), new PointF(X(10.2f), Y(8.2f)) };
                    g.DrawPolygon(pen, pts);
                    g.DrawLine(pen, X(18.2f), Y(15.2f), X(18.2f), Y(19.4f)); g.DrawLine(pen, X(16.1f), Y(17.3f), X(20.3f), Y(17.3f));
                }
                else if (name == "target")
                {
                    g.DrawEllipse(pen, X(4.8f), Y(4.8f), w * 14.4f / 24f, h * 14.4f / 24f);
                    g.DrawEllipse(pen, X(9.6f), Y(9.6f), w * 4.8f / 24f, h * 4.8f / 24f);
                    g.DrawLine(pen, X(12), Y(2.5f), X(12), Y(5.5f)); g.DrawLine(pen, X(12), Y(18.5f), X(12), Y(21.5f));
                    g.DrawLine(pen, X(2.5f), Y(12), X(5.5f), Y(12)); g.DrawLine(pen, X(18.5f), Y(12), X(21.5f), Y(12));
                }
                else if (name == "bolt")
                {
                    PointF[] pts = new PointF[] { new PointF(X(13.2f), Y(2.8f)), new PointF(X(5), Y(13.4f)), new PointF(X(10.2f), Y(13.4f)), new PointF(X(9.2f), Y(21.2f)), new PointF(X(18.8f), Y(10)), new PointF(X(13.4f), Y(10)) };
                    g.DrawPolygon(pen, pts);
                }
                else if (name == "shield")
                {
                    using (GraphicsPath p = new GraphicsPath())
                    {
                        p.AddLines(new PointF[] { new PointF(X(12), Y(3)), new PointF(X(19), Y(5.6f)), new PointF(X(19), Y(11.3f)), new PointF(X(17.5f), Y(15.4f)), new PointF(X(12), Y(20.8f)), new PointF(X(6.5f), Y(15.4f)), new PointF(X(5), Y(11.3f)), new PointF(X(5), Y(5.6f)) });
                        p.CloseFigure();
                        g.DrawPath(pen, p);
                    }
                }
                else if (name == "check")
                {
                    g.DrawLines(pen, new PointF[] { new PointF(X(5), Y(12.5f)), new PointF(X(9.4f), Y(16.9f)), new PointF(X(19), Y(7.3f)) });
                }
                else if (name == "min")
                {
                    g.DrawLine(pen, X(6.5f), Y(12.5f), X(17.5f), Y(12.5f));
                }
                else if (name == "x")
                {
                    g.DrawLine(pen, X(6.5f), Y(6.5f), X(17.5f), Y(17.5f)); g.DrawLine(pen, X(17.5f), Y(6.5f), X(6.5f), Y(17.5f));
                }
                else if (name == "pen")
                {
                    g.DrawLines(pen, new PointF[] { new PointF(X(4), Y(20)), new PointF(X(8.2f), Y(19)), new PointF(X(18.5f), Y(8.7f)), new PointF(X(15.3f), Y(5.5f)), new PointF(X(5), Y(15.8f)), new PointF(X(4), Y(20)) });
                    g.DrawLine(pen, X(13.8f), Y(7), X(17), Y(10.2f));
                }
                else if (name == "eye")
                {
                    g.DrawEllipse(pen, X(2.8f), Y(7), w * 18.4f / 24f, h * 10f / 24f);
                    g.DrawEllipse(pen, X(9.6f), Y(9.6f), w * 4.8f / 24f, h * 4.8f / 24f);
                }
                else if (name == "window")
                {
                    g.DrawRectangle(pen, X(3.5f), Y(4.5f), w * 17f / 24f, h * 15f / 24f);
                    g.DrawLine(pen, X(3.5f), Y(9), X(20.5f), Y(9));
                }
                else if (name == "chat")
                {
                    g.DrawLines(pen, new PointF[] { new PointF(X(4), Y(5.5f)), new PointF(X(20), Y(5.5f)), new PointF(X(20), Y(15.5f)), new PointF(X(9), Y(15.5f)), new PointF(X(4), Y(19.5f)), new PointF(X(4), Y(5.5f)) });
                }
                else if (name == "mouse")
                {
                    g.DrawRectangle(pen, X(7), Y(3), w * 10f / 24f, h * 18f / 24f);
                    g.DrawLine(pen, X(12), Y(3), X(12), Y(11));
                    g.DrawLine(pen, X(7), Y(11), X(17), Y(11));
                }
                else if (name == "keyboard")
                {
                    g.DrawRectangle(pen, X(2.5f), Y(6), w * 19f / 24f, h * 12f / 24f);
                    g.DrawLine(pen, X(6), Y(10), X(7.2f), Y(10)); g.DrawLine(pen, X(10.5f), Y(10), X(11.7f), Y(10));
                    g.DrawLine(pen, X(15), Y(10), X(16.2f), Y(10));
                    g.DrawLine(pen, X(8), Y(14), X(16), Y(14));
                }
                else if (name == "wait")
                {
                    g.DrawEllipse(pen, X(4), Y(4), w * 16f / 24f, h * 16f / 24f);
                    g.DrawLine(pen, X(12), Y(7), X(12), Y(12.2f));
                    g.DrawLine(pen, X(12), Y(12.2f), X(15.6f), Y(14f));
                }
            }
        }
    }

    public class HudIconButton : Control
    {
        protected readonly HudForm host;
        private string icon;
        public bool Active;
        public float Level;
        private bool hover, down;

        public HudIconButton(HudForm h, string iconName, string tip)
        {
            host = h; icon = iconName;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Size = new Size(32, 32); Cursor = Cursors.Hand;
            if (!string.IsNullOrEmpty(tip)) host.Tip.SetToolTip(this, tip);
        }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { if (e.Button == MouseButtons.Left) down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
        public void SetIcon(string name) { icon = name; Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            if (hover || down || Active) HudDraw.FillRound(e.Graphics, new RectangleF(0, 0, Width, Height), 9, Active ? Color.FromArgb(40, p.Accent) : (down ? p.PanelStrong : p.Panel));
            if (Active)
            {
                float lv = Math.Max(0f, Math.Min(1f, Level));
                int inset = (int)(4 - lv * 2f);
                using (Pen ring = new Pen(Color.FromArgb(70 + (int)(lv * 150), p.Accent), 1.6f + lv * 1.8f))
                    e.Graphics.DrawEllipse(ring, inset, inset, Width - 1 - inset * 2, Height - 1 - inset * 2);
            }
            HudDraw.DrawIcon(e.Graphics, icon, new RectangleF((Width - 17) / 2f, (Height - 17) / 2f, 17, 17), Active ? p.Accent : (hover ? p.Text : p.Muted));
        }
    }

    public class HudModelButton : Control
    {
        private readonly HudForm host;
        private string modelName = "";
        private string providerName = "";
        private bool hover;

        public HudModelButton(HudForm h)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Height = 38; Cursor = Cursors.Hand;
            host.Tip.SetToolTip(this, "当前大模型：点击切换模型或管理模型");
        }
        public void SetModel(string name, string prov) { modelName = name ?? ""; providerName = prov ?? ""; Invalidate(); }
        public string ModelName { get { return modelName; } }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            HudDraw.FillRound(g, r, 11, hover ? p.PanelStrong : p.Panel);
            HudDraw.StrokeRound(g, r, 11, hover ? HudDraw.Blend(p.Accent, p.Line, 0.4f) : p.Line, 1f);
            using (SolidBrush b = new SolidBrush(p.Ok)) g.FillEllipse(b, 12, Height / 2 - 3, 7, 7);
            using (Font f = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold))
            using (Font fp = new Font("Microsoft YaHei UI", 8F))
            {
                int left = 27;
                int maxName = Width - left - 42;
                Rectangle nameRect = new Rectangle(left, 0, maxName, Height);
                TextRenderer.DrawText(g, modelName, f, nameRect, p.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
                int nw = Math.Min(maxName, TextRenderer.MeasureText(modelName, f, new Size(maxName, Height), TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis).Width);
                string prov = providerName.Length > 0 ? "· " + providerName : "";
                Rectangle provRect = new Rectangle(left + nw + 8, 0, Math.Max(0, Width - left - nw - 8 - 34), Height);
                TextRenderer.DrawText(g, prov, fp, provRect, p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
            }
            HudDraw.DrawIcon(g, "chev", new RectangleF(Width - 28, (Height - 14) / 2f, 14, 14), p.Dim);
        }
    }

    public class HudModeButton : Control
    {
        private readonly HudForm host;
        private readonly string icon;
        private readonly string label;
        public bool Selected;

        public HudModeButton(HudForm h, string iconName, string text, string tip)
        {
            host = h; icon = iconName; label = text;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Height = 32; Cursor = Cursors.Hand;
            if (!string.IsNullOrEmpty(tip)) host.Tip.SetToolTip(this, tip);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            if (Selected)
            {
                using (GraphicsPath path = HudDraw.RoundRect(r, 9))
                using (LinearGradientBrush br = new LinearGradientBrush(r, Color.FromArgb(70, p.Accent), Color.FromArgb(30, p.Accent2), 20f))
                    g.FillPath(br, path);
                HudDraw.StrokeRound(g, r, 9, HudDraw.Blend(p.Accent, p.Line, 0.35f), 1f);
            }
            using (Font f = new Font("Microsoft YaHei UI", 8.5F, Selected ? FontStyle.Bold : FontStyle.Regular))
            {
                Color fg = Selected ? p.Text : p.Muted;
                HudDraw.DrawIcon(g, icon, new RectangleF(9, (Height - 14) / 2f, 14, 14), Selected ? p.Accent : p.Muted);
                TextRenderer.DrawText(g, label, f, new Rectangle(27, 0, Width - 30, Height), fg, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
            }
        }
    }

    public class HudFailChip : Control
    {
        private readonly HudForm host;
        private int limit = 3;
        public HudFailChip(HudForm h)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Height = 30; Width = 124; Cursor = Cursors.Hand;
            host.Tip.SetToolTip(this, "连续工具失败达到上限会自动停止，避免反复调用模型。点击可修改（默认 3 次）。");
        }
        public void SetLimit(int n) { limit = n; Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            HudDraw.FillRound(g, r, 14, p.Panel); HudDraw.StrokeRound(g, r, 14, p.Line, 1f);
            HudDraw.DrawIcon(g, "shield", new RectangleF(9, (Height - 13) / 2f, 13, 13), p.Muted);
            using (Font f = new Font("Microsoft YaHei UI", 8F))
                TextRenderer.DrawText(g, "失败上限 " + limit + " 次", f, new Rectangle(25, 0, Width - 28, Height), p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
        }
    }

    // Foreground / background run switch: background never moves the mouse, sends real input or
    // changes the foreground window.
    public class HudRunModeSwitch : Control
    {
        private readonly HudForm host;
        private bool background;
        public HudRunModeSwitch(HudForm h, string tip)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Height = 30; Width = 120; Cursor = Cursors.Hand;
            host.Tip.SetToolTip(this, tip);
        }
        public bool Background
        {
            get { return background; }
            set { if (background != value) { background = value; Invalidate(); } }
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            if (background) { HudDraw.FillRound(g, r, 15, Color.FromArgb(30, p.Accent)); HudDraw.StrokeRound(g, r, 15, HudDraw.Blend(p.Accent, p.Line, 0.35f), 1f); }
            else { HudDraw.FillRound(g, r, 15, p.Panel); HudDraw.StrokeRound(g, r, 15, p.Line, 1f); }
            RectangleF track = new RectangleF(10, 9, 26, 12);
            HudDraw.FillRound(g, track, 6, background ? p.Accent : p.Line);
            using (SolidBrush kb = new SolidBrush(background ? Color.White : p.Muted))
                g.FillEllipse(kb, background ? 23 : 12, 11, 8, 8);
            using (Font f = new Font("Microsoft YaHei UI", 8F, background ? FontStyle.Bold : FontStyle.Regular))
                TextRenderer.DrawText(g, background ? "后台运行" : "前台运行", f, new Rectangle(42, 0, Width - 44, Height), background ? p.Text : p.Muted, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
        }
    }

    public class HudActionButton : Control
    {
        private readonly HudForm host;
        private bool stopping;

        public HudActionButton(HudForm h)
        {
            host = h;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent; Size = new Size(86, 36); Cursor = Cursors.Hand;
        }
        public void SetStopping(bool s) { stopping = s; Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            HudPalette p = host.P;
            Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            if (stopping)
            {
                HudDraw.FillRound(g, r, 10, Color.FromArgb(38, p.Danger));
                HudDraw.StrokeRound(g, r, 10, Color.FromArgb(120, p.Danger), 1f);
                HudDraw.DrawIcon(g, "stop", new RectangleF(14, (Height - 11) / 2f, 11, 11), p.Danger);
                using (Font f = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Bold))
                    TextRenderer.DrawText(g, "停止", f, new Rectangle(31, 0, Width - 34, Height), p.Danger, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
            else
            {
                using (GraphicsPath path = HudDraw.RoundRect(r, 10))
                using (LinearGradientBrush br = new LinearGradientBrush(r, p.Accent, p.Accent2, 20f))
                    g.FillPath(br, path);
                HudDraw.DrawIcon(g, "send", new RectangleF(14, (Height - 13) / 2f, 13, 13), Color.White);
                using (Font f = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Bold))
                    TextRenderer.DrawText(g, "发送", f, new Rectangle(31, 0, Width - 34, Height), Color.White, TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
        }
    }

    // Turns the agent's English technical errors into plain Chinese for the HUD.
    public static class HudText
    {
        public static string ToolError(string raw)
        {
            string s = (raw ?? "").Trim();
            if (s.StartsWith("failed: ")) s = s.Substring(8).Trim();
            else if (s.StartsWith("error: ")) s = s.Substring(7).Trim();
            string low = s.ToLowerInvariant();
            Match m = Regex.Match(s, @"no running app or program named\s+(.+)$", RegexOptions.IgnoreCase);
            if (m.Success) return "电脑上没有找到应用「" + m.Groups[1].Value.Trim().TrimEnd('.') + "」：可能尚未安装，或名称不对。";
            if (low.Contains("started but showed no window")) return "应用已经启动，但在等待时间内没有出现窗口（可能启动较慢，或被登录/激活窗口挡住了）；为避免重复启动，已停止重试。";
            if (low.Contains("already failed earlier and was blocked")) return "同样的操作刚刚已经失败过，已阻止重复执行；请换一种方法，或直接说明失败原因。";
            if (low.Contains("has not confirmed installing software")) return "还没有得到你的安装确认：需要先征得你的同意，才会安装软件。";
            if (low.Contains("needs-focus")) return "这个窗口需要在前台才能操作（后台点击或按键无效）。";
            if (low.Contains("elevated") || low.Contains("uipi") || low.Contains("administrator")) return "目标窗口以管理员权限运行，当前权限无法控制它。";
            if (low.Contains("not on the canvas") || low.Contains("not on the app's window")) return "目标位置不在应用窗口或画布范围内。";
            if (low.Contains("timed out") || low.Contains("timeout")) return "操作超时：目标窗口没有及时响应。";
            m = Regex.Match(s, @"condition .* not met in (\d+) ms", RegexOptions.IgnoreCase);
            if (m.Success) return "等待超时：界面上没有出现预期的内容。";
            if (low.Contains("http 401") || low.Contains("http 403")) return "模型服务鉴权失败（HTTP 401/403），请检查 API Key 配置。";
            if (low.Contains("http 429")) return "模型服务限流或额度不足（HTTP 429），请稍后重试或更换模型。";
            m = Regex.Match(s, @"http 5\d\d", RegexOptions.IgnoreCase);
            if (m.Success) return "模型服务暂时不可用（" + m.Value.ToUpperInvariant() + "），请稍后重试。";
            if (low.Contains("econnrefused") || low.Contains("fetch failed") || low.Contains("unreachable")) return "无法连接到模型服务，请确认服务已启动、地址配置正确。";
            if (low.Contains("unknown provider")) return "模型配置不存在：" + s;
            if (low.Contains("drawing is not available")) return "当前执行器不支持绘画（draw）操作。";
            if (low.Contains("arguments are not valid json")) return "模型给出的操作参数格式不正确。";
            if (low.Contains("give exactly one of")) return "模型调用工具时参数不完整（需要在选项里且只能填写一项）。";
            if (low.Contains("did not ask to bring")) return "用户没有要求把窗口切到前台。";
            if (low.Contains("cancelled") || low.Contains("canceled")) return "操作已取消。";
            return "操作失败（技术信息：" + s + "）";
        }

        public static string FailLimit(string text, string lastExplain)
        {
            Match m = Regex.Match((text ?? "").Trim(), @"^Stopped:\s*(\d+)\s+tool failures in a row \(limit\s*(\d+)\)\.?$", RegexOptions.IgnoreCase);
            if (!m.Success) return "";
            string s = "已停止：连续 " + m.Groups[1].Value + " 次工具操作失败，达到失败上限（" + m.Groups[2].Value + " 次），已自动停止，避免继续反复调用。";
            if (!string.IsNullOrEmpty(lastExplain)) s += "\r\n最近一次失败原因：" + lastExplain;
            return s;
        }

        public static string Final(string text, bool ok)
        {
            string s = (text ?? "").Trim();
            if (ok) return s;
            string f = FailLimit(s, "");
            if (f.Length > 0) return f;
            if (Regex.IsMatch(s, @"^Stopped\.?$", RegexOptions.IgnoreCase)) return "已停止当前任务。";
            Match nf = Regex.Match(s, @"^Stopped: the app ""(.+?)"" was not found on this PC", RegexOptions.IgnoreCase);
            if (nf.Success) return "已停止：这台电脑上没有找到应用「" + nf.Groups[1].Value + "」，可能没有安装或注册名称不同。可以告诉我它在开始菜单里的名称或程序路径，我再试。";
            if (Regex.IsMatch(s, @"output limit before it could answer", RegexOptions.IgnoreCase)) return "模型输出达到上限被截断了：可在设置中提高最大输出 tokens，或把推理模式改为“精确模式 / 快速简易”。";
            if (Regex.IsMatch(s, @"gave no answer", RegexOptions.IgnoreCase)) return "模型没有返回任何回答，请重试或切换到其他模型。";
            if (Regex.IsMatch(s, @"model timeout", RegexOptions.IgnoreCase)) return "模型响应超时，请稍后重试或切换到更快的推理模式。";
            if (Regex.IsMatch(s, @"^Paused:", RegexOptions.IgnoreCase)) return "任务已暂停：" + s.Substring(s.IndexOf(':') + 1).Trim();
            if (Regex.IsMatch(s, @"^Error:", RegexOptions.IgnoreCase)) return "出错了：" + ToolError(s.Substring(6).Trim());
            if (s.Length == 0) return "出错了，请查看上方的工具步骤了解原因。";
            return "出错了：" + s;
        }
    }
}
