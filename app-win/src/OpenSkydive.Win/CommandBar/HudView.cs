using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Design.Glass;
using OpenSkydive.Win.Shell;
using Windows.System;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Command bar layout matching the macOS HUD: 560x56 dark liquid-glass capsule (input, level meter,
/// mic/stop control), 40 DIP status row (Voice &amp; Agent capsules + Settings gear), and TaskBoard rows.
/// The run's result floats separately in <see cref="OutputFloat"/>.
/// </summary>
public sealed partial class HudView : Grid
{
    readonly HudModel model;
    readonly TaskBoard board;
    readonly TextBlock captionBlock, earsLabel, listenText;
    readonly TextBox inputBox;
    readonly StackPanel typingStack;
    readonly Grid listeningRow;
    readonly LevelMeter levelMeter;
    readonly VoiceGlow voiceGlow;
    readonly Button actionBtn;
    readonly Grid micGlyph, stopGlyph;
    readonly Grid statusIdleRow;
    readonly StackPanel idleCapsules;
    readonly AgentMenuCard agentMenuCard;
    readonly StackPanel taskRows;
    readonly Action onOpenSettings;
    readonly Action onLayoutChanged;
    bool updatingText;
    bool agentMenuOpen;

    public event Action? DragStarted;
    /// <summary>A press on the text box: the window may be no-activate after a run, so it asks for the keyboard.</summary>
    public event Action? InputPressed;
    public event Action<int>? ScaleRequested;
    public event Action? EscapeRequested;

    public HudView(HudModel model, TaskBoard board, Action onOpenSettings, Action onLayoutChanged)
    {
        this.model = model;
        this.board = board;
        this.onOpenSettings = onOpenSettings;
        this.onLayoutChanged = onLayoutChanged;
        RequestedTheme = ElementTheme.Dark;
        // 1% black fill so clicks in gaps between capsules still reach the panel.
        Background = new SolidColorBrush(Color.FromArgb(3, 0, 0, 0));
        Padding = new Thickness(14);
        Width = 600;

        var rootStack = new StackPanel { Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center };

        // 560 x 56 dark liquid-glass capsule
        var barHost = new Grid
        {
            Width = 560,
            Height = 56,
            CornerRadius = new CornerRadius(28),
        };
        HudGlass.Register(barHost, 28);
        var barGlass = new GlassSurface
        {
            Family = GlassFamily.CommandBar,
            UseHostBackdrop = true,
            CornerRadius = new CornerRadius(28),
            IsHitTestVisible = false,
        };
        voiceGlow = new VoiceGlow { Visibility = Visibility.Collapsed };

        captionBlock = new TextBlock
        {
            FontFamily = new FontFamily("Segoe UI Variable Small"),
            FontSize = 11,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Color.FromArgb(255, 0x74, 0x74, 0x74)),
            Visibility = Visibility.Collapsed,
        };
        inputBox = new TextBox
        {
            PlaceholderText = Loc.T("Bar_Placeholder"),
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 17,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Colors.White),
            PlaceholderForeground = new SolidColorBrush(Color.FromArgb(255, 0x68, 0x68, 0x68)),
            Background = new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(0),
            Padding = new Thickness(0, 2, 0, 2),
            VerticalAlignment = VerticalAlignment.Center,
            Style = null,
        };
        // The default template paints a white field and an accent underline while focused or hovered; the bar's
        // field stays clear glass in every state (it never took focus before, so these were never seen).
        var clear = new SolidColorBrush(Colors.Transparent);
        foreach (var key in new[] { "TextControlBackgroundFocused", "TextControlBackgroundPointerOver",
                     "TextControlBorderBrushFocused", "TextControlBorderBrushPointerOver" })
            inputBox.Resources[key] = clear;
        inputBox.Resources["TextControlForegroundFocused"] = new SolidColorBrush(Colors.White);
        inputBox.Resources["TextControlForegroundPointerOver"] = new SolidColorBrush(Colors.White);
        inputBox.Resources["TextControlPlaceholderForegroundFocused"] = inputBox.PlaceholderForeground;
        inputBox.Resources["TextControlPlaceholderForegroundPointerOver"] = inputBox.PlaceholderForeground;
        inputBox.TextChanged += (_, _) => { if (!updatingText) model.Text = inputBox.Text; };
        inputBox.PreviewKeyDown += OnInputKeyDown;
        inputBox.AddHandler(PointerPressedEvent, new PointerEventHandler((_, _) => InputPressed?.Invoke()), true);

        typingStack = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Spacing = 0 };
        typingStack.Children.Add(captionBlock);
        typingStack.Children.Add(inputBox);

        earsLabel = new TextBlock
        {
            Text = Loc.T("Bar_Ears"),
            FontSize = 17,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        };
        listenText = new TextBlock
        {
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Color.FromArgb(190, 255, 255, 255)),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Right,
        };
        listeningRow = new Grid { ColumnSpacing = 12, Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };
        listeningRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        listeningRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(earsLabel, 0);
        Grid.SetColumn(listenText, 1);
        listeningRow.Children.Add(earsLabel);
        listeningRow.Children.Add(listenText);

        levelMeter = new LevelMeter { Visibility = Visibility.Collapsed };

        micGlyph = new Grid { Width = 38, Height = 38, CornerRadius = new CornerRadius(19), Background = new SolidColorBrush(Color.FromArgb(36, 255, 255, 255)) };
        micGlyph.Children.Add(CreateWaveformGlyph());

        stopGlyph = new Grid { Width = 38, Height = 38, CornerRadius = new CornerRadius(19), Background = new SolidColorBrush(Colors.White), Visibility = Visibility.Collapsed };
        stopGlyph.Children.Add(new Border { Width = 12, Height = 12, CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(Color.FromArgb(220, 0, 0, 0)) });

        var btnVisual = new Grid { Width = 38, Height = 38 };
        btnVisual.Children.Add(micGlyph);
        btnVisual.Children.Add(stopGlyph);
        actionBtn = ControlPalette.CreateBareButton();
        actionBtn.Width = 38;
        actionBtn.Height = 38;
        actionBtn.Content = btnVisual;
        actionBtn.Click += (_, _) =>
        {
            if (model.IsListening) model.ToggleListening();
            else if (model.IsBusy) model.Stop();
            else model.ToggleListening();
        };

        var barRow = new Grid { ColumnSpacing = 12, Padding = new Thickness(22, 0, 8, 0) };
        barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var inputSlot = new Grid();
        inputSlot.Children.Add(typingStack);
        inputSlot.Children.Add(listeningRow);
        Grid.SetColumn(inputSlot, 0);
        Grid.SetColumn(levelMeter, 1);
        Grid.SetColumn(actionBtn, 2);
        barRow.Children.Add(inputSlot);
        barRow.Children.Add(levelMeter);
        barRow.Children.Add(actionBtn);

        barHost.Children.Add(barGlass);
        barHost.Children.Add(voiceGlow);
        barHost.Children.Add(barRow);
        barHost.PointerPressed += (_, e) =>
        {
            if (e.GetCurrentPoint(barHost).Properties.IsLeftButtonPressed && e.OriginalSource is not TextBox)
                DragStarted?.Invoke();
        };

        // Status row (idle pills + settings gear, or output card)
        idleCapsules = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var gearHost = new Grid { Width = 40, Height = 40 };
        var gearDisc = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 40, Height = 40, IsHitTestVisible = false };
        HudGlass.Dress(gearDisc);
        gearHost.Children.Add(gearDisc);
        gearHost.Children.Add(new FontIcon { Glyph = "\uE713", FontSize = 18, Foreground = new SolidColorBrush(Colors.White) });
        var gearBtn = ControlPalette.CreateBareButton();
        gearBtn.Width = gearBtn.MinWidth = 40;
        gearBtn.Height = gearBtn.MinHeight = 40;
        gearBtn.Content = gearHost;
        gearBtn.Click += (_, _) => this.onOpenSettings();
        HoverTip.Attach(gearBtn, Loc.T("Bar_Settings"));

        statusIdleRow = new Grid { Width = 560, Height = 40 };
        statusIdleRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        statusIdleRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(idleCapsules, 0);
        Grid.SetColumn(gearBtn, 1);
        statusIdleRow.Children.Add(idleCapsules);
        statusIdleRow.Children.Add(gearBtn);

        agentMenuCard = new AgentMenuCard(
            onSelect: body => _ = model.SetDeciderAsync(body),
            onClose: () => SetAgentMenuOpen(false));

        taskRows = new StackPanel { Spacing = 8, Width = 560 };

        rootStack.Children.Add(barHost);
        rootStack.Children.Add(statusIdleRow);
        rootStack.Children.Add(CreateVoiceMenu());
        rootStack.Children.Add(agentMenuCard);
        rootStack.Children.Add(taskRows);
        Children.Add(rootStack);

        model.StateChanged += () => { Refresh(); onLayoutChanged(); };
        model.LevelsChanged += () =>
        {
            levelMeter.UpdateLevels(model.Levels);
            voiceGlow.UpdateLevel(model.Levels[^1]);
        };
        board.Changed += () => { RefreshTasks(); onLayoutChanged(); };
        Refresh();
    }

    public bool FocusInput() => inputBox.Focus(FocusState.Programmatic);

    void OnInputKeyDown(object sender, KeyRoutedEventArgs e)
    {
        var ctrl = Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(VirtualKey.Control).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);
        if (e.Key == VirtualKey.Enter) { e.Handled = true; model.Submit(); return; }
        if (e.Key == VirtualKey.Escape) { e.Handled = true; EscapeRequested?.Invoke(); return; }
        if (ctrl && e.Key == VirtualKey.N) { e.Handled = true; model.NewTask(); return; }
        if (ctrl && e.Key is (VirtualKey)187 or VirtualKey.Add) { e.Handled = true; ScaleRequested?.Invoke(1); return; }
        if (ctrl && e.Key is (VirtualKey)189 or VirtualKey.Subtract) { e.Handled = true; ScaleRequested?.Invoke(-1); return; }
        if (ctrl && e.Key is VirtualKey.Number0 or VirtualKey.NumberPad0) { e.Handled = true; ScaleRequested?.Invoke(0); }
    }
}
