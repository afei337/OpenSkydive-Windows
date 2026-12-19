using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// One frame of driven values (upstream VoiceGlowFrame). Motion is at rest, so the gather, offset,
/// corner lift and held level are all zero and are not carried.
/// </summary>
internal sealed class GlowFrame
{
    /// <summary>Eased presence of the whole effect, 0-1.</summary>
    public double Presence;
    /// <summary>Layer opacity factor (--vb-glow).</summary>
    public double Glow;
    /// <summary>Height multiplier (--vb-h).</summary>
    public double H;
    /// <summary>Spread multiplier (--vb-w).</summary>
    public double W;
    /// <summary>Extra ceiling height from the bend (--vb-bh), pt.</summary>
    public double Lift;
    /// <summary>Band strength factor (--vb-bendA), 0-1.</summary>
    public double BendA;
    /// <summary>Smoothed level after the gate and saturation.</summary>
    public double Level;
    /// <summary>Per lobe: offset along the flow, pt.</summary>
    public readonly double[] LobeX = new double[GlowTuning.LobeCount];
    /// <summary>Per lobe: amplitude (band lift times edge envelope).</summary>
    public readonly double[] LobeL = new double[GlowTuning.LobeCount];
    /// <summary>Row-major 3x3 hue, brightness and saturation matrix.</summary>
    public readonly double[] Matrix = new double[9];
}

/// <summary>
/// The voice driver at rest (upstream VoiceGlowEngine.step): gate and saturate the level, follow it with
/// an attack and release envelope, fold in idle breathing, advance the flow and drift the hue. The mood
/// path is left out: the Mac host never passes a mood, so it never runs there either.
/// </summary>
internal sealed class GlowEngine
{
    double level;
    readonly double[] bands = new double[3];
    double phase;
    double t;
    double presence;
    double lastTime;
    bool hasLast;

    /// <summary>Starts a fresh fade-in, when the host shows the glow again.</summary>
    public void Restart()
    {
        presence = 0;
        hasLast = false;
    }

    /// <summary>Advances the engine to <paramref name="now"/> seconds and fills <paramref name="f"/>.</summary>
    public void Step(double now, double inputLevel, bool reducedMotion, GlowFrame f)
    {
        double dt = hasLast ? Math.Clamp(now - lastTime, 0, GlowTuning.MaxDt) : 1.0 / 60;
        hasLast = true;
        lastTime = now;
        t += dt;

        // Presence: the glow is always active while shown, so it rises over FadeIn seconds.
        presence = Math.Min(1, presence + dt / GlowTuning.FadeIn);
        f.Presence = presence * presence * (3 - 2 * presence);

        // Raw level, then the bands: there is no spectrum, so they wobble out of phase with the level.
        double rawLevel = Math.Clamp(inputLevel, 0, 1);
        level = Follow(level, Shape(rawLevel, GlowTuning.Threshold), dt, GlowTuning.Attack, GlowTuning.Release);
        for (int b = 0; b < 3; b++)
        {
            double raw = RawBand(b, rawLevel, t);
            bands[b] = Follow(bands[b], Shape(raw, GlowTuning.Threshold * 0.6), dt,
                GlowTuning.Attack, GlowTuning.Release * 1.15);
        }

        // Idle breathing folded under the voice.
        double breathe = reducedMotion
            ? 0.5
            : 0.5 + 0.5 * Math.Sin(2 * Math.PI * t / Math.Max(0.2, GlowTuning.BreatheDuration));
        double eff = level + (1 - level) * GlowTuning.Idle * breathe;

        f.Level = level;
        f.Glow = 0.15 + 0.85 * eff;
        f.H = 0.5 + GlowTuning.Reach * eff;
        f.W = 0.85 + GlowTuning.Spread * eff;
        f.Lift = GlowTuning.Bend * eff;
        f.BendA = Math.Min(1, f.Lift / GlowTuning.Bend);

        // Flow: the spectrum slides sideways as the voice comes in.
        if (!reducedMotion)
            phase = ((phase + GlowTuning.Flow * eff * dt) % GlowTuning.Span + GlowTuning.Span) % GlowTuning.Span;

        for (int i = 0; i < GlowTuning.LobeCount; i++)
        {
            double x = WrapX(GlowTuning.LobeX[i] * GlowTuning.GeomLobeSpacing + phase, GlowTuning.Span);
            f.LobeX[i] = x;
            double bandLift = 0.6 + 0.7 * bands[GlowTuning.LobeBand[i]];
            f.LobeL[i] = bandLift * EdgeEnvelope(x, GlowTuning.Span);
        }

        // Hue drift: a ping-pong sweep of HueRange degrees over HueDuration seconds.
        double hue = reducedMotion
            ? 0
            : -GlowTuning.HueRange + 2 * GlowTuning.HueRange * PingPong(t / GlowTuning.HueDuration);
        GlowColorMatrix.Compose(GlowTuning.HueBase + hue, GlowTuning.Brightness, GlowTuning.Saturation, f.Matrix);
    }

    static double RawBand(int b, double raw, double time) => b switch
    {
        0 => raw,
        1 => raw * (0.72 + 0.28 * Math.Sin(time * 9.1)),
        _ => raw * (0.6 + 0.4 * Math.Sin(time * 13.7 + 2)),
    };

    /// <summary>Noise gate, then soft saturation so a shout rounds off instead of clipping.</summary>
    internal static double Shape(double raw, double threshold)
    {
        if (raw <= threshold) return 0;
        double u = (raw - threshold) / Math.Max(0.001, 1 - threshold);
        return Math.Clamp((1 - Math.Exp(-3 * u)) / (1 - Math.Exp(-3)), 0, 1);
    }

    /// <summary>One-pole follower: fast up (attack), slow down (release).</summary>
    internal static double Follow(double prev, double target, double dt, double attack, double release)
    {
        double tau = target > prev ? attack : release;
        double a = 1 - Math.Exp(-dt / Math.Max(0.001, tau));
        return prev + (target - prev) * a;
    }

    /// <summary>Wraps a lobe offset into [-span/2, span/2).</summary>
    internal static double WrapX(double x, double span)
    {
        double half = span / 2;
        double m = (x + half) % span;
        return (m < 0 ? m + span : m) - half;
    }

    /// <summary>Full at the centre, gone at the wrap edge so a lobe never pops sides.</summary>
    internal static double EdgeEnvelope(double x, double span)
    {
        double u = x / (span / 2 + 4);
        return Math.Max(0, 1 - u * u);
    }

    internal static double PingPong(double phase) => (1 - Math.Cos(2 * Math.PI * phase)) / 2;
}
