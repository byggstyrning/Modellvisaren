using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using Windows.Storage.Pickers;

namespace Modellvisaren.Views;

/// <summary>
/// The Windows file dialogs. A desktop WinUI 3 app has no CoreWindow, so every
/// picker must be tied to the window handle first, or it throws "invalid window
/// handle" the moment it opens.
/// </summary>
public static class Pickers
{
    public static async Task<string?> OpenFileAsync(params string[] extensions)
    {
        var picker = new FileOpenPicker { ViewMode = PickerViewMode.List };
        foreach (var extension in extensions)
        {
            picker.FileTypeFilter.Add(extension);
        }
        Bind(picker);
        return (await picker.PickSingleFileAsync())?.Path;
    }

    /// <summary>Several files at once, in the order the dialog gives them; none when it is cancelled.</summary>
    public static async Task<System.Collections.Generic.IReadOnlyList<string>> OpenFilesAsync(params string[] extensions)
    {
        var picker = new FileOpenPicker { ViewMode = PickerViewMode.List };
        foreach (var extension in extensions)
        {
            picker.FileTypeFilter.Add(extension);
        }
        Bind(picker);
        var picked = await picker.PickMultipleFilesAsync();
        var paths = new System.Collections.Generic.List<string>();
        foreach (var file in picked)
        {
            paths.Add(file.Path);
        }
        return paths;
    }

    /// <summary>
    /// Asks where to save a file: <paramref name="name"/> is the suggestion, its
    /// extension the one kind offered, <paramref name="kind"/> what the dialog
    /// calls that kind. The path chosen, or null when the dialog is cancelled.
    /// The dialog has asked about a file that is already there.
    /// </summary>
    public static async Task<string?> SaveFileAsync(string name, string kind)
    {
        var picker = new FileSavePicker { SuggestedFileName = Path.GetFileNameWithoutExtension(name) };
        picker.FileTypeChoices.Add(kind, new System.Collections.Generic.List<string> { Path.GetExtension(name) });
        Bind(picker);
        return (await picker.PickSaveFileAsync())?.Path;
    }

    /// <summary>Explorer with the file selected, or the folder opened.</summary>
    public static void Reveal(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{path}\"") { UseShellExecute = true });
            }
            else if (Directory.Exists(path))
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"\"{path}\"") { UseShellExecute = true });
            }
        }
        catch (Exception exception)
        {
            Services.DiagnosticLog.Write("reveal", exception, new[] { path });
        }
    }

    private static void Bind(object picker) =>
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(App.Window));
}
