using System;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Modellvisaren.Services;

namespace Modellvisaren.Views;

public sealed partial class SettingsPage : Page
{
    /// <summary>True while the page mirrors saved choices into the boxes, so they are not written back as user choices.</summary>
    private bool _mirroring;

    /// <summary>What the last check found; the second press installs THAT (the install closes the app).</summary>
    private UpdateCheck? _found;

    public SettingsPage()
    {
        InitializeComponent();

        _mirroring = true;
        ThemeChoice.SelectedIndex = MainWindow.CurrentTheme switch
        {
            ElementTheme.Light => 0,
            ElementTheme.Dark => 1,
            _ => 2,
        };
        LanguageChoice.SelectedIndex = Lang.Current == AppLanguage.English ? 1 : 0;
        SpacesSwitch.IsOn = ViewerSettings.ShowSpaces;
        ZonesSwitch.IsOn = ViewerSettings.ShowZones;
        _mirroring = false;

        if (!Updates.Available)
        {
            UpdateButton.IsEnabled = false;
            UpdateStatus.Text = Updates.NotUpdatableText;
        }
    }

    private async void OnCheckForUpdate(object sender, RoutedEventArgs e)
    {
        if (_found is { Newer: true } update)
        {
            UpdateButton.IsEnabled = false;
            UpdateSpinner.IsActive = true;
            var progress = new Progress<double>(share =>
                UpdateStatus.Text = Lang.T($"hämtar … {share:P0}", $"downloading … {share:P0}"));
            try
            {
                await Updates.DownloadAndInstallAsync(update, progress);
            }
            catch (Exception exc)
            {
                _found = null;
                UpdateStatus.Text = exc.Message;
                UpdateButtonLabel.Text = Lang.T("Sök efter uppdatering", "Check for updates");
                UpdateButton.IsEnabled = true;
            }
            finally
            {
                UpdateSpinner.IsActive = false;
            }
            return;
        }
        UpdateButton.IsEnabled = false;
        UpdateSpinner.IsActive = true;
        UpdateStatus.Text = Lang.T("frågar GitHub …", "asking GitHub …");
        try
        {
            var found = await Updates.CheckAsync();
            if (found.Newer)
            {
                _found = found;
                UpdateStatus.Text = Lang.T(
                    $"{found.Latest.ToString(3)} finns — du har {Updates.Installed.ToString(3)}",
                    $"{found.Latest.ToString(3)} is out — you have {Updates.Installed.ToString(3)}");
                UpdateButtonLabel.Text = Lang.T("Uppdatera och starta om", "Update and restart");
            }
            else
            {
                UpdateStatus.Text = Lang.T(
                    $"du har den senaste ({Updates.Installed.ToString(3)})",
                    $"you have the latest ({Updates.Installed.ToString(3)})");
            }
        }
        catch (Exception exc)
        {
            UpdateStatus.Text = exc is System.Net.Http.HttpRequestException
                ? Lang.T("gick inte att nå GitHub — offline?", "could not reach GitHub — offline?")
                : exc.Message;
        }
        finally
        {
            UpdateSpinner.IsActive = false;
            UpdateButton.IsEnabled = true;
        }
    }

    private void OnLanguageChanged(object sender, SelectionChangedEventArgs args)
    {
        if (!_mirroring && LanguageChoice.SelectedItem is ComboBoxItem item
            && Enum.TryParse(item.Tag as string, out AppLanguage language))
        {
            Lang.Change(language);
        }
    }

    private void OnSpacesToggled(object sender, RoutedEventArgs args)
    {
        if (!_mirroring)
        {
            ViewerSettings.ShowSpaces = SpacesSwitch.IsOn;
        }
    }

    private void OnZonesToggled(object sender, RoutedEventArgs args)
    {
        if (!_mirroring)
        {
            ViewerSettings.ShowZones = ZonesSwitch.IsOn;
        }
    }

    private void OnThemeChanged(object sender, SelectionChangedEventArgs args)
    {
        if (!_mirroring && ThemeChoice.SelectedItem is ComboBoxItem item
            && Enum.TryParse(item.Tag as string, out ElementTheme theme))
        {
            MainWindow.ChangeTheme(theme);
        }
    }

    /// <summary>The point clouds' cache: its size, read off the disk each time the page is shown.</summary>
    protected override void OnNavigatedTo(Microsoft.UI.Xaml.Navigation.NavigationEventArgs args)
    {
        base.OnNavigatedTo(args);
        ShowCloudCache();
    }

    private void ShowCloudCache()
    {
        var bytes = Services.PointClouds.PointCloudCache.Size();
        CloudCacheSize.Text = bytes == 0
            ? Lang.T("tom", "empty")
            : Lang.T($"{bytes / 1e9:0.0} GB", $"{bytes / 1e9:0.0} GB");
        CloudCacheClear.IsEnabled = bytes > 0;
    }

    /// <summary>Empties the cache, but for the clouds open or being built now: the next open of any other builds it again.</summary>
    private void OnClearCloudCache(object sender, RoutedEventArgs args)
    {
        var freed = Services.PointClouds.PointCloudCache.Clear(Services.PointClouds.PointCloudIndexer.Busy());
        DiagnosticLog.Write("punktmoln: cachen tömd", null, new[] { $"bytes   : {freed}" });
        ShowCloudCache();
    }

    private void OnOpenLog(object sender, RoutedEventArgs args)
    {
        System.IO.Directory.CreateDirectory(AppPaths.UserData);
        Pickers.Reveal(System.IO.File.Exists(DiagnosticLog.File) ? DiagnosticLog.File : AppPaths.UserData);
    }
}
