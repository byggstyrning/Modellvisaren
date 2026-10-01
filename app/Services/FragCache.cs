using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace Modellvisaren.Services;

/// <summary>
/// Converted models, kept so the next open of the same file skips the IFC.
///
/// Opening an IFC means web-ifc parsing it and fragments converting it - 97 s
/// for a 1.37 GB file, 11 s for a 41 MB one. The result of that conversion, a
/// fragments model (.frag), loads in seconds and is much smaller (41 MB of IFC
/// gave 6.6 MB). So the page hands every conversion back (POST /cache/...), it
/// is stored here, and the next open of the SAME file is given the .frag
/// instead. The same approach as the Nobel Hub viewer and the CDE's fragmenter,
/// minus the server: this is a desktop app and the cache is a folder.
///
/// "The same file" is the key: the full path, the size, the last write time
/// and the fragments format the page reads (a .frag from one fragments version
/// is never given to another). A changed file is a new key; its old entry is
/// never asked for again and ages out. The folder is capped: the entries used
/// least recently go first.
/// </summary>
public static class FragCache
{
    /// <summary>The most the cache may hold. A .frag is ~1/6 of its IFC.</summary>
    public const long CapBytes = 4L * 1024 * 1024 * 1024;

    public static string Folder => Path.Combine(AppPaths.UserData, "frag-cache");

    /// <summary>The key for a model file as it is on disk now, or null when it cannot be read.</summary>
    public static string? KeyFor(string path, string format)
    {
        try
        {
            var info = new FileInfo(path);
            var identity = $"{format}|{Path.GetFullPath(path).ToUpperInvariant()}|{info.Length}|{info.LastWriteTimeUtc.Ticks}";
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
            return Convert.ToHexString(hash, 0, 16).ToLowerInvariant();
        }
        catch (Exception)
        {
            return null;
        }
    }

    /// <summary>A key is 32 hex digits; anything else never names a file here.</summary>
    public static bool IsKey(string? key) =>
        key is { Length: 32 } && key.All(Uri.IsHexDigit);

    private static string FileOf(string key) => Path.Combine(Folder, key + ".frag");

    private static string PartOf(string key) => Path.Combine(Folder, key + ".part");

    /// <summary>The cached .frag for a key, or null. A hit counts as a use, for the cap.</summary>
    public static string? Find(string key)
    {
        if (!IsKey(key))
        {
            return null;
        }
        var file = FileOf(key);
        if (!File.Exists(file))
        {
            return null;
        }
        try
        {
            File.SetLastAccessTimeUtc(file, DateTime.UtcNow);
        }
        catch (Exception)
        {
            // An entry that cannot be touched is still an entry.
        }
        return file;
    }

    /// <summary>
    /// Writes one slice of a conversion. The slices arrive in order; the last
    /// one (offset + length = total) turns the part file into the entry and
    /// trims the folder to the cap.
    /// </summary>
    public static bool Write(string key, long offset, long total, Stream body)
    {
        if (!IsKey(key) || offset < 0 || total <= 0 || offset >= total || total > CapBytes)
        {
            return false;
        }
        Directory.CreateDirectory(Folder);
        var part = PartOf(key);
        long end;
        using (var file = new FileStream(part, offset == 0 ? FileMode.Create : FileMode.Open, FileAccess.Write, FileShare.None))
        {
            if (offset != file.Length)
            {
                // A slice out of order, or a write that died halfway: the
                // entry is not trusted, and the next open converts again.
                file.Dispose();
                File.Delete(part);
                return false;
            }
            file.Seek(offset, SeekOrigin.Begin);
            body.CopyTo(file);
            end = file.Length;
        }
        if (end < total)
        {
            return true;
        }
        if (end > total)
        {
            File.Delete(part);
            return false;
        }
        File.Move(part, FileOf(key), overwrite: true);
        Trim();
        return true;
    }

    /// <summary>Removes an entry the page could not load.</summary>
    public static void Forget(string? key)
    {
        if (!IsKey(key))
        {
            return;
        }
        try
        {
            File.Delete(FileOf(key!));
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("frag-cache: forget", exception);
        }
    }

    /// <summary>Oldest-used entries out until the folder is under the cap; stale part files too.</summary>
    private static void Trim()
    {
        try
        {
            var folder = new DirectoryInfo(Folder);
            foreach (var stale in folder.GetFiles("*.part").Where(f => f.LastWriteTimeUtc < DateTime.UtcNow.AddHours(-1)))
            {
                stale.Delete();
            }
            var entries = folder.GetFiles("*.frag").OrderByDescending(f => f.LastAccessTimeUtc).ToList();
            long kept = 0;
            foreach (var entry in entries)
            {
                kept += entry.Length;
                if (kept > CapBytes)
                {
                    entry.Delete();
                }
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("frag-cache: trim", exception);
        }
    }
}
