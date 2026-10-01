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
