using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Floating output card matching macOS <c>OutputCard.swift</c>: hugs the text width (up to 560 DIP) while collapsed,
/// where a longer result wraps onto more lines and the card grows down; expands to full width (560 DIP) when the
/// transcript is open, with a 40 DIP circular close disc once finished.
/// </summary>
public sealed partial class OutputCard : Grid
{
    const double MaxTotalWidth = 560;
    const double DiscSize = 40;
    const double Gap = 8;
    /// Above and below the collapsed text: one line sits centred in a 40 DIP row (macOS <c>OutputCard.textInset</c>).
    const double TextInset = 9;

    readonly Grid cardHost;
    readonly Grid iconHost;
    readonly TextBlock headerText;
    readonly FontIcon chevron;
    readonly ScrollViewer transcriptScroll;
    readonly StackPanel transcriptList;
    readonly Button closeDisc;
    readonly Action onToggleExpand;
    readonly Action onDismiss;
    readonly Action? onDragStarted;
    readonly Action? onRequestFocus;
    Point? dragOrigin;
    bool dragged;

    public OutputCard(Action onToggleExpand, Action onDismiss, Action? onDragStarted = null, Action? onRequestFocus = null)
    {
        this.onToggleExpand = onToggleExpand;
        this.onDismiss = onDismiss;
        this.onDragStarted = onDragStarted;
        this.onRequestFocus = onRequestFocus;

        MaxWidth = MaxTotalWidth;
        HorizontalAlignment = HorizontalAlignment.Left;
        VerticalAlignment = VerticalAlignment.Top;
        ColumnSpacing = Gap;
        ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        // Top-aligned on the first line of a wrapped result, as macOS aligns the symbol to the first baseline.
        iconHost = new Grid { Width = 18, Height = 18, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 2, 0, 0) };
        headerText = new TextBlock
        {
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Top,
        };
        chevron = new FontIcon
        {
            Glyph = "\uE70D",
            FontSize = 12,
            Foreground = new SolidColorBrush(Color.FromArgb(170, 255, 255, 255)),
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, 5, 0, 0),
        };

        var headerRow = new Grid
        {
            MinHeight = DiscSize,
            ColumnSpacing = Gap,
            Padding = new Thickness(16, TextInset, 16, TextInset),
        };
        headerRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        headerRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        headerRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(iconHost, 0);
        Grid.SetColumn(headerText, 1);
        Grid.SetColumn(chevron, 2);
        headerRow.Children.Add(iconHost);
        headerRow.Children.Add(headerText);
        headerRow.Children.Add(chevron);

        var headerBtn = ControlPalette.CreateBareButton();
        headerBtn.HorizontalAlignment = HorizontalAlignment.Stretch;
        headerBtn.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        headerBtn.Content = headerRow;
        headerBtn.Click += (_, _) => { if (!dragged) this.onToggleExpand(); dragged = false; };

        transcriptList = new StackPanel { Spacing = 4, Padding = new Thickness(16, 0, 16, 16) };
        transcriptList.AddHandler(PointerPressedEvent, new PointerEventHandler((_, _) => this.onRequestFocus?.Invoke()), true);
        transcriptScroll = new ScrollViewer
        {
            MaxHeight = 230,
            Visibility = Visibility.Collapsed,
            Content = transcriptList,
        };
        AutoHideScrollBar.Attach(transcriptScroll);

        var bodyStack = new StackPanel { HorizontalAlignment = HorizontalAlignment.Stretch };
        bodyStack.Children.Add(headerBtn);
        bodyStack.Children.Add(transcriptScroll);

        cardHost = new Grid
        {
            HorizontalAlignment = HorizontalAlignment.Left,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(cardHost, 20);
        cardHost.Children.Add(bodyStack);
        cardHost.AddHandler(PointerPressedEvent, new PointerEventHandler(OnCardPointerPressed), true);
        cardHost.AddHandler(PointerMovedEvent, new PointerEventHandler(OnCardPointerMoved), true);
        cardHost.AddHandler(PointerReleasedEvent, new PointerEventHandler((_, _) => dragOrigin = null), true);
        Grid.SetColumn(cardHost, 0);
        Children.Add(cardHost);

        var closeHost = new Grid { Width = DiscSize, Height = DiscSize };
        var closeFill = new Ellipse { Width = DiscSize, Height = DiscSize, IsHitTestVisible = false };
        HudGlass.Dress(closeFill);
        closeHost.Children.Add(closeFill);
        closeHost.Children.Add(CreateCloseGlyph());
        closeDisc = ControlPalette.CreateBareButton();
        closeDisc.Width = closeDisc.MinWidth = DiscSize;
        closeDisc.Height = closeDisc.MinHeight = DiscSize;
        closeDisc.VerticalAlignment = VerticalAlignment.Top;
        closeDisc.Content = closeHost;
        closeDisc.Click += (_, _) => this.onDismiss();
        Grid.SetColumn(closeDisc, 1);
        Children.Add(closeDisc);
    }

    void OnCardPointerPressed(object sender, PointerRoutedEventArgs e)
    {
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) return;
        dragOrigin = e.GetCurrentPoint(cardHost).Position;
        dragged = false;
    }

    void OnCardPointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (dragOrigin is not { } start || onDragStarted is null) return;
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) { dragOrigin = null; return; }
        var cur = e.GetCurrentPoint(cardHost).Position;
        if (Math.Abs(cur.X - start.X) < 5 && Math.Abs(cur.Y - start.Y) < 5) return;
        dragOrigin = null;
        dragged = true;
        onDragStarted();
    }

    public void Update(HudModel model)
    {
        iconHost.Children.Clear();
        iconHost.Children.Add(model.Phase switch
        {
            HudPhase.Running => CreateSparkleGlyph(),
            HudPhase.Finished => CreateCheckCircleGlyph(),
            HudPhase.Queued => new FontIcon { Glyph = "\uE823", FontSize = 16, Foreground = new SolidColorBrush(Colors.White) },
            HudPhase.Failed => new FontIcon { Glyph = "\uE7BA", FontSize = 16, Foreground = new SolidColorBrush(Colors.White) },
            _ => new FontIcon { Glyph = "\uE950", FontSize = 16, Foreground = new SolidColorBrush(Colors.White) },
        });

        var open = model.OutputOpen;
        var closable = model.Phase is not (HudPhase.Running or HudPhase.Idle);
        var maxCardW = closable ? MaxTotalWidth - DiscSize - Gap : MaxTotalWidth;

        headerText.Text = open ? Loc.T("Bar_Output") : model.Activity;
        // Collapsed, the whole result shows, wrapped; open, the header is one line over the transcript.
        headerText.TextWrapping = open ? TextWrapping.NoWrap : TextWrapping.Wrap;
        headerText.TextTrimming = open ? TextTrimming.CharacterEllipsis : TextTrimming.None;
        headerText.MaxLines = open ? 1 : 0;
        chevron.Glyph = open ? "\uE70E" : "\uE70D";
        chevron.Visibility = model.Phase == HudPhase.Running ? Visibility.Visible : Visibility.Collapsed;

        closeDisc.Visibility = closable ? Visibility.Visible : Visibility.Collapsed;
        transcriptScroll.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        cardHost.MaxWidth = maxCardW;
        cardHost.Width = open ? maxCardW : double.NaN;
        cardHost.MinHeight = open ? 286 : DiscSize;

        if (open)
        {
            transcriptList.Children.Clear();
            var lines = model.Transcript.Count > 0 ? model.Transcript : [model.Activity];
            foreach (var line in lines)
            {
                transcriptList.Children.Add(new TextBlock
                {
                    Text = line,
                    FontFamily = new FontFamily("Segoe UI Variable Text"),
                    FontSize = 12,
                    Foreground = new SolidColorBrush(Color.FromArgb(255, 0xE9, 0xE9, 0xE9)),
                    TextWrapping = TextWrapping.Wrap,
                    IsTextSelectionEnabled = true,
                });
            }
            transcriptScroll.ChangeView(null, transcriptScroll.ScrollableHeight, null, disableAnimation: true);
        }
    }

    internal static FrameworkElement CreateSparkleGlyph()
    {
        var fig = new PathFigure { StartPoint = new Point(8, 0.5), IsClosed = true, IsFilled = true };
        fig.Segments.Add(new QuadraticBezierSegment { Point1 = new Point(8.8, 7.2), Point2 = new Point(15.5, 8) });
        fig.Segments.Add(new QuadraticBezierSegment { Point1 = new Point(8.8, 8.8), Point2 = new Point(8, 15.5) });
        fig.Segments.Add(new QuadraticBezierSegment { Point1 = new Point(7.2, 8.8), Point2 = new Point(0.5, 8) });
        fig.Segments.Add(new QuadraticBezierSegment { Point1 = new Point(7.2, 7.2), Point2 = new Point(8, 0.5) });
        var geo = new PathGeometry();
        geo.Figures.Add(fig);
        return new Microsoft.UI.Xaml.Shapes.Path
        {
            Width = 16,
            Height = 16,
            Fill = new SolidColorBrush(Colors.White),
            Data = geo,
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
        };
    }

    internal static FrameworkElement CreateCheckCircleGlyph()
    {
        var canvas = new Canvas { Width = 16, Height = 16, VerticalAlignment = VerticalAlignment.Center };
        var white = new SolidColorBrush(Colors.White);
        canvas.Children.Add(new Ellipse { Width = 15, Height = 15, Stroke = white, StrokeThickness = 1.4 });
        var check = new Polyline
        {
            Stroke = white,
            StrokeThickness = 1.5,
            StrokeLineJoin = PenLineJoin.Round,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            Points = [new Point(4.3, 8.0), new Point(6.9, 10.6), new Point(11.4, 5.4)],
        };
        canvas.Children.Add(check);
        return canvas;
    }

    static FrameworkElement CreateCloseGlyph()
    {
        var canvas = new Canvas { Width = 12, Height = 12, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, IsHitTestVisible = false };
        var white = new SolidColorBrush(Colors.White);
        static Line Stroke(double x1, double y1, double x2, double y2, Brush b) => new()
        {
            X1 = x1, Y1 = y1, X2 = x2, Y2 = y2,
            Stroke = b, StrokeThickness = 2.0,
            StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
        };
        canvas.Children.Add(Stroke(1, 1, 11, 11, white));
        canvas.Children.Add(Stroke(11, 1, 1, 11, white));
        return canvas;
    }
}
