using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Modellvisaren.Services;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;

namespace Modellvisaren.Views;

/// <summary>
/// The Ritning page: the IFC models and a table of the elements of one IFC
/// class, and beside them, when one is chosen, a sheet PDF exported from the
/// same Revit file (docs/BESLUT.md 24). The sheet is optional.
///
/// The sheet, the model and the table are ONE web page
/// (viewer/src/sheet/sheet-page.js) in a <see cref="ModelViewer"/>; this page
/// opens the files, says what is open, and holds the two choices of the bar:
/// WHAT is shown (one of the sheets, or "3D-modell": no sheet, the whole
/// model) and WHICH of the three views are open (Ritning, 3D, Tabell). It has
/// its own viewer, apart from the Modell page's: what is open here is not open
/// there.
/// </summary>
public sealed partial class SheetPage : Page
{
    private const string SheetsKey = "SheetPagePdfs";
    private const string ModelsKey = "SheetPageIfcs";
    private const string CurrentKey = "SheetPageCurrent";
    private const string PanesKey = "SheetPagePanes";

    /// <summary>
    /// The sheets and the models open or opening, in the order they were
    /// opened. Static, because a language change REPLACES the frame and with it
    /// this page: the new page opens the same files again. Kept between
    /// sessions too (LocalSettings), so the tab comes back as it was left.
    /// </summary>
    private static readonly List<string> _pdfs = new();
    private static readonly List<string> _ifcs = new();

    /// <summary>The sheet shown: one of <see cref="_pdfs"/>, or null for none - the whole model, "3D-modell".</summary>
    private static string? _current;

    /// <summary>
    /// The three views as the person left them. The sheet's is only there with
    /// a sheet to show, whatever this says.
    /// </summary>
    private static (bool Sheet, bool Model, bool Table) _panes = (true, true, true);

    private static bool _restored;

    private string? _status;

    /// <summary>While this page sets the chooser or a switch itself: their events are then not the person's.</summary>
    private bool _setting;

    /// <summary>The sheets (and the language) the chooser's items were built for: they are rebuilt only when that changes.</summary>
    private string? _choiceShown;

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
            _current = null;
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
            _panes = RecallPanes();
            // The sheet that was shown. An empty value is the choice of none, the whole
            // model; nothing kept at all (a first start, or 1.0.38's settings) is the last sheet.
            _current = RecallText(CurrentKey) switch
            {
                null => _pdfs.Count > 0 ? _pdfs[^1] : null,
                "" => null,
                var path => path,
            };
        }
        _pdfs.RemoveAll(path => !File.Exists(path));
        _ifcs.RemoveAll(path => !File.Exists(path));
        if (_current is not null && !IsOpen(_pdfs, _current))
        {
            _current = _pdfs.Count > 0 ? _pdfs[^1] : null;
        }

        // The switches and the chooser are listened to from here on, not from the XAML:
        // an event hooked there fires while the page is still being built.
        foreach (var toggle in new[] { SheetPaneToggle, ModelPaneToggle, TablePaneToggle })
        {
            toggle.Checked += OnPaneToggled;
            toggle.Unchecked += OnPaneToggled;
        }
        SheetChoice.SelectionChanged += OnSheetChosen;

        if (_pdfs.Count > 0)
        {
            Viewer.SetSheets(_pdfs, _current);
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
        // The sheet just opened is the one shown, and its view is opened for it.
        _current = last;
        _panes.Sheet = true;
        _status = null;
        Remember();
        Viewer.SetSheets(_pdfs, _current);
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

    /// <summary>The bar: what is open and chosen, or what went wrong last.</summary>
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
        ShowChoice();
        ApplyPanes();
        // The sheets are in the chooser; the line names the models.
        FileText.Text = _status ?? string.Join(" · ", _ifcs.Select(Path.GetFileName));
        ToolTipService.SetToolTip(FileText, any ? string.Join("\n", _ifcs.Concat(_pdfs)) : null);
    }

    // ---------------------------------------------------------- what is shown

    /// <summary>
    /// The chooser: "3D-modell" (no sheet, the whole model) and every open
    /// sheet, with the one shown selected. There only when a sheet is open:
    /// without one there is nothing to choose between.
    /// </summary>
    private void ShowChoice()
    {
        _setting = true;
        try
        {
            // THE ITEMS ARE REBUILT ONLY WHEN THE SHEETS CHANGE, never because another one was
            // chosen. This runs from the chooser's own SelectionChanged too (OnSheetChosen), and
            // clearing a ComboBox's items while it is handling a selection took the app down a few
            // seconds later: COMException 0x8000FFFF "Catastrophic failure" in Microsoft.UI.Xaml,
            // no stack (seen in the dev copy, 2026-11-10, the first time an item was chosen).
            var listed = string.Join("|", _pdfs) + ">" + Lang.Code;
            if (listed != _choiceShown)
            {
                _choiceShown = listed;
                SheetChoice.Items.Clear();
                var whole = new ComboBoxItem { Content = Lang.T("3D-modell (hela modellen)", "3D model (the whole model)") };
                AutomationProperties.SetAutomationId(whole, "SheetChoiceModel");
                ToolTipService.SetToolTip(whole, Lang.T(
                    "Ingen ritning: tabellen och modellen visar klassens alla element, i hela modellen.",
                    "No sheet: the table and the model show every element of the class, in the whole model."));
                SheetChoice.Items.Add(whole);
                for (var i = 0; i < _pdfs.Count; i++)
                {
                    var item = new ComboBoxItem { Content = Path.GetFileName(_pdfs[i]), Tag = _pdfs[i] };
                    AutomationProperties.SetAutomationId(item, $"SheetChoice{i + 1}");
                    ToolTipService.SetToolTip(item, _pdfs[i]);
                    SheetChoice.Items.Add(item);
                }
            }
            // The item for what is shown: the sheet's, or the first (the whole model) for none.
            var wanted = SheetChoice.Items.OfType<ComboBoxItem>().FirstOrDefault(item =>
                item.Tag is string path ? _current is not null && Same(path, _current) : _current is null);
            if (wanted is not null && !ReferenceEquals(SheetChoice.SelectedItem, wanted))
            {
                SheetChoice.SelectedItem = wanted;
            }
            SheetChoice.Visibility = _pdfs.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        finally
        {
            _setting = false;
        }
    }

    private void OnSheetChosen(object sender, SelectionChangedEventArgs args)
    {
        if (_setting || SheetChoice.SelectedItem is not ComboBoxItem chosen)
        {
            return;
        }
        _current = chosen.Tag as string;
        if (_current is not null)
        {
            // Choosing a sheet is asking to see it.
            _panes.Sheet = true;
        }
        _status = null;
        Remember();
        Viewer.SetSheets(_pdfs, _current);
        ShowOpen();
    }

    private void OnPaneToggled(object sender, RoutedEventArgs args)
    {
        if (_setting)
        {
            return;
        }
        // Only the switch that was touched: the sheet's shows off while there is no sheet,
        // which is not the person's choice.
        if (ReferenceEquals(sender, SheetPaneToggle))
        {
            _panes.Sheet = SheetPaneToggle.IsChecked == true;
        }
        else if (ReferenceEquals(sender, ModelPaneToggle))
        {
            _panes.Model = ModelPaneToggle.IsChecked == true;
        }
        else if (ReferenceEquals(sender, TablePaneToggle))
        {
            _panes.Table = TablePaneToggle.IsChecked == true;
        }
        ApplyPanes(sender as ToggleButton);
        Remember();
    }

    /// <summary>
    /// Tells the page which views are open, and shows it on the switches. The
    /// sheet's view needs a sheet to show. One view always stays: the switch
    /// just turned off comes back on when it was the last, and when the sheet
    /// goes while it was the only view, the model and the table come.
    /// </summary>
    private void ApplyPanes(ToggleButton? touched = null)
    {
        var hasSheet = _current is not null;
        if (!(hasSheet && _panes.Sheet) && !_panes.Model && !_panes.Table)
        {
            if (ReferenceEquals(touched, SheetPaneToggle) && hasSheet)
            {
                _panes.Sheet = true;
            }
            else if (ReferenceEquals(touched, ModelPaneToggle))
            {
                _panes.Model = true;
            }
            else if (ReferenceEquals(touched, TablePaneToggle))
            {
                _panes.Table = true;
            }
            else
            {
                _panes.Model = true;
                _panes.Table = true;
            }
        }
        _setting = true;
        try
        {
            SheetPaneToggle.IsEnabled = hasSheet;
            SheetPaneToggle.IsChecked = hasSheet && _panes.Sheet;
            ModelPaneToggle.IsChecked = _panes.Model;
            TablePaneToggle.IsChecked = _panes.Table;
        }
        finally
        {
            _setting = false;
        }
        Viewer.SetPanes(hasSheet && _panes.Sheet, _panes.Model, _panes.Table);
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
        _current = null;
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
            // Empty for "3D-modell": a choice too, and not the same as nothing kept.
            values[CurrentKey] = _current ?? string.Empty;
            values[PanesKey] = string.Concat(new[] { _panes.Sheet, _panes.Model, _panes.Table }.Select(on => on ? '1' : '0'));
        }
        catch (Exception)
        {
            // Too long for a setting, or no package identity: the tab simply does not come back as it was.
        }
    }

    private static string? RecallText(string key)
    {
        try
        {
            return ApplicationData.Current.LocalSettings.Values[key] as string;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static IEnumerable<string> Recall(string key) =>
        RecallText(key)?.Split('|', StringSplitOptions.RemoveEmptyEntries) ?? Array.Empty<string>();

    /// <summary>The three switches as kept ("101"); all on when nothing readable is kept, or nothing would be open.</summary>
    private static (bool Sheet, bool Model, bool Table) RecallPanes()
    {
        var kept = RecallText(PanesKey);
        if (kept is not { Length: 3 } || kept.Any(c => c != '0' && c != '1') || kept == "000")
        {
            return (true, true, true);
        }
        return (kept[0] == '1', kept[1] == '1', kept[2] == '1');
    }
}
