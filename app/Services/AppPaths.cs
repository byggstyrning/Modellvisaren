using System;
using System.IO;
using Windows.Storage;

namespace Modellvisaren.Services;

/// <summary>
/// The folder for the app's own files (diagnostik.log, the viewer's browser
/// profile). One expression, in one place.
///
/// Packaged, it is <c>ApplicationData.Current.LocalFolder</c> — the package's
/// PHYSICAL <c>LocalState</c>. Not <c>%LOCALAPPDATA%</c>: from inside a package a
/// write there is redirected into the container.
/// </summary>
public static class AppPaths
{
    private const string AppName = "Modellvisaren";

    /// <summary>The folder. Not created here — the writer creates it.</summary>
    public static string UserData => _resolved ??= Resolve();

    private static string? _resolved;

    private static string Resolve()
    {
        try
        {
            return ApplicationData.Current.LocalFolder.Path;
        }
        catch (Exception)
        {
            // No package identity: no LocalFolder, and no redirection either.
            return Path.Combine(
                Environment.GetEnvironmentVariable("LOCALAPPDATA")
                    ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                AppName);
        }
    }
}
