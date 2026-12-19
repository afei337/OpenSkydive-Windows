using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace OpenSkydiveHud
{
    /// <summary>
    /// Compact always-on-top capsule shown while a run is active and the HUD is hidden or
    /// minimized (ported from upstream app-win CommandBar/RunBadge.cs): status text, elapsed
    /// time, and a stop control. Clicking the body brings the HUD back.
    /// </summary>
    public class RunBadgeForm : Form
    {
        const int HeightPx = 36;
        const int WidthPx = 260;
        readonly MainForm owner;
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly Font textFont = new Font("Microsoft YaHei UI", 8.8F, FontStyle.Bold);
        readonly Font timeFont = new Font("Consolas", 8.5F);
        string statusText = "处理中";
        int startTick;
        bool hoverStop;
        bool hoverBody;

        public RunBadgeForm(MainForm main)
        {
            owner = main;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(WidthPx, HeightPx);
            BackColor = Color.FromArgb(24, 24, 28);
            DoubleBuffered = true;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            timer.Interval = 500;
            timer.Tick += new EventHandler(delegate { Invalidate(); });
            MouseMove += new MouseEventHandler(delegate(object s, MouseEventArgs e)
            {
                bool hs = e.X >= Width - 34;
                if (hs != hoverStop || (!hs && !hoverBody)) { hoverStop = hs; hoverBody = !hs; Invalidate(); }
            });
            MouseLeave += new EventHandler(delegate { hoverStop = false; hoverBody = false; Invalidate(); });
            MouseClick += new MouseEventHandler(delegate(object s, MouseEventArgs e)
            {
                if (e.Button != MouseButtons.Left) return;
                if (e.X >= Width - 34) owner.StopRun();
                else owner.ShowHudFromBadge();
            });
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x80 | 0x08000000; // WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
                return cp;
            }
        }

        public void ShowBadge(string text)
        {
            if (!Visible)
            {
                statusText = text ?? "处理中";
                startTick = Environment.TickCount;
                Rectangle wa = Screen.PrimaryScreen.WorkingArea;
                Left = wa.Left + (wa.Width - Width) / 2;
                Top = wa.Top + 10;
                Show();
                if (!timer.Enabled) timer.Start();
            }
            else statusText = text ?? statusText;
            Invalidate();
        }

        public void HideBadge()
        {
            if (timer.Enabled) timer.Stop();
            if (Visible) Hide();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(BackColor);
            RectangleF r = new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f);
            HudDraw.FillRound(g, r, 16f, Color.FromArgb(255, 24, 24, 28));
            HudDraw.StrokeRound(g, r, 16f, Color.FromArgb(255, 60, 60, 70), 1f);

            using (SolidBrush dot = new SolidBrush(Color.FromArgb(255, 245, 158, 11)))
                g.FillEllipse(dot, 12f, Height / 2f - 4f, 8f, 8f);

            int elapsed = Math.Max(0, Environment.TickCount - startTick) / 1000;
            string t = (elapsed / 60).ToString("00") + ":" + (elapsed % 60).ToString("00");
            SizeF ts = g.MeasureString(t, timeFont);
            float tx = Width - 38f - ts.Width;

            RectangleF textRect = new RectangleF(28f, 0f, Math.Max(10f, tx - 36f), Height);
            StringFormat sf = new StringFormat();
            sf.LineAlignment = StringAlignment.Center;
            sf.Trimming = StringTrimming.EllipsisCharacter;
            sf.FormatFlags = StringFormatFlags.NoWrap;
            using (SolidBrush tb = new SolidBrush(Color.FromArgb(255, 244, 244, 245)))
                g.DrawString(statusText ?? "", textFont, tb, textRect, sf);
            using (SolidBrush timeBrush = new SolidBrush(Color.FromArgb(255, 180, 180, 190)))
                g.DrawString(t, timeFont, timeBrush, tx, (Height - ts.Height) / 2f);

            if (hoverStop)
                HudDraw.FillRound(g, new RectangleF(Width - 34f, 3f, 31f, Height - 6f), 12f, Color.FromArgb(255, 60, 22, 22));
            Color sc = hoverStop ? Color.FromArgb(255, 248, 113, 113) : Color.FromArgb(255, 200, 200, 210);
            HudDraw.DrawIcon(g, "stop", new RectangleF(Width - 26f, Height / 2f - 7f, 14f, 14f), sc);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { try { timer.Dispose(); textFont.Dispose(); timeFont.Dispose(); } catch { } }
            base.Dispose(disposing);
        }
    }
}
