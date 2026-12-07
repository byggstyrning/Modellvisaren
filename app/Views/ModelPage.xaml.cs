using System;
using System.Collections.Generic;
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
/// The one page that does anything: open models, look at them, click an
/// element, read its properties. Every open adds a model to the view;
/// Stäng modell empties it. The view is <see cref="ModelViewer"/>; the
/// properties pane is built here from the JSON the page sends
/// (viewer/src/props.js).
/// </summary>
public sealed partial class ModelPage : Page
{
    /// <summary>
    /// The models open or opening, in the order they were opened. Static,
    /// because a language change REPLACES the frame and with it this page: the
    /// new page opens the same models again.
    /// </summary>
    private static readonly List<string> _paths = new();

    private static bool _launchFileTaken;

    /// <summary>The point clouds being indexed: the bar shows their progress until each is done.</summary>
    private readonly HashSet<string> _indexing = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>When each open started, for the log line that says how long it took.</summary>
    private readonly Dictionary<string, DateTime> _openedAt = new(StringComparer.OrdinalIgnoreCase);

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

    private static bool IsOpen(string path) => _paths.Exists(open => string.Equals(open, path, StringComparison.OrdinalIgnoreCase));

    public ModelPage()
    {
        InitializeComponent();
        // KEPT while the user is in Inställningar or Om: a new page would open
        // the models again, which for a 1.3 GB model is minutes. A language
        // change still replaces the frame, and that one does reopen.
        NavigationCacheMode = Microsoft.UI.Xaml.Navigation.NavigationCacheMode.Required;
        ViewerSettings.Changed += (_, _) => Viewer.ApplySettings();
        Viewer.Progress += (_, progress) =>
        {
            if (!IsOpen(progress.Path))
            {
                // Closed while opening: the page's last words are not news.
                return;
            }
            var (path, share) = progress;
            Progress.Visibility = Visibility.Visible;
            Progress.IsIndeterminate = share <= 0 || share >= 1;
            Progress.Value = share;
            // A big model takes minutes; the number says it is moving. The
            // first third is reading the file, the rest converting it.
            FileText.Text = share < 1.0 / 3
                ? Lang.T($"{path} — läser {share * 3:P0}", $"{path} — reading {share * 3:P0}")
                : Lang.T($"{path} — bearbetar {(share - 1.0 / 3) * 1.5:P0}", $"{path} — processing {(share - 1.0 / 3) * 1.5:P0}");
        };
        Viewer.Indexing += (_, indexing) =>
        {
            if (!IsOpen(indexing.Path))
            {
                return;
            }
            var (path, stage, share) = indexing;
            if (stage == "done")
            {
                _indexing.Remove(path);
                if (_indexing.Count == 0)
                {
                    Progress.Visibility = Visibility.Collapsed;
                    ShowOpen();
                }
                return;
            }
            _indexing.Add(path);
            Progress.Visibility = Visibility.Visible;
            Progress.IsIndeterminate = share <= 0;
            Progress.Value = share;
            // Pass A reads the scan (the first 30 %), pass B builds the octree; a preview is shown in between.
            FileText.Text = stage == "reading"
                ? Lang.T($"{Path.GetFileName(path)} — läser punktmolnet {share / 0.3:P0}", $"{Path.GetFileName(path)} — reading the point cloud {share / 0.3:P0}")
                : Lang.T($"{Path.GetFileName(path)} — bygger punktmolnet {(share - 0.3) / 0.7:P0} (förhandsvisning)",
                    $"{Path.GetFileName(path)} — building the point cloud {(share - 0.3) / 0.7:P0} (preview)");
        };
        Viewer.Opened += (_, opened) =>
        {
            if (!IsOpen(opened.Path))
            {
                return;
            }
            if (_indexing.Contains(opened.Path))
            {
                // A preview is on screen; the cloud is still being built.
                FitButton.IsEnabled = true;
                return;
            }
            Progress.Visibility = Visibility.Collapsed;
            FitButton.IsEnabled = true;
            ShowOpen();
            DiagnosticLog.Write("öppnad", null, new[]
            {
                $"file    : {opened.Path}",
                $"size    : {SizeOf(opened.Path) / 1e6:0} MB",
                $"seconds : {(DateTime.Now - _openedAt.GetValueOrDefault(opened.Path, DateTime.Now)).TotalSeconds:0}",
                $"from    : {opened.From}",
                $"open    : {_paths.Count}",
            });
        };
        Viewer.Failed += (_, failure) =>
        {
            if (failure.Path is not { } path)
            {
                // An error of the page's own; the models stay as they are.
                FileText.Text = Lang.T($"Fel i visaren: {failure.Reason}", $"Viewer error: {failure.Reason}");
                return;
            }
            if (!IsOpen(path))
            {
                return;
            }
            _paths.RemoveAll(open => string.Equals(open, path, StringComparison.OrdinalIgnoreCase));
            _indexing.Remove(path);
            Progress.Visibility = Visibility.Collapsed;
            if (_paths.Count == 0)
            {
                ShowEmpty();
            }
            FileText.Text = Lang.T($"Kunde inte öppna {Path.GetFileName(path)}: {failure.Reason}",
                $"Could not open {Path.GetFileName(path)}: {failure.Reason}");
            DiagnosticLog.Write("kunde inte öppna", null, new[]
            {
                $"file    : {path}",
                $"size    : {SizeOf(path) / 1e6:0} MB",
                $"reason  : {failure.Reason}",
            });
        };
        Viewer.Lost += (_, reason) =>
        {
            var lost = _paths.ToList();
            _paths.Clear();
            ShowEmpty();
            FileText.Text = Lang.T($"Kunde inte öppna: {reason}", $"Could not open: {reason}");
            DiagnosticLog.Write("kunde inte öppna", null, new[]
            {
                $"files   : {(lost.Count == 0 ? "-" : string.Join(" | ", lost))}",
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
            if (!IsOpen(launched))
            {
                _paths.Add(launched);
            }
        }
        _paths.RemoveAll(path => !File.Exists(path));
        foreach (var path in _paths)
        {
            Load(path);
        }
    }

    /// <summary>Back from Inställningar: the theme may have changed under the kept page.</summary>
    protected override void OnNavigatedTo(Microsoft.UI.Xaml.Navigation.NavigationEventArgs args)
    {
        base.OnNavigatedTo(args);
        Viewer.ApplySettings();
    }

    /// <summary>
    /// Adds a model to the view, beside the ones already in it; Stäng modell
    /// empties it. A file that is already open is not opened twice.
    /// </summary>
    private void Open(string path)
    {
        if (IsOpen(path))
        {
            FileText.Text = Lang.T($"{Path.GetFileName(path)} är redan öppen.", $"{Path.GetFileName(path)} is already open.");
            return;
        }
        _paths.Add(path);
        Load(path);
    }

    private void Load(string path)
    {
        _openedAt[path] = DateTime.Now;
        EmptyState.Visibility = Visibility.Collapsed;
        CloseButton.IsEnabled = true;
        ShowOpen();
        Progress.Visibility = Visibility.Visible;
        Progress.IsIndeterminate = true;
        Viewer.Open(path);
    }

    /// <summary>What is open, in the bar: the path of one model, the names of several.</summary>
    private void ShowOpen()
    {
        FileText.Text = _paths.Count == 1
            ? _paths[0]
            : Lang.T($"{_paths.Count} modeller: ", $"{_paths.Count} models: ") + string.Join(", ", _paths.Select(Path.GetFileName));
        ToolTipService.SetToolTip(FileText, _paths.Count == 0 ? null : string.Join("\n", _paths));
        ShowOpenLabel();
    }

    /// <summary>
    /// The open button says what it will do: with a model in the view (or on
    /// its way) a new file is ADDED beside it, so the button says so.
    /// </summary>
    private void ShowOpenLabel()
    {
        var adding = _paths.Count > 0;
        OpenText.Text = adding ? Lang.T("Lägg till", "Add") : Lang.T("Öppna", "Open");
        OpenIcon.Glyph = adding ? "" : "";
    }

    /// <summary>The bar and the view with nothing open.</summary>
    private void ShowEmpty()
    {
        EmptyState.Visibility = Visibility.Visible;
        Progress.Visibility = Visibility.Collapsed;
        FitButton.IsEnabled = false;
        CloseButton.IsEnabled = false;
        FileText.Text = string.Empty;
        ToolTipService.SetToolTip(FileText, null);
        ShowOpenLabel();
        ShowItem(null);
    }

    private async void OnOpen(object sender, RoutedEventArgs args)
    {
        try
        {
            // Several at once: a project's models and its scans, in the order the dialog gives them.
            foreach (var path in await Pickers.OpenFilesAsync(".ifc", ".e57", ".dwg", ".dxf"))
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

    /// <summary>Empties the viewer: every model goes, open or still opening, and nothing reopens them.</summary>
    private void OnClose(object sender, RoutedEventArgs args)
    {
        _paths.Clear();
        _openedAt.Clear();
        _indexing.Clear();
        Viewer.CloseModel();
        ShowEmpty();
    }

    private void OnDragOver(object sender, DragEventArgs args)
    {
        if (args.DataView.Contains(StandardDataFormats.StorageItems))
        {
            args.AcceptedOperation = DataPackageOperation.Link;
            args.DragUIOverride.Caption = _paths.Count == 0 ? Lang.T("Öppna", "Open") : Lang.T("Lägg till", "Add");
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
            var ifcs = items.OfType<StorageFile>()
                .Where(file => file.FileType.Equals(".ifc", StringComparison.OrdinalIgnoreCase)
                    || file.FileType.Equals(".e57", StringComparison.OrdinalIgnoreCase)
                    || file.FileType.Equals(".dwg", StringComparison.OrdinalIgnoreCase)
                    || file.FileType.Equals(".dxf", StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (ifcs.Count == 0)
            {
                FileText.Text = Lang.T("Bara .ifc-, .e57-, .dwg- och .dxf-filer kan öppnas.", "Only .ifc, .e57, .dwg and .dxf files can be opened.");
                return;
            }
            // Several at once are opened one after another, in the order dropped.
            foreach (var ifc in ifcs)
            {
                Open(ifc.Path);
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
        // With several models open, which file the element is from.
        var file = _paths.Count > 1 ? Str(item, "file") : string.Empty;
        ItemSubtitle.Text = string.Join("  ·  ", new[] { category, type, file }.Where(s => s.Length > 0));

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
