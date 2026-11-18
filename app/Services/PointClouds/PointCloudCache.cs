using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace Modellvisaren.Services.PointClouds;

/// <summary>
/// The octree files built from E57s (<see cref="OctreeBuilder"/>), kept so a
/// scan is indexed once: <c>LocalState\pointcloud-cache\{key}.mvpc</c>, and
/// while one is being built its preview beside it (<c>{key}.preview.mvpc</c>).
///
/// The key is <see cref="FragCache.KeyFor"/>'s - the full path, the size, the
/// last write time - with the format's name, so a changed scan, or a new version
/// of the format, is a new entry, and the old one is never asked for again.
///
/// No size cap of its own: a cache is as big as its scans (12 bytes a point, a
/// 7 GB E57 gave 4.5 GB). Room is made only when a build needs it, oldest-used
/// first, never an entry that is open, and Inställningar shows the size and can
/// empty it.
/// </summary>
public static class PointCloudCache
{
    public static string Folder => Path.Combine(AppPaths.UserData, "pointcloud-cache");

    /// <summary>The entries the viewer shows now: never deleted to make room.</summary>
    private static readonly HashSet<string> Open = new(StringComparer.Ordinal);

    public static string? KeyFor(string e57) => FragCache.KeyFor(e57, CloudFile.Format);

    public static string FileOf(string key) => Path.Combine(Folder, key + ".mvpc");

    public static string PreviewOf(string key) => Path.Combine(Folder, key + ".preview.mvpc");

    /// <summary>The finished cloud for a key, or null. A hit counts as a use.</summary>
    public static string? Find(string key)
    {
        if (!FragCache.IsKey(key))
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

    public static void Hold(string key)
    {
        lock (Open)
        {
            Open.Add(key);
        }
    }

    public static void ReleaseAll()
    {
        lock (Open)
        {
            Open.Clear();
        }
    }

    /// <summary>The bytes the cache holds.</summary>
    public static long Size()
    {
        try
        {
            return Directory.Exists(Folder) ? new DirectoryInfo(Folder).GetFiles().Sum(f => f.Length) : 0;
        }
        catch (Exception)
        {
            return 0;
        }
    }

    /// <summary>Empties the cache, but for what is open or being built. The bytes freed.</summary>
    public static long Clear(IEnumerable<string> busy)
    {
        var keep = new HashSet<string>(busy, StringComparer.Ordinal);
        lock (Open)
        {
            keep.UnionWith(Open);
        }
        long freed = 0;
        if (!Directory.Exists(Folder))
        {
            return 0;
        }
        foreach (var file in new DirectoryInfo(Folder).GetFiles())
        {
            var key = file.Name.Split('.')[0];
            if (keep.Contains(key))
            {
                continue;
            }
            try
            {
                var length = file.Length;
                file.Delete();
                freed += length;
            }
            catch (Exception exception)
            {
                DiagnosticLog.Write("punktmoln: kunde inte tömma", exception, new[] { file.FullName });
            }
        }
        return freed;
    }

    /// <summary>
    /// Room for `bytes` more on the cache's drive, with a margin: old entries
    /// (least recently used first, never one open or `building`) go until there
    /// is. False when even that is not enough.
    /// </summary>
    public static bool MakeRoom(long bytes, string building)
    {
        Directory.CreateDirectory(Folder);
        var margin = 2L * 1024 * 1024 * 1024;
        long Free() => new DriveInfo(Path.GetPathRoot(Path.GetFullPath(Folder))!).AvailableFreeSpace;
        if (Free() >= bytes + margin)
        {
            return true;
        }
        HashSet<string> open;
        lock (Open)
        {
            open = new HashSet<string>(Open, StringComparer.Ordinal) { building };
        }
        foreach (var file in new DirectoryInfo(Folder).GetFiles("*.mvpc").OrderBy(f => f.LastAccessTimeUtc))
        {
            if (open.Contains(file.Name.Split('.')[0]))
            {
                continue;
            }
            try
            {
                file.Delete();
                DiagnosticLog.Write("punktmoln: borttagen för plats", null, new[] { file.Name });
            }
            catch (Exception)
            {
                // In use by something else: the next one.
            }
            if (Free() >= bytes + margin)
            {
                return true;
            }
        }
        return Free() >= bytes + margin;
    }

    /// <summary>Part files left by a build that was stopped hard.</summary>
    public static void Tidy()
    {
        try
        {
            if (!Directory.Exists(Folder))
            {
                return;
            }
            foreach (var stale in new DirectoryInfo(Folder).GetFiles("*.part").Where(f => f.LastWriteTimeUtc < DateTime.UtcNow.AddMinutes(-5)))
            {
                stale.Delete();
            }
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("punktmoln: städa", exception);
        }
    }
}
