using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.UI.Xaml;
using Microsoft.Windows.AppLifecycle;
using Modellvisaren.Services;
using Windows.ApplicationModel.Activation;
using Windows.Storage;

namespace Modellvisaren;

public partial class App : Application
{
    /// <summary>The main window; the file picker needs its handle.</summary>
    public static Window Window { get; private set; } = null!;

    /// <summary>The .ifc or .e57 the app was started on (Explorer, "Open with"), if any.</summary>
    public static string? LaunchFile { get; private set; }

    public App()
    {
        InitializeComponent();

        // Without these a crash leaves only a stowed exception in the event log.
        UnhandledException += (_, args) => DiagnosticLog.Write("Application.UnhandledException", args.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            DiagnosticLog.Write("AppDomain.UnhandledException", args.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, args) =>
            DiagnosticLog.Write("TaskScheduler.UnobservedTaskException", args.Exception);
    }

    protected override void OnLaunched(Microsoft.UI.Xaml.LaunchActivatedEventArgs args)
    {
        LaunchFile = FindLaunchFile();
        DiagnosticLog.Write("start", null, new[]
        {
            $"data    : {AppPaths.UserData}",
            $"version : {MainWindow.AppVersion}",
            $"file    : {LaunchFile ?? "-"}",
        });

        Window = new MainWindow();
        Window.Activate();
    }

    /// <summary>
    /// A packaged app started from a file association gets the file through
    /// the activation arguments, not the command line; a developer's run may
    /// still pass a path on the command line.
    /// </summary>
    private static string? FindLaunchFile()
    {
        try
        {
            var activated = AppInstance.GetCurrent().GetActivatedEventArgs();
            if (activated.Kind == ExtendedActivationKind.File
                && activated.Data is IFileActivatedEventArgs files
                && files.Files.OfType<IStorageFile>().FirstOrDefault() is { } file)
            {
                return file.Path;
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("activation", exception);
        }
        return Environment.GetCommandLineArgs().Skip(1)
            .FirstOrDefault(arg => arg.EndsWith(".ifc", StringComparison.OrdinalIgnoreCase) || arg.EndsWith(".e57", StringComparison.OrdinalIgnoreCase));
    }
}
