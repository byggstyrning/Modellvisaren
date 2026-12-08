using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Modellvisaren.Services;
using Modellvisaren.Views;
using Windows.Storage;

namespace Modellvisaren;

/// <summary>
/// The window: title bar, navigation (Modell, QTO, footer Om and Inställningar),
/// the update toast and the frame. Ported from Taggverktyget's MainWindow,
/// itself Koordinatverktyget's; the reasons behind each piece are written
/// there and in the claude-kit library (patterns/winui-*.md).
/// </summary>
public sealed partial class MainWindow : Window
{
    /// <summary>
    /// The frame that carries the pages. A field of its own and not the XAML name
    /// <c>PageFrame</c>: the frame IS REPLACED on a language change, and a XAML name
    /// points forever at the first instance.
    /// </summary>
    private Frame _frame;

    public MainWindow()
    {
        InitializeComponent();
        Instance = this;
        _frame = PageFrame;

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        RootGrid.Loaded += OnRootLoaded;
        ApplyTheme(LoadTheme());

        ApplyLanguage();
        // Again once the pane exists: the settings item is null before that.
        Navigation.Loaded += (_, _) => ApplyLanguage();
        Lang.Changed += OnLanguageChanged;

        Title = $"Modellvisaren {AppVersion}";
        AppTitleBar.Subtitle = AppVersion;

        _frame.Navigate(typeof(ModelPage));

        _ = OfferUpdateQuietlyAsync();
    }

    public static MainWindow? Instance { get; private set; }

    public static string AppVersion =>
        Assembly.GetExecutingAssembly().GetName().Version is { } version
            ? $"{version.Major}.{version.Minor}.{version.Build}"
            : "0.0.0";

    // ----------------------------------------------------------------- update

    private UpdateCheck? _offeredUpdate;

    /// <summary>
    /// An offer, never a demand; silent on every failure. Asks the update
    /// channel once, a few seconds after start, and only in a sideloaded
    /// installation (<see cref="Updates.Available"/>).
    /// </summary>
    private async Task OfferUpdateQuietlyAsync()
    {
        if (!Updates.Available)
        {
            return;
        }
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(4));
            var found = await Updates.CheckAsync();
            if (!found.Newer)
            {
                return;
            }
            _offeredUpdate = found;
            UpdateToastText.Text = Lang.T(
                $"Ny version — Modellvisaren {found.Latest.ToString(3)} finns.",
                $"New version — Modellvisaren {found.Latest.ToString(3)} is out.");
            UpdateToastButton.Content = Lang.T("Uppdatera", "Update");
            var notNow = Lang.T("Inte nu", "Not now");
            ToolTipService.SetToolTip(UpdateToastCloseButton, notNow);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(UpdateToastCloseButton, notNow);
            UpdateToast.Visibility = Visibility.Visible;
        }
        catch (Exception)
        {
            // The quiet check has nothing to complain about.
        }
    }

    private async void OnUpdateToastUpdate(object sender, RoutedEventArgs args)
    {
        if (_offeredUpdate is not { } update)
        {
            return;
        }
        UpdateToastButton.IsEnabled = false;
        var progress = new Progress<double>(share =>
            UpdateToastText.Text = Lang.T($"hämtar … {share:P0}", $"downloading … {share:P0}"));
        try
        {
            await Updates.DownloadAndInstallAsync(update, progress);
        }
        catch (Exception exc)
        {
            UpdateToastText.Text = exc.Message;
            UpdateToastButton.Content = Lang.T("Försök igen", "Try again");
            UpdateToastButton.IsEnabled = true;
        }
    }

    private void OnUpdateToastClose(object sender, RoutedEventArgs args) =>
        UpdateToast.Visibility = Visibility.Collapsed;

    // --------------------------------------------------------------- language

    private void ApplyLanguage()
    {
        ModelItem.Content = Lang.T("Modell", "Model");
        ToolTipService.SetToolTip(ModelItem, Lang.T(
            "Öppna en IFC-modell och klicka på ett element för att se dess egenskaper.",
            "Open an IFC model and click an element to see its properties."));
        DwgItem.Content = "DWG";
        ToolTipService.SetToolTip(DwgItem, Lang.T(
            "Öppna en DWG eller DXF och se den platt, som i ett CAD-program: lager, och vad en linje är.",
            "Open a DWG or DXF and see it flat, as in a CAD program: layers, and what a line is."));
        // "QTO" in both languages (user, 2026-12-08): the tab is the quantity take-off.
        SheetItem.Content = "QTO";
        ToolTipService.SetToolTip(SheetItem, Lang.T(
            "Mängdavtagning: elementen av en IFC-klass i modellen och i en tabell, och på en ritning (PDF från Revit) om en öppnas.",
            "Quantity take-off: the elements of an IFC class in the model and in a table, and on a sheet (PDF from Revit) when one is opened."));
        AboutItem.Content = Lang.T("Om", "About");

        // The gear is NavigationView's own item with the framework's
        // (Windows') language, and its automation name stays the framework's
        // unless set too (claude-kit winui-navigationview-settings-name.md).
        if (Navigation.SettingsItem is NavigationViewItem settings)
        {
            var label = Lang.T("Inställningar", "Settings");
            settings.Content = label;
            ToolTipService.SetToolTip(settings, label);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(settings, label);
        }

    }

    /// <summary>
    /// The labels are rewritten and the FRAME IS REPLACED: pages with
    /// NavigationCacheMode.Required are exempt from CacheSize and would come back
    /// as the same instance with their XAML texts in the old language. The open
    /// model is opened again by the new page (<see cref="Views.ModelPage"/>).
    /// </summary>
    private void OnLanguageChanged(object? sender, EventArgs args)
    {
        ApplyLanguage();
        var page = _frame.CurrentSourcePageType;
        var fresh = new Frame();
        Grid.SetRowSpan(fresh, 2);
        var slot = ContentHost.Children.IndexOf(_frame);
        if (slot >= 0)
        {
            ContentHost.Children.RemoveAt(slot);
            ContentHost.Children.Insert(slot, fresh);
        }
        else
        {
            ContentHost.Children.Add(fresh);
        }
        _frame = fresh;
        if (page is not null)
        {
            _frame.Navigate(page);
        }
    }

    // ------------------------------------------------------------------ theme

    private const string ThemeKey = "AppTheme";

    public static ElementTheme CurrentTheme => Instance?.RootGrid.RequestedTheme ?? ElementTheme.Default;

    public static void ChangeTheme(ElementTheme theme)
    {
        try
        {
            ApplicationData.Current.LocalSettings.Values[ThemeKey] = theme.ToString();
        }
        catch (Exception)
        {
            // Applies until the app closes even when it cannot be saved.
        }
        Instance?.ApplyTheme(theme);
    }

    /// <summary>
    /// The caption buttons are drawn outside the XAML tree and must be told the
    /// theme separately; high contrast is left to the system.
    /// </summary>
    private void ApplyTheme(ElementTheme theme)
    {
        RootGrid.RequestedTheme = theme;
        AppWindow.TitleBar.PreferredTheme = (theme, IsHighContrast()) switch
        {
            (_, true) => TitleBarTheme.UseDefaultAppMode,
            (ElementTheme.Light, _) => TitleBarTheme.Light,
            (ElementTheme.Dark, _) => TitleBarTheme.Dark,
            _ => TitleBarTheme.UseDefaultAppMode,
        };
    }

    private static ElementTheme LoadTheme()
    {
        try
        {
            return ApplicationData.Current.LocalSettings.Values[ThemeKey] is string saved
                   && Enum.TryParse(saved, out ElementTheme theme)
                ? theme
                : ElementTheme.Default;
        }
        catch (Exception)
        {
            return ElementTheme.Default;
        }
    }

    private const uint SpiGetHighContrast = 0x0042;
    private const uint HighContrastOn = 0x0001;

    [StructLayout(LayoutKind.Sequential)]
    private struct HighContrastInfo
    {
        public uint Size;
        public uint Flags;
        public IntPtr SchemeName;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SystemParametersInfoW(uint action, uint parameter, ref HighContrastInfo info, uint update);

    private static bool IsHighContrast()
    {
        try
        {
            var info = new HighContrastInfo { Size = (uint)Marshal.SizeOf<HighContrastInfo>() };
            return SystemParametersInfoW(SpiGetHighContrast, info.Size, ref info, 0)
                   && (info.Flags & HighContrastOn) != 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // ----------------------------------------------------------------- sizing

    /// <summary>Room for the model and the properties pane side by side.</summary>
    private const int MinimumWidthDips = 720;
    private const int MinimumHeightDips = 520;
    private double _minimumSizeScale;

    private void OnRootLoaded(object sender, RoutedEventArgs args)
    {
        ApplyMinimumSize();
        if (RootGrid.XamlRoot is { } root)
        {
            root.Changed += (_, _) => ApplyMinimumSize();
        }
    }

    private void ApplyMinimumSize()
    {
        if (AppWindow.Presenter is not OverlappedPresenter presenter)
        {
            return;
        }
        var scale = RootGrid.XamlRoot?.RasterizationScale ?? 1.0;
        if (scale == _minimumSizeScale)
        {
            return;
        }
        _minimumSizeScale = scale;
        presenter.PreferredMinimumWidth = (int)Math.Round(MinimumWidthDips * scale);
        presenter.PreferredMinimumHeight = (int)Math.Round(MinimumHeightDips * scale);
    }

    // ------------------------------------------------------------- navigation

    private void OnPaneToggleRequested(TitleBar sender, object args) =>
        Navigation.IsPaneOpen = !Navigation.IsPaneOpen;

    private void OnNavigationSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.IsSettingsSelected)
        {
            Go(typeof(SettingsPage));
            return;
        }
        if (args.SelectedItem is not NavigationViewItem item)
        {
            return;
        }
        switch (item.Tag as string)
        {
            case "model":
                Go(typeof(ModelPage));
                break;
            case "sheet":
                Go(typeof(SheetPage));
                break;
            case "dwg":
                Go(typeof(DwgPage));
                break;
            case "about":
                Go(typeof(AboutPage));
                break;
        }
    }

    private void Go(Type page)
    {
        if (_frame.CurrentSourcePageType != page)
        {
            _frame.Navigate(page);
        }
    }
}
