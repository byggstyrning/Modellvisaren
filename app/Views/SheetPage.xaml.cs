using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Modellvisaren.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;

namespace Modellvisaren.Views;

/// <summary>
/// The Ritning page: the IFC model and a table of the elements of one IFC
/// class, and beside them, when one is opened, a sheet PDF exported from the
/// same Revit file (docs/BESLUT.md 24). The sheet is optional.
/// The sheet, the model and the table are ONE web page
/// (viewer/src/sheet/sheet-page.js) in a <see cref="ModelViewer"/>; this page
/// opens the files and says what is open. It has its own viewer, apart from the
/// Modell page's: what is open here is not open there.
/// </summary>
public sealed partial class SheetPage : Page
{
    private const string SheetsKey = "SheetPagePdfs";
    private const string ModelsKey = "SheetPageIfcs";

    /// <summary>
    /// The sheets and the models open or opening, in the order they were
    /// opened. Static, because a language change REPLACES the frame and with it
    /// this page: the new page opens the same files again. Kept between
    /// sessions too (LocalSettings), so the tab comes back as it was left.
    /// </summary>
    private static readonly List<string> _pdfs = new();
    private static readonly List<string> _ifcs = new();
    private static bool _restored;

    private string? _status;

    public SheetPage()
    {
        InitializeComponent();
        // KEPT while the user is on another page: a new page would open the models again.
        NavigationCacheMode = Microsoft.UI.Xaml.Navigation.NavigationCacheMode.Required;
        ViewerSettings.Changed += (_, _) => Viewer.ApplySettings();

        Viewer.Progress += (_, progress) =>
        {
            if (!IsOpen(_ifcs, progress.Path))
            {
                return;
            }
            var (path, share) = progress;
            Progress.Visibility = Visibility.Visible;
            Progress.IsIndeterminate = share <= 0 || share >= 1;
            Progress.Value = share;
            var name = Path.GetFileName(path);
            FileText.Text = share < 1.0 / 3
                ? Lang.T($"{name} — läser {share * 3:P0}", $"{name} — reading {share * 3:P0}")
                : Lang.T($"{name} — bearbetar {(share - 1.0 / 3) * 1.5:P0}", $"{name} — processing {(share - 1.0 / 3) * 1.5:P0}");
        };
        Viewer.Opened += (_, opened) =>
        {
            if (IsOpen(_ifcs, opened.Path))
            {
                Progress.Visibility = Visibility.Collapsed;
                ShowOpen();
            }
        };
        Viewer.Failed += (_, failure) =>
        {
            if (failure.Path is not { } path)
            {
                _status = Lang.T($"Fel i visaren: {failure.Reason}", $"Viewer error: {failure.Reason}");
                ShowOpen();
                return;
            }
            if (!IsOpen(_ifcs, path))
            {
                return;
            }
            _ifcs.RemoveAll(open => Same(open, path));
            Remember();
            Progress.Visibility = Visibility.Collapsed;
            _status = Lang.T($"Kunde inte öppna {Path.GetFileName(path)}: {failure.Reason}",
                $"Could not open {Path.GetFileName(path)}: {failure.Reason}");
            ShowOpen();
        };
        Viewer.Lost += (_, reason) =>
        {
            _ifcs.Clear();
            _pdfs.Clear();
            Remember();
            _status = Lang.T($"Kunde inte öppna: {reason}", $"Could not open: {reason}");
            ShowOpen();
        };
        Viewer.SheetOpened += (_, sheet) =>
        {
            // A PDF that has been through Bluebeam, or was printed, has no ids: say so, or the
            // table is just empty with no reason given.
            _status = sheet.Marked == 0
                ? Lang.T(
                    $"{Path.GetFileName(sheet.Path)} har inga ElementId: den är inte exporterad från Revit med id:n, eller har gått genom ett annat program.",
                    $"{Path.GetFileName(sheet.Path)} has no ElementIds: it was not exported from Revit with ids, or has been through another program.")
                : null;
            ShowOpen();
        };
        Viewer.SheetFailed += (_, sheet) =>
        {
            _status = Lang.T($"Kunde inte öppna {Path.GetFileName(sheet.Path)}: {sheet.Reason}",
                $"Could not open {Path.GetFileName(sheet.Path)}: {sheet.Reason}");
            ShowOpen();
        };

        if (!_restored)
        {
            _restored = true;
            _pdfs.AddRange(Recall(SheetsKey));
            _ifcs.AddRange(Recall(ModelsKey));
        }
        _pdfs.RemoveAll(path => !File.Exists(path));
        _ifcs.RemoveAll(path => !File.Exists(path));
        if (_pdfs.Count > 0)
        {
            Viewer.SetSheets(_pdfs, _pdfs[^1]);
        }
        foreach (var path in _ifcs)
        {
            Load(path);
        }
        ShowOpen();
    }

    /// <summary>Back from Inställningar: the theme may have changed under the kept page.</summary>
    protected override void OnNavigatedTo(Microsoft.UI.Xaml.Navigation.NavigationEventArgs args)
    {
        base.OnNavigatedTo(args);
        Viewer.ApplySettings();
    }

    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    private static bool IsOpen(List<string> list, string path) => list.Exists(open => Same(open, path));

    // ----------------------------------------------------------- what is open

    private void AddSheets(IEnumerable<string> paths)
    {
        string? last = null;
        foreach (var path in paths)
        {
            if (!IsOpen(_pdfs, path))
            {
                _pdfs.Add(path);
            }
            last = path;
        }
        if (last is null)
        {
            return;
        }
        _status = null;
        Remember();
        Viewer.SetSheets(_pdfs, last);
        ShowOpen();
    }

    private void AddModels(IEnumerable<string> paths)
    {
        foreach (var path in paths)
        {
            if (IsOpen(_ifcs, path))
            {
                _status = Lang.T($"{Path.GetFileName(path)} är redan öppen.", $"{Path.GetFileName(path)} is already open.");
                continue;
            }
            _ifcs.Add(path);
            Load(path);
        }
        Remember();
        ShowOpen();
    }

    private void Load(string path)
    {
        Progress.Visibility = Visibility.Visible;
        Progress.IsIndeterminate = true;
        Viewer.Open(path);
    }

    /// <summary>The bar: what is open, or what went wrong last.</summary>
    private void ShowOpen()
    {
        var any = _pdfs.Count > 0 || _ifcs.Count > 0;
        EmptyState.Visibility = any ? Visibility.Collapsed : Visibility.Visible;
        // With nothing open the page's own hints would show through under "Inget öppet".
        // The VIEW is made see-through here, not the page hidden by its own CSS: a page
        // that started with `visibility: hidden` on its root stayed blank in the WebView2
        // after the class was taken off, though the model had opened (seen in 1.0.35's
        // test build, 2026-11-10; the same page in a browser showed).
        Viewer.Opacity = any ? 1 : 0;
        Viewer.IsHitTestVisible = any;
        CloseButton.IsEnabled = any;
        OpenSheetText.Text = _pdfs.Count > 0 ? Lang.T("Lägg till ritning", "Add sheet") : Lang.T("Öppna ritning", "Open sheet");
        OpenModelText.Text = _ifcs.Count > 0 ? Lang.T("Lägg till IFC", "Add IFC") : Lang.T("Öppna IFC", "Open IFC");
        var names = _pdfs.Concat(_ifcs).Select(Path.GetFileName);
        FileText.Text = _status ?? string.Join(" · ", names);
        ToolTipService.SetToolTip(FileText, any ? string.Join("\n", _pdfs.Concat(_ifcs)) : null);
    }

    private async void OnOpenSheets(object sender, RoutedEventArgs args)
    {
        try
        {
            AddSheets(await Pickers.OpenFilesAsync(".pdf"));
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("open sheet", exception);
        }
    }

    private async void OnOpenModels(object sender, RoutedEventArgs args)
    {
        try
        {
            AddModels(await Pickers.OpenFilesAsync(".ifc"));
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("open model", exception);
        }
    }

    /// <summary>Empties the page: every sheet and model goes, and nothing reopens them.</summary>
    private void OnClose(object sender, RoutedEventArgs args)
    {
        _pdfs.Clear();
        _ifcs.Clear();
        _status = null;
        Remember();
        Viewer.CloseModel();
        Viewer.SetSheets(_pdfs, null);
        Progress.Visibility = Visibility.Collapsed;
        ShowOpen();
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
            var files = (await args.DataView.GetStorageItemsAsync()).OfType<StorageFile>().ToList();
            var pdfs = files.Where(file => file.FileType.Equals(".pdf", StringComparison.OrdinalIgnoreCase)).Select(file => file.Path).ToList();
            var ifcs = files.Where(file => file.FileType.Equals(".ifc", StringComparison.OrdinalIgnoreCase)).Select(file => file.Path).ToList();
            if (pdfs.Count == 0 && ifcs.Count == 0)
            {
                _status = Lang.T("Bara .pdf- och .ifc-filer kan öppnas här.", "Only .pdf and .ifc files can be opened here.");
                ShowOpen();
                return;
            }
            AddSheets(pdfs);
            AddModels(ifcs);
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("drop", exception);
        }
    }

    // ------------------------------------------------------ between sessions

    private static void Remember()
    {
        try
        {
            var values = ApplicationData.Current.LocalSettings.Values;
            values[SheetsKey] = string.Join("|", _pdfs);
            values[ModelsKey] = string.Join("|", _ifcs);
        }
        catch (Exception)
        {
            // Too long for a setting, or no package identity: the files are simply not reopened next time.
        }
    }

    private static IEnumerable<string> Recall(string key)
    {
        try
        {
            return ApplicationData.Current.LocalSettings.Values[key] is string saved
                ? saved.Split('|', StringSplitOptions.RemoveEmptyEntries)
                : Array.Empty<string>();
        }
        catch (Exception)
        {
            return Array.Empty<string>();
        }
    }
}
