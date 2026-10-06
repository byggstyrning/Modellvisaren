using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Modellvisaren.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;

namespace Modellvisaren.Views;

/// <summary>
/// The one page that does anything: open a model, look at it, click an
/// element, read its properties. The view is <see cref="ModelViewer"/>; the
/// properties pane is built here from the JSON the page sends
/// (viewer/src/props.js).
/// </summary>
public sealed partial class ModelPage : Page
{
    /// <summary>
    /// The open model's path. Static, because a language change REPLACES the
    /// frame and with it this page: the new page opens the same model again.
    /// </summary>
    private static string? _current;

    private static bool _launchFileTaken;

    /// <summary>When the open started, for the log line that says how long it took.</summary>
    private DateTime _openedAt;

    private static long SizeOf(string path)
    {
        try
        {
            return new FileInfo(path).Length;
        }
        catch (Exception)
        {
            return 0;
        }
    }

    public ModelPage()
    {
        InitializeComponent();
        // KEPT while the user is in Inställningar or Om: a new page would open
        // the model again, which for a 1.3 GB model is minutes. A language
        // change still replaces the frame, and that one does reopen.
        NavigationCacheMode = Microsoft.UI.Xaml.Navigation.NavigationCacheMode.Required;
        ViewerSettings.Changed += (_, _) => Viewer.ApplySettings();
        Viewer.Progress += (_, share) =>
        {
            if (_current is null)
            {
                // Closed while opening: the page's last words are not news.
                return;
            }
            Progress.Visibility = Visibility.Visible;
            Progress.IsIndeterminate = share <= 0 || share >= 1;
            Progress.Value = share;
            // A big model takes minutes; the number says it is moving. The
            // first third is reading the file, the rest converting it.
            if (_current is { } path)
            {
                FileText.Text = share < 1.0 / 3
                    ? Lang.T($"{path} — läser {share * 3:P0}", $"{path} — reading {share * 3:P0}")
                    : Lang.T($"{path} — bearbetar {(share - 1.0 / 3) * 1.5:P0}", $"{path} — processing {(share - 1.0 / 3) * 1.5:P0}");
            }
        };
        Viewer.Opened += (_, _) =>
        {
            if (_current is null)
            {
                return;
            }
            Progress.Visibility = Visibility.Collapsed;
            FitButton.IsEnabled = true;
            OpenButton.IsEnabled = true;
            if (_current is { } path)
            {
                FileText.Text = path;
                DiagnosticLog.Write("öppnad", null, new[]
                {
                    $"file    : {path}",
                    $"size    : {SizeOf(path) / 1e6:0} MB",
                    $"seconds : {(DateTime.Now - _openedAt).TotalSeconds:0}",
                    $"from    : {Viewer.LastSource}",
                });
            }
        };
        Viewer.Failed += (_, reason) =>
        {
            Progress.Visibility = Visibility.Collapsed;
            OpenButton.IsEnabled = true;
            FileText.Text = Lang.T($"Kunde inte öppna: {reason}", $"Could not open: {reason}");
            DiagnosticLog.Write("kunde inte öppna", null, new[]
            {
                $"file    : {_current ?? "-"}",
                $"size    : {(_current is { } p ? SizeOf(p) / 1e6 : 0):0} MB",
                $"reason  : {reason}",
            });
        };
        Viewer.Selected += (_, item) => ShowItem(item);
        ShowItem(null);

        // Esc deselects wherever the focus is. Inside the model the page
        // handles it itself; this covers the properties pane and the bar,
        // where the key never reaches the WebView2. PreviewKeyDown, not a
        // KeyboardAccelerator: with focus on an expander in the pane the
        // accelerator never fired (seen in the app, 1.0.1 work).
        PreviewKeyDown += (_, args) =>
        {
            if (args.Key == Windows.System.VirtualKey.Escape)
            {
                Viewer.ClearSelection();
                ShowItem(null);
                args.Handled = true;
            }
        };

        if (!_launchFileTaken && App.LaunchFile is { } launched)
        {
            _launchFileTaken = true;
            _current = launched;
        }
        if (_current is { } path && File.Exists(path))
        {
            Open(path);
        }
    }

    /// <summary>Back from Inställningar: the theme may have changed under the kept page.</summary>
    protected override void OnNavigatedTo(Microsoft.UI.Xaml.Navigation.NavigationEventArgs args)
    {
        base.OnNavigatedTo(args);
        Viewer.ApplySettings();
    }

    private void Open(string path)
    {
        _current = path;
        _openedAt = DateTime.Now;
        EmptyState.Visibility = Visibility.Collapsed;
        FitButton.IsEnabled = false;
        CloseButton.IsEnabled = true;
        FileText.Text = path;
        ToolTipService.SetToolTip(FileText, path);
        Progress.Visibility = Visibility.Visible;
        Progress.IsIndeterminate = true;
        ShowItem(null);
        Viewer.Open(path);
    }

    private async void OnOpen(object sender, RoutedEventArgs args)
    {
        try
        {
            if (await Pickers.OpenFileAsync(".ifc") is { } path)
            {
                Open(path);
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("open", exception);
        }
    }

    private void OnFit(object sender, RoutedEventArgs args) => Viewer.Fit();

    /// <summary>Empties the viewer: the model goes, open or still opening, and nothing reopens it.</summary>
    private void OnClose(object sender, RoutedEventArgs args)
    {
        _current = null;
        Viewer.CloseModel();
        EmptyState.Visibility = Visibility.Visible;
        Progress.Visibility = Visibility.Collapsed;
        FitButton.IsEnabled = false;
        CloseButton.IsEnabled = false;
        OpenButton.IsEnabled = true;
        FileText.Text = string.Empty;
        ToolTipService.SetToolTip(FileText, null);
        ShowItem(null);
    }

    private void OnDragOver(object sender, DragEventArgs args)
    {
        if (args.DataView.Contains(StandardDataFormats.StorageItems))
        {
            args.AcceptedOperation = DataPackageOperation.Link;
            args.DragUIOverride.Caption = Lang.T("Öppna", "Open");
        }
    }

    private async void OnDrop(object sender, DragEventArgs args)
    {
        try
        {
            if (!args.DataView.Contains(StandardDataFormats.StorageItems))
            {
                return;
            }
            var items = await args.DataView.GetStorageItemsAsync();
            var ifc = items.OfType<StorageFile>()
                .FirstOrDefault(file => file.FileType.Equals(".ifc", StringComparison.OrdinalIgnoreCase));
            if (ifc is not null)
            {
                Open(ifc.Path);
            }
            else
            {
                FileText.Text = Lang.T("Bara .ifc-filer kan öppnas.", "Only .ifc files can be opened.");
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("drop", exception);
        }
    }

    // ------------------------------------------------------------ properties

    /// <summary>The pane for one item, or the hint when nothing is picked.</summary>
    private void ShowItem(JsonElement? picked)
    {
        Groups.Children.Clear();
        if (picked is not { } item)
        {
            ItemTitle.Visibility = Visibility.Collapsed;
            ItemSubtitle.Text = Lang.T(
                "Klicka på ett element i modellen. Esc avmarkerar.\nVänster: rotera · mitten eller höger: panorera · hjul: zooma · F: hela modellen.",
                "Click an element in the model. Esc clears.\nLeft: orbit · middle or right: pan · wheel: zoom · F: whole model.");
            return;
        }

        var category = Str(item, "category");
        var name = Str(item, "name");
        var type = Str(item, "type");
        ItemTitle.Visibility = Visibility.Visible;
        ItemTitle.Text = name.Length > 0 ? name : category;
        ItemSubtitle.Text = string.Join("  ·  ", new[] { category, type }.Where(s => s.Length > 0));

        // The item's own attributes, with the GlobalId first: it is what is
        // copied into a BCF or a search.
        var attributes = new[] { ("GlobalId", Str(item, "guid")) }
            .Concat(item.GetProperty("attributes").EnumerateArray()
                .Select(a => (Str(a, "name"), Str(a, "value")))
                .Where(a => a.Item1 != "GlobalId"))
            .Where(a => a.Item2.Length > 0)
            .ToList();
        Groups.Children.Add(Group(Lang.T("Attribut", "Attributes"), null, attributes, expanded: true));

        foreach (var group in item.GetProperty("groups").EnumerateArray())
        {
            var origin = Str(group, "origin") == "type" ? Lang.T("typ", "type") : null;
            var rows = group.GetProperty("properties").EnumerateArray()
                .Select(p => (Str(p, "name"), Str(p, "value")))
                .ToList();
            Groups.Children.Add(Group(Str(group, "name"), origin, rows, expanded: Groups.Children.Count < 3));
        }
    }

    private static Expander Group(string title, string? badge, System.Collections.Generic.IList<(string Name, string Value)> rows, bool expanded)
    {
        var table = new Grid { ColumnSpacing = 12, RowSpacing = 6 };
        table.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(140) });
        table.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        for (var i = 0; i < rows.Count; i++)
        {
            table.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var key = new TextBlock
            {
                Text = rows[i].Name,
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true,
                Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
            };
            var value = new TextBlock
            {
                Text = rows[i].Value.Length > 0 ? rows[i].Value : "—",
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true,
            };
            Grid.SetRow(key, i);
            Grid.SetRow(value, i);
            Grid.SetColumn(value, 1);
            table.Children.Add(key);
            table.Children.Add(value);
        }

        var header = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        header.Children.Add(new TextBlock { Text = title, FontWeight = FontWeights.SemiBold, TextTrimming = TextTrimming.CharacterEllipsis });
        header.Children.Add(new TextBlock
        {
            Text = badge is null ? $"{rows.Count}" : $"{badge} · {rows.Count}",
            Foreground = (Brush)Application.Current.Resources["TextFillColorTertiaryBrush"],
        });

        return new Expander
        {
            Header = header,
            Content = table,
            IsExpanded = expanded,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
        };
    }

    private static string Str(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? string.Empty
            : string.Empty;
}
