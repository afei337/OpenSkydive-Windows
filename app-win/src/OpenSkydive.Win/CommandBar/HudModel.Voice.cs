using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>Voice-mode and push-to-talk extensions for <see cref="HudModel"/>.</summary>
public sealed partial class HudModel
{
    bool voiceContinuous;
    bool voiceChecksIntent;
    DateTime takeStarted;
    int quickEmptyTakes;
    Task deliveryChain = Task.CompletedTask;

    public void ToggleListening()
    {
        if (IsListening) EndVoice(send: true);
        else StartVoice(continuous: true);
    }

    public void StartVoice(bool continuous)
    {
        if (IsListening) return;
        voiceContinuous = continuous;
        voiceChecksIntent = continuous;
        quickEmptyTakes = 0;
        IsListening = true;
        ListeningStatus = Loc.T("Voice_Listening");
        Notify();
        Listen();
    }

    public void EndVoice(bool send)
    {
        voiceContinuous = false;
        if (!IsListening) return;
        if (send && !string.IsNullOrWhiteSpace(Text))
        {
            voice.FinishNow();
            return;
        }
        voice.Stop();
        IsListening = false;
        Notify();
    }

    void Listen()
    {
        Text = "";
        takeStarted = DateTime.UtcNow;
        voice.Start(
            serviceUrl,
            voiceContinuous,
            onPartial: partial => { Text = partial; Notify(); },
            onUtterance: utt =>
            {
                var heard = utt.Trim();
                if (heard.Length == 0) return;
                quickEmptyTakes = 0;
                DeliverVoice(heard);
            },
            onLevel: PushLevel,
            onEnd: TakeEnded);
        ListeningStatus = string.IsNullOrEmpty(voice.ActiveEngineLabel) ? ListeningStatus : voice.ActiveEngineLabel;
        Notify();
    }

    void TakeEnded(string? final, string? error)
    {
        var heard = (final ?? "").Trim();
        var age = (DateTime.UtcNow - takeStarted).TotalSeconds;
        quickEmptyTakes = heard.Length == 0 && age < 1.5 ? quickEmptyTakes + 1 : 0;
        if (heard.Length > 0) DeliverVoice(heard);

        var recoverable = error is null ? quickEmptyTakes < 3 : age > 5;
        if (voiceContinuous && recoverable) { Listen(); return; }

        IsListening = false;
        voiceContinuous = false;
        Text = "";
        if (error is not null) VoiceFailed(error);
        else if (quickEmptyTakes >= 3) VoiceFailed(Loc.T("Voice_KeepsStopping"));
        Notify();
    }

    void DeliverVoice(string heard)
    {
        var checkIntent = voiceChecksIntent;
        var rewrite = AppPrefs.Shared.VoiceRewrite;
        if (!checkIntent)
        {
            if (!rewrite) { Submit(heard); return; }
            ListeningStatus = Loc.Format("Voice_Rewriting", heard);
            Notify();
            var prev = deliveryChain;
            deliveryChain = Task.Run(async () =>
            {
                await prev;
                var verdict = await client.IntentAsync(heard, rewrite: true, timeoutSeconds: 3);
                dispatcher.TryEnqueue(() => Submit(verdict?.Text ?? heard));
            });
            return;
        }

        ListeningStatus = Loc.Format("Voice_Checking", heard);
        Notify();
        var prevChain = deliveryChain;
        deliveryChain = Task.Run(async () =>
        {
            await prevChain;
            var verdict = await client.IntentAsync(heard, rewrite: rewrite);
            dispatcher.TryEnqueue(() =>
            {
                if (verdict is { Instruction: false })
                {
                    ListeningStatus = Loc.Format("Voice_NotForMe", heard);
                    Notify();
                    return;
                }
                var sent = verdict?.Text ?? heard;
                ListeningStatus = Loc.Format("Voice_Sent", sent);
                Notify();
                Submit(sent);
            });
        });
    }

    void VoiceFailed(string message)
    {
        if (Phase != HudPhase.Running) Phase = HudPhase.Failed;
        Activity = message;
    }

    void PushLevel(double level)
    {
        for (var i = 0; i < levels.Length - 1; i++) levels[i] = levels[i + 1];
        levels[^1] = Math.Clamp(level, 0.12, 1.0);
        LevelsChanged?.Invoke();
    }
}
