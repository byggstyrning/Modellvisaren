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
using Modellvisaren.Services.Drawings;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;

namespace Modellvisaren.Views;

/// <summary>
/// The DWG tab: DWG and DXF drawings seen flat, as in a CAD program. The view is
/// <see cref="ModelViewer"/> showing <c>drawing.html</c> (viewer/src/drawing-page.js);
/// the app reads each drawing (Services/Drawings/DrawingReader) and serves it as
/// JSON. A click on a line or a text fills the properties pane here.
/// </summary>
public sealed partial class DwgPage : Page
{
    /// <summary>The drawings open, in the order opened. Static: a language change replaces the page and it opens them again.</summary>
    private static readonly List<string> _paths = new();

    private static bool IsOpen(string path) => _paths.Exists(open => string.Equals(open, path, StringComparison.OrdinalIgnoreCase));

    public DwgPage()
    {
        InitializeComponent();
        NavigationCacheMode = Microsoft.UI.Xaml.Navigation.NavigationCacheMode.Required;
        ViewerSettings.Changed += (_, _) => Viewer.ApplySettings();
        Viewer.Opened += (_, opened) =>
        {
            if (!IsOpen(opened.Path))
            {
                return;
            }
            Progress.Visibility = Visibility.Collapsed;
            FitButton.IsEnabled = true;
            ShowOpen();
        };
        Viewer.Failed += (_, failure) =>
        {
            if (failure.Path is not { } path)
            {
                FileText.Text = Lang.T($"Fel i visaren: {failure.Reason}", $"Viewer error: {failure.Reason}");
                return;
            }
            _paths.RemoveAll(open => string.Equals(open, path, StringComparison.OrdinalIgnoreCase));
            Progress.Visibility = Visibility.Collapsed;
            if (_paths.Count == 0)
            {
                ShowEmpty();
            }
            FileText.Text = Lang.T($"Kunde inte öppna {Path.GetFileName(path)}: {failure.Reason}",
                $"Could not open {Path.GetFileName(path)}: {failure.Reason}");
            DiagnosticLog.Write("dwg: kunde inte öppna", null, new[] { $"file    : {path}", $"reason  : {failure.Reason}" });
        };
        Viewer.Lost += (_, reason) =>
        {
            _paths.Clear();
            ShowEmpty();
            FileText.Text = Lang.T($"Kunde inte öppna: {reason}", $"Could not open: {reason}");
        };
        Viewer.Closed += (_, path) =>
        {
            // The ✕ on a drawing in the page's list: that file only.
            _paths.RemoveAll(open => string.Equals(open, path, StringComparison.OrdinalIgnoreCase));
            if (_paths.Count == 0)
            {
                ShowEmpty();
            }
            else
            {
                ShowOpen();
            }
        };
        Viewer.Selected += (_, item) => ShowItem(item);
        ShowItem(null);
        PreviewKeyDown += (_, args) =>
        {
            if (args.Key == Windows.System.VirtualKey.Escape)
            {
                Viewer.ClearSelection();
                ShowItem(null);
                args.Handled = true;
            }
        };
        _paths.RemoveAll(path => !File.Exists(path));
        foreach (var path in _paths)
        {
            Load(path);
        }
    }

    protected override void OnNavigatedTo(Microsoft.UI.Xaml.Navigation.NavigationEventArgs args)
    {
        base.OnNavigatedTo(args);
        Viewer.ApplySettings();
    }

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
        EmptyState.Visibility = Visibility.Collapsed;
        CloseButton.IsEnabled = true;
        Progress.Visibility = Visibility.Visible;
        FileText.Text = Lang.T($"{Path.GetFileName(path)} — läser ritningen", $"{Path.GetFileName(path)} — reading the drawing");
        OpenText.Text = Lang.T("Lägg till", "Add");
        Viewer.Open(path);
    }

    private void ShowOpen()
    {
        FileText.Text = _paths.Count == 1
            ? _paths[0]
            : Lang.T($"{_paths.Count} ritningar: ", $"{_paths.Count} drawings: ") + string.Join(", ", _paths.Select(Path.GetFileName));
        ToolTipService.SetToolTip(FileText, _paths.Count == 0 ? null : string.Join("\n", _paths));
        OpenText.Text = _paths.Count > 0 ? Lang.T("Lägg till", "Add") : Lang.T("Öppna", "Open");
    }

    private void ShowEmpty()
    {
        EmptyState.Visibility = Visibility.Visible;
        Progress.Visibility = Visibility.Collapsed;
        FitButton.IsEnabled = false;
        CloseButton.IsEnabled = false;
        FileText.Text = string.Empty;
        ToolTipService.SetToolTip(FileText, null);
        OpenText.Text = Lang.T("Öppna", "Open");
        ShowItem(null);
    }

    private async void OnOpen(object sender, RoutedEventArgs args)
    {
        try
        {
            foreach (var path in await Pickers.OpenFilesAsync(".dwg", ".dxf"))
            {
                Open(path);
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("dwg: open", exception);
        }
    }

    private void OnFit(object sender, RoutedEventArgs args) => Viewer.Fit();

    private void OnClose(object sender, RoutedEventArgs args)
    {
        _paths.Clear();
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
            var files = (await args.DataView.GetStorageItemsAsync()).OfType<StorageFile>()
                .Where(file => DrawingReader.Handles(file.Path))
                .ToList();
            if (files.Count == 0)
            {
                FileText.Text = Lang.T("Bara .dwg- och .dxf-filer kan öppnas här.", "Only .dwg and .dxf files can be opened here.");
                return;
            }
            foreach (var file in files)
            {
                Open(file.Path);
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("dwg: drop", exception);
        }
    }

    // ------------------------------------------------------------ properties

    private void ShowItem(JsonElement? picked)
    {
        Groups.Children.Clear();
        if (picked is not { } item)
        {
            ItemTitle.Visibility = Visibility.Collapsed;
            ItemSubtitle.Text = Lang.T(
                "Klicka på en linje eller en text. Esc avmarkerar.\nDra: panorera · hjul: zooma · F eller dubbelklick: hela ritningen. Ritningarna och deras lager slås av och på i listan till höger i ritningen; ✕ stänger en ritning.",
                "Click a line or a text. Esc clears.\nDrag: pan · wheel: zoom · F or double-click: whole drawing. Drawings and their layers are switched in the list at the right of the drawing; ✕ closes one drawing.");
            return;
        }
        ItemTitle.Visibility = Visibility.Visible;
        ItemTitle.Text = Str(item, "name");
        ItemSubtitle.Text = string.Join("  ·  ", new[] { Str(item, "category"), _paths.Count > 1 ? Str(item, "file") : string.Empty }.Where(s => s.Length > 0));
        var attributes = item.GetProperty("attributes").EnumerateArray().Select(a => (Str(a, "name"), Str(a, "value"))).ToList();
        Groups.Children.Add(Group(Lang.T("Objekt", "Entity"), attributes));
        foreach (var group in item.GetProperty("groups").EnumerateArray())
        {
            Groups.Children.Add(Group(Str(group, "name"), group.GetProperty("properties").EnumerateArray().Select(p => (Str(p, "name"), Str(p, "value"))).ToList()));
        }
    }

    private static Expander Group(string title, IList<(string Name, string Value)> rows)
    {
        var table = new Grid { ColumnSpacing = 12, RowSpacing = 6 };
        table.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(100) });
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
            var value = new TextBlock { Text = rows[i].Value.Length > 0 ? rows[i].Value : "—", TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };
            Grid.SetRow(key, i);
            Grid.SetRow(value, i);
            Grid.SetColumn(value, 1);
            table.Children.Add(key);
            table.Children.Add(value);
        }
        return new Expander
        {
            Header = new TextBlock { Text = title, FontWeight = FontWeights.SemiBold },
            Content = table,
            IsExpanded = true,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
        };
    }

    private static string Str(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? string.Empty
            : string.Empty;
}
