using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Modellvisaren.Services.PointClouds;

namespace PointCloudCheck;

/// <summary>The point cloud indexer's checks (see the csproj for how to run them).</summary>
public static class Program
{
    public static int Main(string[] args)
    {
        try
        {
            return args.FirstOrDefault() switch
            {
                "scan" => Scan(args.Skip(1).ToArray()),
                "build" => BuildOne(args[1], args[2], args.Length > 3 ? args[3] : null),
                _ => Checks.Run(),
            };
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine(exception);
            return 2;
        }
    }

    /// <summary>What is in each E57: scans, records, points, bounds, intensity, colour, and how fast it reads.</summary>
    private static int Scan(string[] files)
    {
        foreach (var file in files)
        {
            var watch = Stopwatch.StartNew();
            using var reader = new E57Reader(file);
            double[] min = { double.MaxValue, double.MaxValue, double.MaxValue }, max = { double.MinValue, double.MinValue, double.MinValue };
            double iMin = double.MaxValue, iMax = double.MinValue;
            long coloured = 0, points = 0;
            var first = new List<string>();
            var result = reader.ReadPoints(batch =>
            {
                for (var i = 0; i < batch.Count; i++)
                {
                    min[0] = Math.Min(min[0], batch.X[i]); max[0] = Math.Max(max[0], batch.X[i]);
                    min[1] = Math.Min(min[1], batch.Y[i]); max[1] = Math.Max(max[1], batch.Y[i]);
                    min[2] = Math.Min(min[2], batch.Z[i]); max[2] = Math.Max(max[2], batch.Z[i]);
                    if (!float.IsNaN(batch.Intensity[i]))
                    {
                        iMin = Math.Min(iMin, batch.Intensity[i]);
                        iMax = Math.Max(iMax, batch.Intensity[i]);
                    }
                    if (batch.Red[i] > 0 || batch.Green[i] > 0 || batch.Blue[i] > 0)
                    {
                        coloured++;
                    }
                    if (first.Count < 3)
                    {
                        first.Add($"({batch.X[i]:0.0000}, {batch.Y[i]:0.0000}, {batch.Z[i]:0.0000}) i={batch.Intensity[i]:0.000} rgb={batch.Red[i]},{batch.Green[i]},{batch.Blue[i]}");
                    }
                }
                points += batch.Count;
            }, checkCrc: Environment.GetEnvironmentVariable("CHECK_CRC") == "1");
            var seconds = watch.Elapsed.TotalSeconds;
            Console.WriteLine($"{Path.GetFileName(file)}: {reader.Scans.Count} scan(s), {reader.RecordCount:N0} records, {result.Points:N0} points, "
                + $"{result.Invalid:N0} invalid, {result.AtOrigin:N0} at the origin, {result.Missing:N0} missing, {result.BadPages} bad pages");
            Console.WriteLine($"  fields: {string.Join(", ", reader.Scans[0].Fields.Select(f => $"{f.Name}:{f.Kind}"))}");
            Console.WriteLine($"  bounds: ({min[0]:0.000}, {min[1]:0.000}, {min[2]:0.000}) .. ({max[0]:0.000}, {max[1]:0.000}, {max[2]:0.000})");
            Console.WriteLine($"  intensity {iMin:0.000}..{iMax:0.000}, coloured {100.0 * coloured / Math.Max(1, points):0.0} %");
            Console.WriteLine($"  first: {string.Join(" | ", first)}");
            Console.WriteLine($"  {seconds:0.0} s, {result.Points / seconds / 1e6:0.0} M points/s, {reader.Length / seconds / 1e9:0.00} GB/s");
        }
        return 0;
    }

    private static int BuildOne(string e57, string output, string? preview)
    {
        var watch = Stopwatch.StartNew();
        var last = -1;
        var progress = new SyncProgress<OctreeBuilder.Step>(step =>
        {
            var percent = (int)(step.Share * 100);
            if (percent / 5 != last / 5)
            {
                last = percent;
                Console.WriteLine($"  {step.Stage} {percent} %  {watch.Elapsed.TotalSeconds:0.0} s  {Process.GetCurrentProcess().PrivateMemorySize64 / 1e9:0.00} GB");
            }
        });
        var result = OctreeBuilder.Build(e57, output, preview, new OctreeBuilder.Options(), progress,
            ready => Console.WriteLine($"  preview ready at {watch.Elapsed.TotalSeconds:0.0} s: {new FileInfo(ready).Length / 1e6:0.0} MB"));
        Console.WriteLine($"{Path.GetFileName(e57)}: {result.Summary}");
        Console.WriteLine($"  peak memory {Process.GetCurrentProcess().PeakWorkingSet64 / 1e9:0.00} GB, overflow {result.Overflow}");
        return result.Overflow == 0 ? 0 : 1;
    }
}

/// <summary>Reports on the calling thread, at once (Progress&lt;T&gt; posts to the thread pool).</summary>
public sealed class SyncProgress<T> : IProgress<T>
{
    private readonly Action<T> _report;
    public SyncProgress(Action<T> report) => _report = report;
    public void Report(T value) => _report(value);
}
