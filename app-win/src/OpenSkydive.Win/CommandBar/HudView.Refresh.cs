using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>State-to-UI refresh helpers for <see cref="HudView"/>.</summary>
public sealed partial class HudView
{
    public void Refresh()
    {
        typingStack.Visibility = model.IsListening ? Visibility.Collapsed : Visibility.Visible;
        listeningRow.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        levelMeter.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        levelMeter.SetAnimating(model.IsListening);
        voiceGlow.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        if (model.IsListening)
        {
            levelMeter.UpdateLevels(model.Levels);
            voiceGlow.UpdateLevel(model.Levels[^1]);
        }

        micGlyph.Visibility = model.IsBusy ? Visibility.Collapsed : Visibility.Visible;
        stopGlyph.Visibility = model.IsBusy ? Visibility.Visible : Visibility.Collapsed;

        if (!model.IsListening)
        {
            if (inputBox.Text != model.Text) { updatingText = true; inputBox.Text = model.Text; updatingText = false; }
            var caption = model.Mode switch
            {
                HudMode.Steer => Loc.T("Bar_CaptionSteer"),
                HudMode.ContinueLast => Loc.T("Bar_CaptionContinue"),
                _ => model.StartFresh ? Loc.T(model.Phase == HudPhase.Running ? "Bar_CaptionNewReplaces" : "Bar_CaptionNew") : null,
            };
            captionBlock.Text = caption ?? "";
            captionBlock.Visibility = caption is null ? Visibility.Collapsed : Visibility.Visible;
            inputBox.PlaceholderText = model.Mode switch
            {
                HudMode.Steer => Loc.T("Bar_PlaceholderSteer"),
                HudMode.ContinueLast => Loc.T("Bar_PlaceholderContinue"),
                _ => Loc.T("Bar_Placeholder"),
            };
        }
        else
        {
            var hasTake = !string.IsNullOrEmpty(model.Text);
            listenText.Text = hasTake ? model.Text : model.ListeningStatus;
            listenText.HorizontalAlignment = hasTake ? HorizontalAlignment.Center : HorizontalAlignment.Right;
            listenText.FontSize = hasTake ? 16 : 15;
            listenText.Foreground = new SolidColorBrush(hasTake ? Colors.White : Color.FromArgb(190, 255, 255, 255));
        }

        statusIdleRow.Visibility = Visibility.Visible;
        RefreshIdleCapsules();
        agentMenuCard.Visibility = agentMenuOpen ? Visibility.Visible : Visibility.Collapsed;
        if (agentMenuOpen) agentMenuCard.Update(model.Health?.Decider);
        RefreshVoiceMenu();
        RefreshTasks();
    }

    public void SetAgentMenuOpen(bool open)
    {
        if (agentMenuOpen == open) return;
        if (open) SetVoiceMenuOpen(false);
        agentMenuOpen = open;
        model.Menu("agent", open);
        Refresh();
        onLayoutChanged();
    }

    void RefreshIdleCapsules()
    {
        idleCapsules.Children.Clear();
        // The Voice capsule shows even while the service is down; MCP tools moved to Settings > Service.
        idleCapsules.Children.Add(MakeVoicePill());
        if (model.Health?.Models is { } m)
        {
            var agentBtn = ControlPalette.CreateBareButton();
            agentBtn.Content = MakeAgentPill(m.AgentGlyph, Loc.Format("Bar_AgentPill", m.AgentLabel), agentMenuOpen);
            agentBtn.Click += (_, _) => SetAgentMenuOpen(!agentMenuOpen);
            idleCapsules.Children.Add(agentBtn);
        }
        else
        {
            var text = model.Health is { Ok: true } h
                ? Loc.Format("Bar_Ready", h.Model ?? Loc.T("Bar_Model"), h.Provider ?? "provider")
                : Loc.T("Bar_Offline");
            idleCapsules.Children.Add(MakePill(model.Health is { Ok: true } ? "\uE950" : "\uE7BA", text, maxWidth: 200));
        }
    }

    static Grid MakeAgentPill(string glyph, string text, bool open) =>
        MakeMenuPill(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }, text, open, 240, 152);

    static Grid MakeMenuPill(UIElement icon, string text, bool open, double maxWidth, double textMax)
    {
        var host = new Grid
        {
            Height = 40,
            MaxWidth = maxWidth,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(host, 20);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Padding = new Thickness(16, 0, 14, 0), VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(icon);
        row.Children.Add(new TextBlock
        {
            Text = text,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            MaxWidth = textMax,
        });
        row.Children.Add(new FontIcon
        {
            Glyph = open ? "\uE70E" : "\uE70D",
            FontSize = 12,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        });
        host.Children.Add(row);
        return host;
    }

    void RefreshTasks()
    {
        taskRows.Children.Clear();
        var items = board.Items;
        taskRows.Visibility = items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        var now = DateTime.UtcNow;
        var show = Math.Min(items.Count, TaskBoard.MaxRows);
        for (var i = 0; i < show; i++)
            taskRows.Children.Add(MakeTaskRow(items[i], now));
        if (items.Count > TaskBoard.MaxRows)
            taskRows.Children.Add(MakePill("\uE712", Loc.Format("Bar_MoreRunning", items.Count - TaskBoard.MaxRows), maxWidth: 560));
    }

    static Grid MakeTaskRow(TaskBoard.Item item, DateTime now)
    {
        var active = item.IsActive(now);
        var secs = Math.Max(1, (int)(now - item.Updated).TotalSeconds);
        var elapsed = active ? (secs >= 60 ? $"{secs / 60}m {secs % 60}s" : $"{secs}s") : Loc.T("Bar_Done");

        var host = new Grid
        {
            Width = 560,
            Height = 40,
            CornerRadius = new CornerRadius(20),
            Padding = new Thickness(16, 0, 16, 0),
            ColumnSpacing = 8,
        };
        HudGlass.Dress(host, 20);
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var icon = active ? OutputCard.CreateSparkleGlyph() : OutputCard.CreateCheckCircleGlyph();
        var agent = new TextBlock
        {
            Text = item.Agent,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        };
        var line = new TextBlock
        {
            Text = item.Line,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Color.FromArgb(220, 255, 255, 255)),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var time = new TextBlock
        {
            Text = elapsed,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(icon, 0);
        Grid.SetColumn(agent, 1);
        Grid.SetColumn(line, 2);
        Grid.SetColumn(time, 3);
        host.Children.Add(icon);
        host.Children.Add(agent);
        host.Children.Add(line);
        host.Children.Add(time);
        return host;
    }

    static Grid MakePill(string glyph, string text, double maxWidth = 280) =>
        MakePill(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }, text, maxWidth);

    static Grid MakePill(UIElement icon, string text, double maxWidth = 280)
    {
        var host = new Grid
        {
            Height = 40,
            MaxWidth = maxWidth,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(host, 20);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Padding = new Thickness(16, 0, 16, 0), VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(icon);
        row.Children.Add(new TextBlock
        {
            Text = text,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
        });
        host.Children.Add(row);
        return host;
    }

    static UIElement CreateWaveformGlyph()
    {
        var stack = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 2,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            IsHitTestVisible = false,
        };
        var white = new SolidColorBrush(Colors.White);
        foreach (var h in new[] { 5.0, 10.0, 15.0, 10.0, 5.0 })
            stack.Children.Add(new Border { Width = 2, Height = h, CornerRadius = new CornerRadius(1), Background = white, VerticalAlignment = VerticalAlignment.Center });
        return stack;
    }
}
