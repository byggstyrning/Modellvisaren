using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32.SafeHandles;
using Modellvisaren.Services.Drawings;
using Modellvisaren.Services;
using Modellvisaren.Services.PointClouds;

namespace Modellvisaren.Views;

/// <summary>
/// The model view: the JavaScript viewer (viewer/, built into
/// <c>Assets\viewer\</c>) in a WebView2, on the origin
/// <c>https://viewer.modellvisaren/</c>.
///
/// Copied from Taggverktyget's SheetViewer, itself Koordinatverktyget's
/// RotationViewer: EVERYTHING the page loads — the bundle and the models —
/// is served through <c>WebResourceRequested</c> on that one origin, and every
/// other path is a 404. A folder mapping for the model would be a second origin
/// the page cannot fetch from.
///
/// The control decides nothing. host → page <c>open</c>, <c>close</c>, <c>clear</c>, <c>fit</c>;
/// page → host <c>ready</c>, <c>progress</c>, <c>opened</c>, <c>failed</c>, <c>select</c>,
/// raised here as events for the page that holds it.
///
/// The page holds SEVERAL models: every open adds one, <c>close</c> empties it.
/// Each open carries an <c>id</c>, and the page's progress, opened and failed
/// for it carry the same id back, so each says which file it is about.
///
/// The control hosts either of the bundle's two pages (<see cref="PageFile"/>):
/// <c>index.html</c>, the model alone, or <c>sheet.html</c>, the Ritning page,
/// which also takes sheet PDFs (<see cref="SetSheets"/>, served whole on
/// <c>/sheet/</c>), is told which of its three views are open
/// (<see cref="SetPanes"/>) and asks to have its state kept (<see cref="StateName"/>).
/// A page can also hand over a file it has made for the person to keep (the
/// Ritning page's table as Excel or CSV, and its mall, a workbook): it POSTs the file to
/// <c>/export/</c> and the app asks where to save it (<see cref="SaveExport"/>).
/// </summary>
public sealed partial class ModelViewer : UserControl
{
    private const string ViewerHost = "viewer.modellvisaren";

    private const string ModelPath = "/model/";

    private const string SheetPath = "/sheet/";

    private const string ExportPath = "/export/";

    /// <summary>
    /// The kinds of file a page may hand over to be saved, and what the save
    /// dialog calls each. Nothing else is taken: a table as a workbook or as
    /// CSV, and its mall, which is a workbook too.
    /// </summary>
    private static readonly Dictionary<string, (string Sv, string En)> Exportable = new(StringComparer.OrdinalIgnoreCase)
    {
        [".xlsx"] = ("Excel-arbetsbok", "Excel workbook"),
        [".csv"] = ("CSV-fil", "CSV file"),
    };

    /// <summary>The file a page last handed over and the person saved: what its <c>reveal</c> shows.</summary>
    private string? _lastExport;

    /// <summary>The page of the bundle this control shows: <c>index.html</c> or <c>sheet.html</c>. Set in XAML, before the control loads.</summary>
    public string PageFile { get; set; } = "index.html";

    /// <summary>
    /// Where the page's own state is kept (<c>LocalState\state\{name}.json</c>),
    /// for a page that asks for it; null keeps none. A file of the app's, not
    /// the browser's storage: an update closes the app hard, and the browser
    /// holds its writes back (Rumsdata, README).
    /// </summary>
    public string? StateName { get; set; }

    /// <summary>
    /// The largest piece of a model one request may carry. The model is NEVER
    /// served whole: a 1.3 GB IFC served as one response took the whole app
    /// down - the WebView2 code inside this process aborted on out-of-memory
    /// (0xe0000008, Chromium's OOM code) eight seconds after the open
    /// (2026-10-01, Operan A1-400). The page asks for slices by
    /// <c>?offset=&amp;length=</c> and feeds them to web-ifc as it reads.
    /// </summary>
    public const int SliceBytes = 32 * 1024 * 1024;

    private static readonly Dictionary<string, string> ContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".js"] = "text/javascript; charset=utf-8",
        // The fragments worker is a module: served as anything but JavaScript it
        // is refused and the model never appears.
        [".mjs"] = "text/javascript; charset=utf-8",
        [".wasm"] = "application/wasm",
        [".json"] = "application/json; charset=utf-8",
        [".txt"] = "text/plain; charset=utf-8",
        [".ifc"] = "application/octet-stream",
        [".pdf"] = "application/pdf",
    };

    /// <summary>
    /// One model the page holds or is opening: its file and the URL it is
    /// served on, its cache key and the cached .frag served for it.
    /// </summary>
    private sealed class Entry
    {
        public required int Id { get; init; }
        public required string Path { get; init; }
        public required string Url { get; init; }
        public string? CacheKey { get; set; }
        public (string Path, string Url)? Frag { get; set; }
        /// <summary>Handed to the page (not just waiting for it to be ready).</summary>
        public bool Sent { get; set; }
        public bool Opened { get; set; }
        /// <summary>
        /// For an E57: the octree file served for it now (the preview while the
        /// cloud is built, then the cloud), and whether the page has been told.
        /// </summary>
        public bool IsCloud { get; init; }
        public string? Cloud { get; set; }
        public string? CloudSent { get; set; }
        public SafeFileHandle? CloudHandle { get; set; }
        /// <summary>For a DWG or DXF: the JSON the reader made of it (Services/Drawings), served at Url once read.</summary>
        public bool IsDrawing { get; init; }
        public byte[]? Drawing { get; set; }
    }

    /// <summary>A point cloud's indexing, while it runs: its file, the stage ("reading", "building") and the share done.</summary>
    public event EventHandler<(string Path, string Stage, double Share)>? Indexing;

    /// <summary>The models the handler may serve, in the order they were opened.</summary>
    private readonly List<Entry> _models = new();

    /// <summary>
    /// The cache keys handed out this session: the only keys the page may write.
    /// Kept across a close, so a conversion being stored as the view is emptied
    /// still reaches the cache.
    /// </summary>
    private readonly HashSet<string> _writableKeys = new(StringComparer.Ordinal);

    /// <summary>The sheet PDFs the Ritning page may fetch, and the one it shows.</summary>
    private readonly List<(string Id, string Path, string Url)> _sheets = new();
    private string? _currentSheet;

    private int _count;
    private string? _bundle;
    private bool _starting;
    private bool _started;
    private bool _ready;
    private bool _closed;

    /// <summary>The fragments format the page reads, from its `ready` (part of the cache key).</summary>
    private string? _format;


    public ModelViewer()
    {
        InitializeComponent();
        // A language change REPLACES the frame (MainWindow.OnLanguageChanged):
        // this control is thrown away, and its browser process must go with it.
        Lang.Changed += OnLanguageChanged;
        Loaded += (_, _) => _ = StartAsync();
    }

    /// <summary>How far the open of a file has come, 0..1.</summary>
    public event EventHandler<(string Path, double Share)>? Progress;

    /// <summary>A file is on screen; From is where it came from: "cache" or "ifc".</summary>
    public event EventHandler<(string Path, string From)>? Opened;

    /// <summary>
    /// Something went wrong. With a Path, the open of that file failed and the
    /// other models stay; without one, the page reported an error of its own.
    /// </summary>
    public event EventHandler<(string? Path, string Reason)>? Failed;

    /// <summary>The viewer holds no models any more (its process died, or it never started), and why.</summary>
    public event EventHandler<string>? Lost;

    /// <summary>The picked element as the page describes it (viewer/src/props.js); null when nothing is.</summary>
    public event EventHandler<JsonElement?>? Selected;

    /// <summary>The page closed one file of its own accord (the DWG page's ✕); its path. It is no longer served.</summary>
    public event EventHandler<string>? Closed;

    /// <summary>A sheet is on screen: its file, the ElementIds it draws something under, and those it marks at all.</summary>
    public event EventHandler<(string Path, int Elements, int Marked)>? SheetOpened;

    /// <summary>A sheet could not be shown, and why.</summary>
    public event EventHandler<(string Path, string Reason)>? SheetFailed;

    /// <summary>
    /// The sheet PDFs of the Ritning page, replacing the ones before, and the
    /// one to show; null shows none: the whole model, without the sheet's view.
    /// Kept while the page is not ready yet. A sheet that was among them
    /// before keeps its id and its URL, so the page knows the one it shows is
    /// the same and does not read it again.
    /// </summary>
    public void SetSheets(IReadOnlyList<string> paths, string? current)
    {
        var next = new List<(string Id, string Path, string Url)>();
        foreach (var path in paths)
        {
            var known = _sheets.FindIndex(sheet => string.Equals(sheet.Path, path, StringComparison.OrdinalIgnoreCase));
            if (known >= 0)
            {
                next.Add(_sheets[known]);
                continue;
            }
            _count++;
            next.Add((_count.ToString(System.Globalization.CultureInfo.InvariantCulture), path,
                $"https://{ViewerHost}{SheetPath}{_count}/{Uri.EscapeDataString(Path.GetFileName(path))}"));
        }
        _sheets.Clear();
        _sheets.AddRange(next);
        _currentSheet = current;
        if (!_started)
        {
            _ = StartAsync();
            return;
        }
        PostSheets();
    }

    private void PostSheets()
    {
        var list = new JsonArray();
        string? shown = null;
        foreach (var sheet in _sheets)
        {
            list.Add(new JsonObject { ["id"] = sheet.Id, ["name"] = Path.GetFileName(sheet.Path), ["url"] = sheet.Url });
            if (string.Equals(sheet.Path, _currentSheet, StringComparison.OrdinalIgnoreCase))
            {
                shown = sheet.Id;
            }
        }
        Post(new JsonObject { ["type"] = "sheets", ["sheets"] = list, ["current"] = shown }.ToJsonString());
    }

    /// <summary>
    /// Which of the Ritning page's three views are open: the sheet's, the
    /// model's, the table's. Kept while the page is not ready yet, and told
    /// again to a page that reloads.
    /// </summary>
    public void SetPanes(bool sheet, bool model, bool table)
    {
        if (_panes == (sheet, model, table))
        {
            return;
        }
        _panes = (sheet, model, table);
        PostPanes();
    }

    private (bool Sheet, bool Model, bool Table) _panes = (true, true, true);

    private void PostPanes() => Post(new JsonObject
    {
        ["type"] = "panes",
        ["sheet"] = _panes.Sheet,
        ["model"] = _panes.Model,
        ["table"] = _panes.Table,
    }.ToJsonString());

    private string? StateFile => StateName is { } name ? Path.Combine(AppPaths.UserData, "state", name + ".json") : null;

    /// <summary>What the page last asked to have kept, handed back to it when it is ready.</summary>
    private void PostState()
    {
        try
        {
            if (StateFile is { } file && File.Exists(file) && JsonNode.Parse(File.ReadAllText(file)) is { } value)
            {
                Post(new JsonObject { ["type"] = "state", ["value"] = value }.ToJsonString());
            }
        }
        catch (Exception exception)
        {
            // An unreadable state is no state: the page starts plain.
            DiagnosticLog.Write("sidans tillstånd: kunde inte läsas", exception);
        }
    }

    /// <summary>Written beside itself and moved over: a hard close mid-write leaves the old file whole.</summary>
    private void KeepState(JsonElement value)
    {
        if (StateFile is not { } file)
        {
            return;
        }
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            var beside = file + ".tmp";
            File.WriteAllText(beside, value.GetRawText());
            File.Move(beside, file, overwrite: true);
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("sidans tillstånd: kunde inte sparas", exception);
        }
    }

    /// <summary>
    /// Opens a model BESIDE the ones already open. Kept while the page is not
    /// ready yet, so the handshake delivers it.
    /// </summary>
    public void Open(string path)
    {
        _count++;
        if (!File.Exists(path))
        {
            Failed?.Invoke(this, (path, Lang.T($"filen finns inte: {path}", $"the file does not exist: {path}")));
            return;
        }
        if (IsPointCloud(path))
        {
            OpenCloud(path);
            return;
        }
        if (DrawingReader.Handles(path))
        {
            OpenDrawing(path);
            return;
        }
        var entry = new Entry
        {
            Id = _count,
            Path = path,
            Url = $"https://{ViewerHost}{ModelPath}{_count}/{Uri.EscapeDataString(Path.GetFileName(path))}",
        };
        _models.Add(entry);
        if (!_started)
        {
            _ = StartAsync();
            return;
        }
        if (_ready)
        {
            Send(entry);
        }
    }

    /// <summary>
    /// Opens a DWG or DXF beside what is open: read here, off the UI thread
    /// (Services/Drawings/DrawingReader), and handed to the page as JSON.
    /// </summary>
    private void OpenDrawing(string path)
    {
        var entry = new Entry
        {
            Id = _count,
            Path = path,
            IsDrawing = true,
            Url = $"https://{ViewerHost}/drawing/{_count}/{Uri.EscapeDataString(Path.GetFileNameWithoutExtension(path))}.json",
        };
        _models.Add(entry);
        Progress?.Invoke(this, (path, 0));
        _ = Task.Run(() => DrawingReader.Read(path)).ContinueWith(task => DispatcherQueue.TryEnqueue(() =>
        {
            if (_closed || !_models.Contains(entry))
            {
                return;
            }
            if (task.Exception is { } exception)
            {
                _models.Remove(entry);
                var inner = exception.GetBaseException();
                DiagnosticLog.Write("ritning: kunde inte läsas", inner, new[] { path });
                Failed?.Invoke(this, (path, Lang.T($"ritningen kunde inte läsas: {inner.Message}", $"the drawing could not be read: {inner.Message}")));
                return;
            }
            var (json, summary) = task.Result;
            if (summary.Errors.Count > 0 || summary.Skipped.Count > 0)
            {
                DiagnosticLog.Write("ritning: läst", null, summary.Errors
                    .Concat(summary.Skipped.Select(p => $"utelämnat: {p.Key} {p.Value}"))
                    .Prepend($"fil    : {path}"));
            }
            entry.Drawing = json;
            if (!_started)
            {
                _ = StartAsync();
                return;
            }
            if (_ready)
            {
                Send(entry);
            }
        }), TaskScheduler.Default);
        if (!_started)
        {
            _ = StartAsync();
        }
    }

    public static bool IsPointCloud(string path) => path.EndsWith(".e57", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Opens an E57 beside what is open. Its octree comes from the cache when the
    /// scan has been indexed before; otherwise the indexer builds it (the app's,
    /// so a language change does not start it over), and the page is shown its
    /// preview as soon as there is one, then the whole cloud in its place.
    /// </summary>
    private void OpenCloud(string path)
    {
        var entry = new Entry
        {
            Id = _count,
            Path = path,
            IsCloud = true,
            // Everything under it is this cloud's file, whichever it is now (ServeCloudRange).
            Url = $"https://{ViewerHost}/cloud/{_count}/",
        };
        _models.Add(entry);
        if (!_watchingIndexer)
        {
            _watchingIndexer = true;
            PointCloudIndexer.Changed += OnIndexerChanged;
        }
        var key = PointCloudCache.KeyFor(path);
        if (key is not null && PointCloudCache.Find(key) is { } cached)
        {
            PointCloudCache.Hold(key);
            ServeCloud(entry, cached);
            return;
        }
        var job = PointCloudIndexer.Request(path);
        if (job is null)
        {
            _models.Remove(entry);
            Failed?.Invoke(this, (path, Lang.T("filen kunde inte läsas", "the file could not be read")));
            return;
        }
        PointCloudCache.Hold(job.Key);
        Indexing?.Invoke(this, (path, "reading", job.Share));
        if (job.Preview is { } preview && File.Exists(preview))
        {
            ServeCloud(entry, preview);
        }
        if (!_started)
        {
            _ = StartAsync();
        }
    }

    private bool _watchingIndexer;

    /// <summary>An indexing job moved on (on the indexer's thread): on to the UI thread.</summary>
    private void OnIndexerChanged(PointCloudIndexer.Job job)
    {
        DispatcherQueue.TryEnqueue(() =>
        {
            if (_closed)
            {
                return;
            }
            foreach (var entry in _models.FindAll(e => e.IsCloud && string.Equals(e.Path, job.Path, StringComparison.OrdinalIgnoreCase)))
            {
                switch (job.State)
                {
                    case PointCloudIndexer.State.Reading:
                    case PointCloudIndexer.State.Building:
                        Indexing?.Invoke(this, (entry.Path, job.State == PointCloudIndexer.State.Reading ? "reading" : "building", job.Share));
                        if (entry.Cloud is null && job.Preview is { } preview && File.Exists(preview))
                        {
                            ServeCloud(entry, preview);
                        }
                        break;
                    case PointCloudIndexer.State.Done when job.Result is { } result:
                        Indexing?.Invoke(this, (entry.Path, "done", 1));
                        ServeCloud(entry, result);
                        break;
                    case PointCloudIndexer.State.Failed:
                        _models.Remove(entry);
                        entry.CloudHandle?.Dispose();
                        Failed?.Invoke(this, (entry.Path, job.Error ?? Lang.T("punktmolnet kunde inte byggas", "the point cloud could not be built")));
                        break;
                    case PointCloudIndexer.State.Cancelled:
                        break;
                }
            }
        });
    }

    /// <summary>Serves `file` (an MVPC) for the cloud `entry` from now on, and tells the page when it is ready.</summary>
    private void ServeCloud(Entry entry, string file)
    {
        if (entry.Cloud == file)
        {
            return;
        }
        try
        {
            var handle = File.OpenHandle(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var old = entry.CloudHandle;
            entry.CloudHandle = handle;
            entry.Cloud = file;
            // The old one may still be read by a request on its way: let it go a little later.
            if (old is not null)
            {
                _ = Task.Delay(TimeSpan.FromSeconds(10)).ContinueWith(_ => old.Dispose(), TaskScheduler.Default);
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("punktmoln: kunde inte öppnas", exception, new[] { file });
            Failed?.Invoke(this, (entry.Path, exception.Message));
            return;
        }
        if (!_started)
        {
            _ = StartAsync();
            return;
        }
        if (_ready)
        {
            Send(entry);
        }
    }

    private void Send(Entry entry)
    {
        if (entry.IsDrawing)
        {
            if (entry.Drawing is null)
            {
                return;
            }
            entry.Sent = true;
            Post(new JsonObject
            {
                ["type"] = "open",
                ["kind"] = "drawing",
                ["id"] = entry.Id,
                ["url"] = entry.Url,
                ["name"] = Path.GetFileName(entry.Path),
            }.ToJsonString());
            return;
        }
        if (entry.IsCloud)
        {
            if (entry.Cloud is null || entry.CloudHandle is null)
            {
                return;
            }
            entry.Sent = true;
            var replacing = entry.CloudSent is not null;
            entry.CloudSent = entry.Cloud;
            Post(new JsonObject
            {
                ["type"] = "open",
                ["kind"] = "pointcloud",
                ["id"] = entry.Id,
                // A new address for the finished cloud, so nothing of the preview is taken for it.
                ["url"] = $"{entry.Url}{(entry.Cloud.EndsWith(".preview.mvpc", StringComparison.OrdinalIgnoreCase) ? "preview" : "cloud")}/"
                    + $"{Uri.EscapeDataString(Path.GetFileNameWithoutExtension(entry.Path))}.mvpc",
                ["name"] = Path.GetFileName(entry.Path),
                ["size"] = RandomAccess.GetLength(entry.CloudHandle),
                ["keepView"] = replacing,
            }.ToJsonString());
            return;
        }
        try
        {
            entry.Sent = true;
            Post(OpenMessage(entry));
        }
        catch (Exception exception)
        {
            _models.Remove(entry);
            Failed?.Invoke(this, (entry.Path, exception.Message));
        }
    }

    /// <summary>
    /// The `open` message for a model: its slices, and - when the cache holds a
    /// conversion of this very file in the page's fragments format - the .frag
    /// to load instead (FragCache). Built when the page is ready, because the
    /// format is the page's to say.
    /// </summary>
    private string OpenMessage(Entry entry)
    {
        var size = new FileInfo(entry.Path).Length;
        entry.CacheKey = _format is { } format ? FragCache.KeyFor(entry.Path, format) : null;
        entry.Frag = null;
        if (entry.CacheKey is { } writable)
        {
            _writableKeys.Add(writable);
        }
        var message = new JsonObject
        {
            ["type"] = "open",
            ["id"] = entry.Id,
            ["url"] = entry.Url,
            ["name"] = Path.GetFileName(entry.Path),
            ["size"] = size,
            ["slice"] = SliceBytes,
            ["cacheKey"] = entry.CacheKey,
        };
        if (entry.CacheKey is { } key && FragCache.Find(key) is { } cached)
        {
            var url = $"https://{ViewerHost}/cache/{entry.Id}/{key}.frag";
            entry.Frag = (cached, url);
            message["frag"] = new JsonObject { ["url"] = url, ["size"] = new FileInfo(cached).Length };
        }
        return message.ToJsonString();
    }

    /// <summary>The entry a page message is about, by its id.</summary>
    private Entry? EntryOf(JsonElement message) =>
        message.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.Number
            ? _models.Find(entry => entry.Id == id.GetInt32())
            : null;

    /// <summary>
    /// Takes every model off the screen and out of the page's memory, and
    /// stops the opens still on their way. Their files are served no longer.
    /// </summary>
    public void CloseModel()
    {
        // A point cloud being indexed is not wanted any more either; what is built stays in the cache.
        if (_models.Exists(entry => entry.IsCloud))
        {
            PointCloudIndexer.CancelAll();
        }
        ReleaseClouds();
        _models.Clear();
        Post("{\"type\":\"close\"}");
    }

    private void ReleaseClouds()
    {
        foreach (var entry in _models.FindAll(e => e.IsCloud))
        {
            var handle = entry.CloudHandle;
            entry.CloudHandle = null;
            // A request on its way may still read it.
            if (handle is not null)
            {
                _ = Task.Delay(TimeSpan.FromSeconds(10)).ContinueWith(_ => handle.Dispose(), TaskScheduler.Default);
            }
        }
        PointCloudCache.ReleaseAll();
    }

    public void ClearSelection() => Post("{\"type\":\"clear\"}");

    public void Fit() => Post("{\"type\":\"fit\"}");

    /// <summary>
    /// Tells a running page the choices that can change while it runs: the
    /// theme and whether IfcSpace and IfcSpatialZone are drawn. A page that is not ready yet gets
    /// them in its URL instead.
    /// </summary>
    public void ApplySettings() => Post(new JsonObject
    {
        ["type"] = "settings",
        ["spaces"] = ViewerSettings.ShowSpaces,
        ["zones"] = ViewerSettings.ShowZones,
        ["theme"] = ThemeCode(),
    }.ToJsonString());

    private async Task StartAsync()
    {
        if (_started || _starting || _closed)
        {
            return;
        }
        _starting = true;
        try
        {
            var bundle = Path.Combine(AppContext.BaseDirectory, "Assets", "viewer");
            if (!File.Exists(Path.Combine(bundle, "index.html")))
            {
                ShowFallback(Lang.T(
                    "Modellvisaren saknas i bygget. Kör npm run build i viewer\\.",
                    "The model viewer is missing from the build. Run npm run build in viewer\\."));
                return;
            }
            _bundle = bundle;

            // 2D canvases on the CPU: on the GPU, pdf.js's render of a sheet reached
            // the GPU process in batches that froze the whole page for 100-600 ms
            // (claude-kit patterns/webview2-canvas-gpu-stalls.md). The model is
            // WebGL and is not touched by it. The same options for both pages:
            // they share one user data folder, and so one browser process.
            var arguments = "--disable-accelerated-2d-canvas";
#if DEBUG
            arguments += PagePortArgument();
#endif
            var environment = await CoreWebView2Environment.CreateWithOptionsAsync(
                browserExecutableFolder: null,
                userDataFolder: Path.Combine(AppPaths.UserData, "EBWebView"),
                options: new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = arguments });
            View.DefaultBackgroundColor = Colors.Transparent;
            await View.EnsureCoreWebView2Async(environment);
            var core = View.CoreWebView2;

            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
#if !DEBUG
            core.Settings.AreDevToolsEnabled = false;
#endif

            core.NavigationStarting += (_, args) =>
            {
                if (!args.Uri.StartsWith($"https://{ViewerHost}/", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                    return;
                }
                // A (re)loading page holds nothing: wait for its ready.
                _ready = false;
            };
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.NavigationCompleted += (_, args) =>
            {
                if (!args.IsSuccess)
                {
                    DiagnosticLog.Write("modellvisare", null, new[] { $"navigation failed: {args.WebErrorStatus}" });
                }
            };
            core.WebMessageReceived += OnWebMessage;
            core.ProcessFailed += OnProcessFailed;
            core.AddWebResourceRequestedFilter($"https://{ViewerHost}/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnResourceRequested;
            await WatchPageErrorsAsync(core);

            // The version: the Ritning page writes it into the files it makes ("made with").
            core.Navigate($"https://{ViewerHost}/{PageFile}?lang={Lang.Code}&theme={ThemeCode()}&spaces={(ViewerSettings.ShowSpaces ? 1 : 0)}&zones={(ViewerSettings.ShowZones ? 1 : 0)}"
                + $"&version={Uri.EscapeDataString(MainWindow.AppVersion)}");
            View.Visibility = Visibility.Visible;
            Fallback.Visibility = Visibility.Collapsed;
            _started = true;
        }
        catch (Exception exception)
        {
            // No WebView2 runtime (possible on Windows 10) or a start failure.
            DiagnosticLog.Write("modellvisare", exception);
            ShowFallback(Lang.T(
                $"Modellvisaren kunde inte startas: {exception.Message}",
                $"The model viewer could not be started: {exception.Message}"));
        }
        finally
        {
            _starting = false;
        }
    }

#if DEBUG
    /// <summary>
    /// A Debug build's pages can be driven from outside: with a port written in
    /// <c>LocalState\devtools-port.txt</c> the browser listens on it, on this
    /// machine only, for the DevTools protocol. That is how a change in a page
    /// is tried in the real app without the mouse (tools\dev_drive.ps1
    /// Set-MvPagePort, viewer\tools\dev-page.mjs): the Windows automation sees
    /// the WebView2 as one element and nothing inside it. Not compiled into a
    /// release, like the DevTools themselves. The same answer for both pages:
    /// they share one browser, which takes one set of arguments.
    /// </summary>
    private static string PagePortArgument()
    {
        try
        {
            var file = Path.Combine(AppPaths.UserData, "devtools-port.txt");
            return File.Exists(file) && int.TryParse(File.ReadAllText(file).Trim(), out var port) && port is > 1023 and < 65536
                ? $" --remote-debugging-port={port}"
                : string.Empty;
        }
        catch (Exception)
        {
            return string.Empty;
        }
    }
#endif

    /// <summary>
    /// The theme the page draws its section tool in: the app's choice, or
    /// Windows' when the app follows the system. A theme change in Settings
    /// navigates away from this page, so the next one starts with the new value.
    /// </summary>
    private string ThemeCode()
    {
        var theme = ActualTheme;
        if (theme == ElementTheme.Default)
        {
            theme = Application.Current.RequestedTheme == ApplicationTheme.Light ? ElementTheme.Light : ElementTheme.Dark;
        }
        return theme == ElementTheme.Light ? "light" : "dark";
    }

    private void ShowFallback(string text)
    {
        View.Visibility = Visibility.Collapsed;
        Fallback.Visibility = Visibility.Visible;
        Fallback.Text = text;
        _models.Clear();
        _sheets.Clear();
        Lost?.Invoke(this, text);
    }

    /// <summary>
    /// An installed build has no DevTools; a script error in the page would
    /// leave only an empty view. The DevTools protocol still reports it, so it
    /// goes to diagnostik.log (claude-kit patterns/winui-webview2-shell.md).
    /// </summary>
    private static async Task WatchPageErrorsAsync(CoreWebView2 core)
    {
        try
        {
            core.GetDevToolsProtocolEventReceiver("Runtime.exceptionThrown").DevToolsProtocolEventReceived +=
                (_, args) => DiagnosticLog.Write("modellvisare: sidfel", null, new[] { args.ParameterObjectAsJson });
            await core.CallDevToolsProtocolMethodAsync("Runtime.enable", "{}");
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("modellvisare: kunde inte bevaka sidfel", exception);
        }
    }

    private void OnWebMessage(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        string text;
        try
        {
            text = args.TryGetWebMessageAsString();
        }
        catch (ArgumentException)
        {
            text = args.WebMessageAsJson;
        }

        JsonElement message;
        try
        {
            using var document = JsonDocument.Parse(text);
            message = document.RootElement.Clone();
        }
        catch (JsonException)
        {
            DiagnosticLog.Write("modellvisare", null, new[] { $"not json: {text}" });
            return;
        }

        var type = message.TryGetProperty("type", out var t) ? t.GetString() : null;
        switch (type)
        {
            case "ready":
                _ready = true;
                _format = message.TryGetProperty("format", out var format) ? format.GetString() : null;
                // The Ritning page: its kept state first, then which views are open, then its sheets.
                PostState();
                if (_panes != (true, true, true))
                {
                    PostPanes();
                }
                if (_sheets.Count > 0)
                {
                    PostSheets();
                }
                // The opens asked for before the page was ready, in their order.
                foreach (var waiting in _models.FindAll(entry => !entry.Sent))
                {
                    Send(waiting);
                }
                break;
            case "progress":
                if (EntryOf(message) is { } progressing)
                {
                    Progress?.Invoke(this, (progressing.Path,
                        message.TryGetProperty("share", out var share) && share.ValueKind == JsonValueKind.Number ? share.GetDouble() : 0));
                }
                break;
            case "opened":
                if (EntryOf(message) is { } opened)
                {
                    opened.Opened = true;
                    Opened?.Invoke(this, (opened.Path, message.TryGetProperty("from", out var from) ? from.GetString() ?? "ifc" : "ifc"));
                }
                break;
            case "failed":
                var reason = message.TryGetProperty("message", out var m) ? m.GetString() ?? string.Empty : string.Empty;
                var failed = EntryOf(message);
                DiagnosticLog.Write("modellvisare", null, new[] { reason, $"model  : {failed?.Path ?? "-"}" });
                if (failed is not null)
                {
                    _models.Remove(failed);
                }
                Failed?.Invoke(this, (failed?.Path, reason));
                break;
            case "closed":
                // One drawing closed from the DWG page's own list; the others stay open.
                if (EntryOf(message) is { } closed)
                {
                    _models.Remove(closed);
                    Closed?.Invoke(this, closed.Path);
                }
                break;
            case "cached":
                DiagnosticLog.Write("frag-cache: sparad", null, new[]
                {
                    $"model  : {KeyHolder(message)?.Path ?? "-"}",
                    $"bytes  : {(message.TryGetProperty("bytes", out var bytes) ? bytes.GetInt64() : 0)}",
                });
                break;
            case "cache-bad":
                // The page could not load the cached .frag; it reads the IFC
                // instead and stores a fresh conversion under the same key.
                var bad = KeyHolder(message);
                DiagnosticLog.Write("frag-cache: kunde inte läsas", null, new[] { $"model  : {bad?.Path ?? "-"}" });
                if (bad is not null)
                {
                    FragCache.Forget(bad.CacheKey);
                    bad.Frag = null;
                }
                break;
            case "select":
                Selected?.Invoke(this, message.TryGetProperty("item", out var item) && item.ValueKind == JsonValueKind.Object
                    ? item
                    : null);
                break;
            case "sheet-opened":
                if (SheetOf(message) is { } shown)
                {
                    SheetOpened?.Invoke(this, (shown,
                        message.TryGetProperty("elements", out var elements) && elements.ValueKind == JsonValueKind.Number ? elements.GetInt32() : 0,
                        message.TryGetProperty("marked", out var marked) && marked.ValueKind == JsonValueKind.Number ? marked.GetInt32() : 0));
                }
                break;
            case "sheet-failed":
                var why = message.TryGetProperty("message", out var w) ? w.GetString() ?? string.Empty : string.Empty;
                DiagnosticLog.Write("ritning", null, new[] { why, $"sheet  : {SheetOf(message) ?? "-"}" });
                if (SheetOf(message) is { } unread)
                {
                    SheetFailed?.Invoke(this, (unread, why));
                }
                break;
            case "state":
                if (message.TryGetProperty("value", out var kept) && kept.ValueKind == JsonValueKind.Object)
                {
                    KeepState(kept);
                }
                break;
            case "reveal":
                // Only the file the person just saved: the page names no path, and is shown none but that one.
                if (_lastExport is { } saved)
                {
                    Pickers.Reveal(saved);
                }
                break;
            default:
                DiagnosticLog.Write("modellvisare", null, new[] { text });
                break;
        }
    }

    /// <summary>
    /// The viewer's browser process died - in practice a model too big for the
    /// WebAssembly IFC reader, which has 4 GB. The app must not go with it: say
    /// what happened, forget the model (so the reload does not open it again)
    /// and give the page a fresh start.
    ///
    /// UNRESPONSIVE IS NOT DEAD. web-ifc parses on the page's main thread, and
    /// a big model keeps it busy for a minute or more; WebView2 reports that as
    /// RenderProcessUnresponsive. Reloading on it killed a 1.3 GB open that
    /// would have finished (2026-10-01, Operan A1-400, 1 368 MB: reported
    /// unresponsive 87 s in). It is logged and waited out.
    /// </summary>
    /// <summary>The sheet a page message is about, by its id: its path.</summary>
    private string? SheetOf(JsonElement message)
    {
        var id = message.TryGetProperty("id", out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        var found = _sheets.FindIndex(sheet => sheet.Id == id);
        return found < 0 ? null : _sheets[found].Path;
    }

    /// <summary>The entry whose cache key a page message names (`key`).</summary>
    private Entry? KeyHolder(JsonElement message) =>
        message.TryGetProperty("key", out var key) && key.ValueKind == JsonValueKind.String
            ? _models.Find(entry => entry.CacheKey == key.GetString())
            : null;

    private void OnProcessFailed(CoreWebView2 sender, CoreWebView2ProcessFailedEventArgs args)
    {
        var busy = args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive;
        DiagnosticLog.Write(busy ? "modellvisare: sidan är upptagen (väntar)" : "modellvisare: processen föll", null, new[]
        {
            $"kind   : {args.ProcessFailedKind}",
            $"reason : {args.Reason}",
            $"exit   : {args.ExitCode}",
            $"models : {(_models.Count == 0 ? "-" : string.Join(" | ", _models.ConvertAll(entry => entry.Path)))}",
        });
        if (busy)
        {
            return;
        }
        var exited = args.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited
            or CoreWebView2ProcessFailedKind.BrowserProcessExited;
        if (!exited)
        {
            // A GPU or utility process: Chromium restarts those by itself.
            return;
        }
        _ready = false;
        // The page that comes back holds nothing: every model is gone, not
        // only the one being opened, and none is opened again by itself.
        var opening = _models.Find(entry => !entry.Opened);
        ReleaseClouds();
        _models.Clear();
        var size = opening is not null && File.Exists(opening.Path) ? new FileInfo(opening.Path).Length : 0;
        Lost?.Invoke(this, args.Reason == CoreWebView2ProcessFailedReason.OutOfMemory || size > 0
            ? Lang.T(
                $"visaren tog slut på minne ({size / 1e9:0.0} GB). Modellen är för stor att läsa här.",
                $"the viewer ran out of memory ({size / 1e9:0.0} GB). The model is too large to read here.")
            : Lang.T("visaren stannade och har startats om.", "the viewer stopped and has been restarted."));
        try
        {
            if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                // The whole browser is gone: a new one on the next Open.
                _started = false;
                View.Close();
            }
            else
            {
                sender.Reload();
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("modellvisare: omstart", exception);
        }
    }

    private void Post(string message)
    {
        if (!_ready || _closed || View.CoreWebView2 is not { } core)
        {
            return;
        }
        core.PostWebMessageAsString(message);
    }

    private void OnResourceRequested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        foreach (var entry in _models)
        {
            if (entry.IsDrawing)
            {
                if (entry.Drawing is { } drawing && string.Equals(args.Request.Uri, entry.Url, StringComparison.Ordinal))
                {
                    args.Response = sender.Environment.CreateWebResourceResponse(
                        new MemoryStream(drawing, writable: false).AsRandomAccessStream(), 200, "OK",
                        "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
                    return;
                }
                continue;
            }
            if (entry.IsCloud)
            {
                if (args.Request.Uri.StartsWith(entry.Url, StringComparison.Ordinal) && args.Request.Uri.Contains('?'))
                {
                    args.Response = ServeCloudRange(sender, entry, args.Request.Uri);
                    return;
                }
                continue;
            }
            if (args.Request.Uri.StartsWith(entry.Url + "?", StringComparison.Ordinal))
            {
                args.Response = ServeSlice(sender, entry.Path, args.Request.Uri);
                return;
            }
            if (entry.Frag is { } frag && args.Request.Uri.StartsWith(frag.Url + "?", StringComparison.Ordinal))
            {
                args.Response = ServeSlice(sender, frag.Path, args.Request.Uri);
                return;
            }
        }
        if (string.Equals(args.Request.Method, "POST", StringComparison.OrdinalIgnoreCase)
            && Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out var posted))
        {
            if (posted.AbsolutePath.StartsWith("/cache/", StringComparison.Ordinal))
            {
                StoreSlice(sender, args, posted);
                return;
            }
            if (posted.AbsolutePath.StartsWith(ExportPath, StringComparison.Ordinal))
            {
                SaveExport(sender, args, posted);
                return;
            }
        }
        var path = Resolve(args.Request.Uri);
        if (path is null)
        {
            args.Response = sender.Environment.CreateWebResourceResponse(null, 404, "Not Found", string.Empty);
            return;
        }
        try
        {
            // Shared read: the model may be open in the authoring tool at this moment.
            var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var type = ContentTypes.TryGetValue(Path.GetExtension(path), out var known) ? known : "application/octet-stream";
            args.Response = sender.Environment.CreateWebResourceResponse(
                stream.AsRandomAccessStream(), 200, "OK", $"Content-Type: {type}\r\nCache-Control: no-store");
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("modellvisare", exception, new[] { path });
            args.Response = sender.Environment.CreateWebResourceResponse(null, 500, "Read failed", string.Empty);
        }
    }

    /// <summary>
    /// One slice of a conversion the page hands back to be cached:
    /// <c>POST /cache/{key}?offset=N&amp;total=T</c>, body = the bytes. Only the
    /// keys handed out in an open are accepted. The body is read off the UI
    /// thread under a deferral (a POST body does arrive in WebResourceRequested:
    /// claude-kit patterns/winui-webview2-shell.md).
    /// </summary>
    private void StoreSlice(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args, Uri posted)
    {
        var key = Uri.UnescapeDataString(posted.AbsolutePath["/cache/".Length..]);
        var query = System.Web.HttpUtility.ParseQueryString(posted.Query);
        if (!_writableKeys.Contains(key) || !long.TryParse(query["offset"], out var offset) || !long.TryParse(query["total"], out var total)
            || args.Request.Content is not { } content)
        {
            args.Response = sender.Environment.CreateWebResourceResponse(null, 400, "Not this key", string.Empty);
            return;
        }
        var deferral = args.GetDeferral();
        var queue = DispatcherQueue;
        _ = Task.Run(() =>
        {
            bool stored;
            try
            {
                using var body = content.AsStreamForRead();
                stored = FragCache.Write(key, offset, total, body);
            }
            catch (Exception exception)
            {
                DiagnosticLog.Write("frag-cache: skriv", exception);
                stored = false;
            }
            queue.TryEnqueue(() =>
            {
                try
                {
                    args.Response = stored
                        ? sender.Environment.CreateWebResourceResponse(null, 200, "OK", string.Empty)
                        : sender.Environment.CreateWebResourceResponse(null, 400, "Not stored", string.Empty);
                }
                finally
                {
                    deferral.Complete();
                }
            });
        });
    }

    /// <summary>
    /// A file the page has made for the person to keep - the Ritning page's
    /// table as Excel or CSV, its mall: <c>POST /export/{file name}</c>, body =
    /// the file. The app asks where to save it and answers
    /// <c>{saved, name, path}</c>, or <c>{saved: false}</c> when the dialog was
    /// closed, with a <c>message</c> when the file could not be written.
    ///
    /// The name is a SUGGESTION and nothing more: where the file goes is the
    /// person's choice in the dialog, the page never names a folder, and only
    /// the kinds in <see cref="Exportable"/> are taken. Not a browser download:
    /// the app has no downloads, and what becomes of one would be the browser's
    /// to decide. The body is read off the UI thread, like a cache slice.
    /// </summary>
    private void SaveExport(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args, Uri posted)
    {
        var name = Path.GetFileName(Uri.UnescapeDataString(posted.AbsolutePath[ExportPath.Length..]));
        foreach (var invalid in Path.GetInvalidFileNameChars())
        {
            name = name.Replace(invalid, '_');
        }
        if (name.Length == 0 || !Exportable.TryGetValue(Path.GetExtension(name), out var kind) || args.Request.Content is not { } content)
        {
            args.Response = sender.Environment.CreateWebResourceResponse(null, 400, "Not this file", string.Empty);
            return;
        }
        var deferral = args.GetDeferral();
        var queue = DispatcherQueue;
        _ = Task.Run(() =>
        {
            byte[]? bytes = null;
            string? problem = null;
            try
            {
                using var body = content.AsStreamForRead();
                using var held = new MemoryStream();
                body.CopyTo(held);
                bytes = held.ToArray();
            }
            catch (Exception exception)
            {
                DiagnosticLog.Write("export: läs", exception, new[] { name });
                problem = exception.Message;
            }
            queue.TryEnqueue(async () =>
            {
                var answer = new JsonObject { ["saved"] = false };
                try
                {
                    if (bytes is not null && await Pickers.SaveFileAsync(name, Lang.T(kind.Sv, kind.En)) is { } path)
                    {
                        await File.WriteAllBytesAsync(path, bytes);
                        _lastExport = path;
                        answer = new JsonObject { ["saved"] = true, ["name"] = Path.GetFileName(path), ["path"] = path };
                    }
                }
                catch (Exception exception)
                {
                    // In practice: the file is open in Excel, or the folder cannot be written to.
                    DiagnosticLog.Write("export: spara", exception, new[] { name });
                    problem = exception.Message;
                }
                if (problem is not null)
                {
                    answer["message"] = Lang.T($"Kunde inte spara {name}: {problem}", $"Could not save {name}: {problem}");
                }
                try
                {
                    var text = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(answer.ToJsonString()));
                    args.Response = sender.Environment.CreateWebResourceResponse(
                        text.AsRandomAccessStream(), 200, "OK", "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
                }
                finally
                {
                    deferral.Complete();
                }
            });
        });
    }

    /// <summary>
    /// One slice of the open model: <c>?offset=N&amp;length=M</c>, at most
    /// <see cref="SliceBytes"/>, read into memory and answered whole. Asked for
    /// beyond the end it answers what there is (possibly nothing).
    /// </summary>
    private static CoreWebView2WebResourceResponse ServeSlice(CoreWebView2 sender, string path, string uri)
    {
        try
        {
            var query = System.Web.HttpUtility.ParseQueryString(new Uri(uri).Query);
            if (!long.TryParse(query["offset"], out var offset) || !int.TryParse(query["length"], out var length)
                || offset < 0 || length <= 0 || length > SliceBytes)
            {
                return sender.Environment.CreateWebResourceResponse(null, 400, "Bad slice", string.Empty);
            }
            using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var available = (int)Math.Max(0, Math.Min(length, file.Length - offset));
            var buffer = new byte[available];
            file.Seek(offset, SeekOrigin.Begin);
            var read = 0;
            while (read < available)
            {
                var got = file.Read(buffer, read, available - read);
                if (got <= 0)
                {
                    break;
                }
                read += got;
            }
            var stream = new MemoryStream(buffer, 0, read, writable: false);
            return sender.Environment.CreateWebResourceResponse(
                stream.AsRandomAccessStream(), 200, "OK",
                "Content-Type: application/octet-stream\r\nCache-Control: no-store");
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("modellvisare", exception, new[] { path, uri });
            return sender.Environment.CreateWebResourceResponse(null, 500, "Read failed", string.Empty);
        }
    }

    /// <summary>
    /// A range of a point cloud's file: <c>?offset=N&amp;length=M</c>. Not read
    /// here: the response is a stream over the open file, read when WebView2 reads
    /// it, so no buffer the size of the range is made for each of the hundreds of
    /// requests a second a moving camera makes.
    /// </summary>
    private static CoreWebView2WebResourceResponse ServeCloudRange(CoreWebView2 sender, Entry entry, string uri)
    {
        try
        {
            var query = System.Web.HttpUtility.ParseQueryString(new Uri(uri).Query);
            if (entry.CloudHandle is not { } handle || !long.TryParse(query["offset"], out var offset) || !int.TryParse(query["length"], out var length)
                || offset < 0 || length <= 0 || length > SliceBytes)
            {
                return sender.Environment.CreateWebResourceResponse(null, 400, "Bad range", string.Empty);
            }
            var size = RandomAccess.GetLength(handle);
            var available = Math.Max(0, Math.Min(length, size - offset));
            var stream = new RangeStream(handle, offset, available);
            return sender.Environment.CreateWebResourceResponse(stream.AsRandomAccessStream(), 200, "OK",
                $"Content-Type: application/octet-stream\r\nContent-Length: {available}\r\nCache-Control: no-store");
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("punktmoln", exception, new[] { entry.Path, uri });
            return sender.Environment.CreateWebResourceResponse(null, 500, "Read failed", string.Empty);
        }
    }

    /// <summary>A read-only, seekable window on a file, read with RandomAccess (thread-safe, no shared position).</summary>
    private sealed class RangeStream : Stream
    {
        private readonly SafeFileHandle _handle;
        private readonly long _start;
        private readonly long _length;
        private long _position;

        public RangeStream(SafeFileHandle handle, long start, long length) => (_handle, _start, _length) = (handle, start, length);

        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => _length;
        public override long Position { get => _position; set => _position = Math.Clamp(value, 0, _length); }

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> buffer)
        {
            var take = (int)Math.Min(buffer.Length, _length - _position);
            if (take <= 0)
            {
                return 0;
            }
            var got = RandomAccess.Read(_handle, buffer[..take], _start + _position);
            _position += got;
            return got;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            Position = origin switch
            {
                SeekOrigin.Begin => offset,
                SeekOrigin.Current => _position + offset,
                _ => _length + offset,
            };
            return _position;
        }

        public override void Flush()
        {
        }

        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    /// <summary>
    /// The file behind a request, or null. The model only by the exact URL
    /// handed out; a bundle file only when its RESOLVED path lies inside the
    /// bundle, so ".." in a request buys nothing.
    /// </summary>
    private string? Resolve(string uri)
    {
        if (_models.Exists(entry => string.Equals(uri, entry.Url, StringComparison.Ordinal)))
        {
            // Never the whole model in one response; see SliceBytes.
            return null;
        }
        // A sheet PDF, whole (tens of MB at most), only by the exact URL handed out.
        var sheet = _sheets.FindIndex(served => string.Equals(uri, served.Url, StringComparison.Ordinal));
        if (sheet >= 0)
        {
            return File.Exists(_sheets[sheet].Path) ? _sheets[sheet].Path : null;
        }
        if (_bundle is null || !Uri.TryCreate(uri, UriKind.Absolute, out var address))
        {
            return null;
        }
        var relative = Uri.UnescapeDataString(address.AbsolutePath).TrimStart('/');
        if (relative.Length == 0)
        {
            relative = "index.html";
        }
        var candidate = Path.GetFullPath(Path.Combine(_bundle, relative));
        var root = _bundle.EndsWith(Path.DirectorySeparatorChar) ? _bundle : _bundle + Path.DirectorySeparatorChar;
        return candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase) && File.Exists(candidate) ? candidate : null;
    }

    private void OnLanguageChanged(object? sender, EventArgs args)
    {
        Lang.Changed -= OnLanguageChanged;
        // The indexing goes on (it is the app's): the new page asks for the same files.
        PointCloudIndexer.Changed -= OnIndexerChanged;
        ReleaseClouds();
        _closed = true;
        _ready = false;
        try
        {
            View.Close();
        }
        catch (Exception)
        {
            // Never started, or already gone.
        }
    }
}
