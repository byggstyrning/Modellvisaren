using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Modellvisaren.Services;

/// <summary>
/// The app's notepad: what it did at startup, and what went wrong when something
/// did. A WinUI app that dies on an unhandled exception leaves only a stowed
/// exception in the event log (an HRESULT and a module) — this file is what makes
/// a crash on a user's machine debuggable. Appended to, capped in size, and it
/// never throws: the app may already be on its way down.
/// </summary>
public static class DiagnosticLog
{
    public const string FileName = "diagnostik.log";

    /// <summary>Only a guard against a crash loop filling the disk.</summary>
    private const long MaxBytes = 512 * 1024;

    private static readonly UTF8Encoding Utf8 = new(false);

    public static string File => Path.Combine(AppPaths.UserData, FileName);

    public static void Write(string origin, Exception? exception, IEnumerable<string>? notes = null)
    {
        try
        {
            Directory.CreateDirectory(AppPaths.UserData);
            if (System.IO.File.Exists(File) && new FileInfo(File).Length > MaxBytes)
            {
                System.IO.File.Delete(File);
            }
            System.IO.File.AppendAllText(File, Entry(origin, exception, notes), Utf8);
        }
        catch (Exception)
        {
            // A log that cannot be written is bad enough; crashing on it is worse.
        }
    }

    private static string Entry(string origin, Exception? exception, IEnumerable<string>? notes)
    {
        var text = new StringBuilder()
            .AppendLine()
            .AppendLine("================================================================")
            .Append(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"))
            .Append("  ")
            .AppendLine(origin)
            .AppendLine("================================================================");

        foreach (var note in notes ?? Array.Empty<string>())
        {
            text.AppendLine(note);
        }

        // The whole chain: a XAML error nearly always carries the real one inside.
        for (var current = exception; current is not null; current = current.InnerException)
        {
            text.AppendLine()
                .Append(current.GetType().FullName)
                .Append(": ")
                .AppendLine(current.Message)
                .AppendLine(current.StackTrace ?? "  (no stack)");
            if (current is System.Runtime.InteropServices.COMException com)
            {
                text.AppendLine($"  HRESULT 0x{com.HResult:X8}");
            }
        }
        return text.ToString();
    }
}
