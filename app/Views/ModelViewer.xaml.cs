using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Web.WebView2.Core;
using Modellvisaren.Services;

namespace Modellvisaren.Views;

/// <summary>
/// The model view: the JavaScript viewer (viewer/, built into
/// <c>Assets\viewer\</c>) in a WebView2, on the origin
/// <c>https://viewer.modellvisaren/</c>.
///
/// Copied from Taggverktyget's SheetViewer, itself Koordinatverktyget's
/// RotationViewer: EVERYTHING the page loads — the bundle and the one model —
/// is served through <c>WebResourceRequested</c> on that one origin, and every
/// other path is a 404. A folder mapping for the model would be a second origin
/// the page cannot fetch from.
///
/// The control decides nothing. host → page <c>open</c>, <c>clear</c>, <c>fit</c>;
/// page → host <c>ready</c>, <c>progress</c>, <c>opened</c>, <c>failed</c>, <c>select</c>,
/// raised here as events for the page that holds it.
/// </summary>
public sealed partial class ModelViewer : UserControl
{
    private const string ViewerHost = "viewer.modellvisaren";

    private const string ModelPath = "/model/";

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
    };

    /// <summary>The model the handler may serve, and the URL it is served on.</summary>
    private (string Path, string Url)? _model;

    private int _count;
    private string? _bundle;
    private bool _starting;
    private bool _started;
    private bool _ready;
    private bool _closed;

    /// <summary>The last open message, kept until the page is ready for it.</summary>
    private string? _pendingOpen;

    public ModelViewer()
    {
        InitializeComponent();
        // A language change REPLACES the frame (MainWindow.OnLanguageChanged):
        // this control is thrown away, and its browser process must go with it.
        Lang.Changed += OnLanguageChanged;
        Loaded += (_, _) => _ = StartAsync();
    }

    /// <summary>The page's share of the read, 0..1.</summary>
    public event EventHandler<double>? Progress;

    public event EventHandler<string>? Opened;

    public event EventHandler<string>? Failed;

    /// <summary>The picked element as the page describes it (viewer/src/props.js); null when nothing is.</summary>
    public event EventHandler<JsonElement?>? Selected;

    /// <summary>Opens a model. Kept while the page is not ready yet, so the handshake delivers it.</summary>
    public void Open(string path)
    {
        _count++;
        var url = $"https://{ViewerHost}{ModelPath}{_count}/{Uri.EscapeDataString(Path.GetFileName(path))}";
        _model = (path, url);
        _pendingOpen = new JsonObject
        {
            ["type"] = "open",
            ["url"] = url,
            ["name"] = Path.GetFileName(path),
        }.ToJsonString();
        if (!_started)
        {
            _ = StartAsync();
            return;
        }
        Post(_pendingOpen);
    }

    public void ClearSelection() => Post("{\"type\":\"clear\"}");

    public void Fit() => Post("{\"type\":\"fit\"}");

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

            var environment = await CoreWebView2Environment.CreateWithOptionsAsync(
                browserExecutableFolder: null,
                userDataFolder: Path.Combine(AppPaths.UserData, "EBWebView"),
                options: new CoreWebView2EnvironmentOptions());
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
            core.AddWebResourceRequestedFilter($"https://{ViewerHost}/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnResourceRequested;
            await WatchPageErrorsAsync(core);

            core.Navigate($"https://{ViewerHost}/index.html?lang={Lang.Code}&theme={ThemeCode()}");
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
        Failed?.Invoke(this, text);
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
                if (_pendingOpen is { } open)
                {
                    Post(open);
                }
                break;
            case "progress":
                Progress?.Invoke(this, message.TryGetProperty("share", out var share) && share.ValueKind == JsonValueKind.Number
                    ? share.GetDouble()
                    : 0);
                break;
            case "opened":
                _pendingOpen = null;
                Opened?.Invoke(this, message.TryGetProperty("name", out var name) ? name.GetString() ?? string.Empty : string.Empty);
                break;
            case "failed":
                var reason = message.TryGetProperty("message", out var m) ? m.GetString() ?? string.Empty : string.Empty;
                DiagnosticLog.Write("modellvisare", null, new[] { reason });
                Failed?.Invoke(this, reason);
                break;
            case "select":
                Selected?.Invoke(this, message.TryGetProperty("item", out var item) && item.ValueKind == JsonValueKind.Object
                    ? item
                    : null);
                break;
            default:
                DiagnosticLog.Write("modellvisare", null, new[] { text });
                break;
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
    /// The file behind a request, or null. The model only by the exact URL
    /// handed out; a bundle file only when its RESOLVED path lies inside the
    /// bundle, so ".." in a request buys nothing.
    /// </summary>
    private string? Resolve(string uri)
    {
        if (_model is { } model && string.Equals(uri, model.Url, StringComparison.Ordinal))
        {
            return File.Exists(model.Path) ? model.Path : null;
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
