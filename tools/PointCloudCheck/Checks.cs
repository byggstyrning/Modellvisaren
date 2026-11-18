using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using Modellvisaren.Services.PointClouds;

namespace PointCloudCheck;

/// <summary>
/// The checks the release runs: the reader against E57s written by libE57Format
/// (fixtures/, make_e57_fixtures.py, with what a correct reader gets back), and
/// the builder's invariants on the octrees made from them.
/// </summary>
public static class Checks
{
    private static int _failed;

    private static void Check(string what, bool ok, string detail = "")
    {
        Console.WriteLine($"{(ok ? "ok  " : "FAIL")}  {what}{(detail.Length > 0 ? "  " + detail : "")}");
        if (!ok)
        {
            _failed++;
        }
    }

    private static string Fixtures => Path.Combine(AppContext.BaseDirectory, "fixtures");

    public static int Run()
    {
        foreach (var name in new[] { "bits", "scans" })
        {
            var e57 = Path.Combine(Fixtures, name + ".e57");
            using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(Fixtures, name + ".json")));
            Reader(name, e57, json.RootElement);
            Builder(name, e57, json.RootElement);
        }
        Check("crc-32c is the E57 one (Castagnoli)", E57Reader.Crc32C("123456789"u8) == 0xE3069283);
        Console.WriteLine(_failed == 0 ? "all point cloud checks passed" : $"{_failed} point cloud check(s) FAILED");
        return _failed == 0 ? 0 : 1;
    }

    private static double[] Vector(JsonElement e) => e.EnumerateArray().Select(v => v.GetDouble()).ToArray();

    private static void Reader(string name, string e57, JsonElement expected)
    {
        using var reader = new E57Reader(e57);
        var sum = new double[3];
        var min = new[] { double.MaxValue, double.MaxValue, double.MaxValue };
        var max = new[] { double.MinValue, double.MinValue, double.MinValue };
        double intensity = 0;
        var colour = new double[3];
        var result = reader.ReadPoints(batch =>
        {
            for (var i = 0; i < batch.Count; i++)
            {
                double[] p = { batch.X[i], batch.Y[i], batch.Z[i] };
                for (var a = 0; a < 3; a++)
                {
                    sum[a] += p[a];
                    min[a] = Math.Min(min[a], p[a]);
                    max[a] = Math.Max(max[a], p[a]);
                }
                if (!float.IsNaN(batch.Intensity[i]))
                {
                    intensity += batch.Intensity[i];
                }
                if (batch.Red[i] >= 0)
                {
                    colour[0] += batch.Red[i];
                    colour[1] += batch.Green[i];
                    colour[2] += batch.Blue[i];
                }
            }
        }, checkCrc: true);
        var points = expected.GetProperty("points").GetInt64();
        Check($"{name}: every valid point read", result.Points == points, $"{result.Points} of {points}, {result.Invalid} invalid");
        if (expected.TryGetProperty("invalid", out var invalid))
        {
            Check($"{name}: the invalid ones left out", result.Invalid == invalid.GetInt64(), $"{result.Invalid}");
        }
        Check($"{name}: every page's CRC holds", result.BadPages == 0, $"{result.BadPages} bad");
        var eSum = Vector(expected.GetProperty("sum"));
        var eMin = Vector(expected.GetProperty("min"));
        var eMax = Vector(expected.GetProperty("max"));
        var worst = Enumerable.Range(0, 3).Max(a => Math.Abs(sum[a] - eSum[a]) / Math.Max(1, points));
        Check($"{name}: the poses applied (mean point to 0.1 mm)", worst < 1e-4, $"mean error {worst:E1} m");
        var edge = Enumerable.Range(0, 3).Max(a => Math.Max(Math.Abs(min[a] - eMin[a]), Math.Abs(max[a] - eMax[a])));
        Check($"{name}: the bounds (to 0.1 mm)", edge < 1e-4, $"worst {edge:E1} m");
        if (expected.GetProperty("intensitySum").ValueKind == JsonValueKind.Number)
        {
            var want = expected.GetProperty("intensitySum").GetDouble();
            Check($"{name}: intensity 0..1 by the scan's limits", Math.Abs(intensity - want) / Math.Max(1, points) < 1e-5, $"{intensity:0.0} for {want:0.0}");
        }
        if (expected.GetProperty("colourSum").ValueKind == JsonValueKind.Array)
        {
            var want = Vector(expected.GetProperty("colourSum"));
            var off = Enumerable.Range(0, 3).Max(a => Math.Abs(colour[a] - want[a]));
            Check($"{name}: colour, a constant channel too", off < 0.5, $"{string.Join(", ", colour)} for {string.Join(", ", want)}");
        }
    }

    private static void Builder(string name, string e57, JsonElement expected)
    {
        var folder = Path.Combine(Path.GetTempPath(), "PointCloudCheck-" + Environment.ProcessId);
        Directory.CreateDirectory(folder);
        try
        {
            var first = Path.Combine(folder, name + ".mvpc");
            var again = Path.Combine(folder, name + ".again.mvpc");
            var preview = Path.Combine(folder, name + ".preview.mvpc");
            // Small leaves and tasks, so even a fixture is split into tasks and rounds.
            var options = new OctreeBuilder.Options { Leaf = 2000, TaskPoints = 9000, MemoryBytes = 16 * 25_000, PreviewPoints = 5000 };
            var result = OctreeBuilder.Build(e57, first, preview, options);
            OctreeBuilder.Build(e57, again, null, options);
            var points = expected.GetProperty("points").GetInt64();
            Check($"{name}: built in tasks and rounds", result.Tasks > 1 && result.Rounds > 1, $"{result.Tasks} tasks, {result.Rounds} rounds");
            Check($"{name}: no point lost or routed past its task", result.Points + result.Duplicates + result.Outside == points && result.Overflow == 0,
                $"{result.Points} kept + {result.Duplicates} duplicates + {result.Outside} stray of {points}, overflow {result.Overflow}");
            Check($"{name}: the same file every time", Hash(first) == Hash(again));
            Tree(name, first, result.Points);
            Tree(name + " preview", preview, -1);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    private static string Hash(string file) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file)));

    /// <summary>Reads an MVPC as the viewer would and checks its tree: offsets, children, every point in its node.</summary>
    private static void Tree(string name, string file, long points)
    {
        var bytes = File.ReadAllBytes(file);
        var s = bytes.AsSpan();
        var ok = BinaryPrimitives.ReadUInt32LittleEndian(s) == CloudFile.Magic && BinaryPrimitives.ReadUInt32LittleEndian(s[4..]) == CloudFile.Version;
        var flags = BinaryPrimitives.ReadUInt32LittleEndian(s[12..]);
        var total = BinaryPrimitives.ReadInt64LittleEndian(s[16..]);
        var count = BinaryPrimitives.ReadInt32LittleEndian(s[24..]);
        var bpp = BinaryPrimitives.ReadInt32LittleEndian(s[28..]);
        var root = new[] { BinaryPrimitives.ReadDoubleLittleEndian(s[32..]), BinaryPrimitives.ReadDoubleLittleEndian(s[40..]), BinaryPrimitives.ReadDoubleLittleEndian(s[48..]) };
        var rootSize = BinaryPrimitives.ReadDoubleLittleEndian(s[56..]);
        var boundsMin = new[] { BinaryPrimitives.ReadDoubleLittleEndian(s[64..]), BinaryPrimitives.ReadDoubleLittleEndian(s[72..]), BinaryPrimitives.ReadDoubleLittleEndian(s[80..]) };
        var boundsMax = new[] { BinaryPrimitives.ReadDoubleLittleEndian(s[88..]), BinaryPrimitives.ReadDoubleLittleEndian(s[96..]), BinaryPrimitives.ReadDoubleLittleEndian(s[104..]) };
        var hierarchy = BinaryPrimitives.ReadInt64LittleEndian(s[160..]);
        Check($"{name}: an MVPC v1 with its hierarchy at the end", ok && hierarchy + (long)count * CloudFile.NodeBytes == bytes.Length && bpp == CloudFile.BytesPerPoint(flags));
        var mins = new double[count][];
        var sizes = new double[count];
        mins[0] = root;
        sizes[0] = rootSize;
        long sum = 0;
        var outside = 0;
        var overlaps = 0;
        var ranges = new List<(long Start, long End)>();
        var orphans = 0;
        var seen = new bool[count];
        seen[0] = true;
        for (var i = 0; i < count; i++)
        {
            var at = (int)hierarchy + i * CloudFile.NodeBytes;
            var offset = BinaryPrimitives.ReadInt64LittleEndian(s[at..]);
            var n = BinaryPrimitives.ReadInt32LittleEndian(s[(at + 8)..]);
            var mask = s[at + 12];
            var first = BinaryPrimitives.ReadInt32LittleEndian(s[(at + 16)..]);
            if (!seen[i])
            {
                orphans++;
                continue;
            }
            sum += n;
            ranges.Add((offset, offset + (long)n * bpp));
            var next = first;
            for (var octant = 0; octant < 8; octant++)
            {
                if ((mask & (1 << octant)) == 0)
                {
                    continue;
                }
                var half = sizes[i] / 2;
                mins[next] = new[] { mins[i][0] + ((octant & 1) != 0 ? half : 0), mins[i][1] + ((octant & 2) != 0 ? half : 0), mins[i][2] + ((octant & 4) != 0 ? half : 0) };
                sizes[next] = half;
                seen[next] = true;
                next++;
            }
            for (var k = 0; k < n; k++)
            {
                for (var a = 0; a < 3; a++)
                {
                    var q = BinaryPrimitives.ReadUInt16LittleEndian(s[(int)(offset + k * 8 + a * 2)..]);
                    var v = mins[i][a] + (q + 0.5) / 65536 * sizes[i];
                    if (v < boundsMin[a] - sizes[i] / 32768 || v > boundsMax[a] + sizes[i] / 32768)
                    {
                        outside++;
                    }
                }
            }
        }
        ranges.Sort();
        for (var i = 1; i < ranges.Count; i++)
        {
            if (ranges[i].Start < ranges[i - 1].End)
            {
                overlaps++;
            }
        }
        Check($"{name}: every node under a parent, payloads apart and aligned", orphans == 0 && overlaps == 0 && ranges.All(r => r.Start % 4 == 0), $"{orphans} orphans, {overlaps} overlaps");
        Check($"{name}: its points add up", sum == total && (points < 0 || total == points), $"{sum} in the nodes, {total} in the header");
        Check($"{name}: every point inside the scan's bounds", outside == 0, $"{outside} coordinates outside");
    }
}
