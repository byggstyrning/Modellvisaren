using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.Intrinsics.X86;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace Modellvisaren.Services.PointClouds;

/// <summary>
/// Turns an E57 into the octree file the viewer streams (<see cref="CloudFile"/>).
///
/// TWO PASSES over the E57, no temporary copy of it (the only disk it needs is
/// the output's):
///
/// Pass A counts. The points' bounds, their number in a grid of world-aligned
/// cells (power-of-two metres, coarsened when the grid grows too big), the
/// intensities' spread, whether any point has a colour, and a sample of every
/// n-th point. From the counts: a fit box that leaves stray points out (a
/// reflection 300 m away would make every node coarse), the octree's root cube,
/// and TASKS - nodes at most SamplingBits (6) levels down holding at most a few tens of
/// millions of points - packed into ROUNDS that fit in memory. The sample becomes
/// a PREVIEW file at once, so a 7 GB scan is on screen while the rest is built.
///
/// Pass B, once per round, routes every point of the round's tasks into memory
/// as a 16-byte record: its position quantised to 21 bits per axis in the root
/// cube and interleaved into a 63-bit Morton key, and its intensity and colour.
/// Each task is then sorted by key and built top down on threads of its own:
/// a node keeps one point per cell of a <see cref="CloudFile.Sampling"/>³ grid
/// across it (cells are runs of equal key prefixes, so this is one pass), and
/// the rest go down to its children, until a node holds at most
/// <see cref="Options.Leaf"/> points. The levels above a task are sampled the
/// same way inside it: their cells are never larger than a task (tasks are at
/// most SamplingBits levels down), so each task's share of them is its own, and together
/// they are what one pass over everything would have chosen.
///
/// Pure .NET, no WinUI: tools/PointCloudCheck compiles this file as it is.
/// </summary>
public static unsafe class OctreeBuilder
{
    public sealed class Options
    {
        /// <summary>Most points in a node that is not split further.</summary>
        public int Leaf { get; init; } = 30000;
        /// <summary>The deepest level (a node there holds whatever is left; level + SamplingBits must fit in 21 bits).</summary>
        public int MaxLevel { get; init; } = KeyBits - SamplingBits;
        /// <summary>Memory for the records of one round, in bytes; 0 = from what the machine has free.</summary>
        public long MemoryBytes { get; init; }
        /// <summary>Build threads; 0 = all cores but two.</summary>
        public int Threads { get; init; }
        /// <summary>Points in the preview.</summary>
        public int PreviewPoints { get; init; } = 1_500_000;
        /// <summary>Most points in one task.</summary>
        public long TaskPoints { get; init; } = 24_000_000;
    }

    public sealed class Result
    {
        public long SourceRecords;
        public long Points;
        public long Invalid;
        public long Outside;
        public long Duplicates;
        public long Overflow;
        public int Nodes;
        public int Tasks;
        public int Rounds;
        public int MaxLevel;
        public long FileBytes;
        public long RoundBytes;
        public bool Colour;
        public double SecondsCounting;
        public double SecondsBuilding;
        public string Summary =>
            $"{Points:N0} points ({SourceRecords:N0} records, {Invalid:N0} invalid, {Outside:N0} stray, {Duplicates:N0} duplicates), "
            + $"{Nodes:N0} nodes to level {MaxLevel}, {Tasks} tasks in {Rounds} round(s) of up to {RoundBytes / 1e9:0.0} GB, "
            + $"{FileBytes / 1e9:0.00} GB, counted in {SecondsCounting:0.0} s, built in {SecondsBuilding:0.0} s";
    }

    /// <summary>Progress: the stage ("reading" = pass A, "building" = pass B) and the share of all of it.</summary>
    public readonly record struct Step(string Stage, double Share);

    [StructLayout(LayoutKind.Sequential)]
    private struct Rec
    {
        public ulong Key;
        /// <summary>Bits 0-15 intensity, 16-23 red, 24-31 green, 32-39 blue, 40 has colour.</summary>
        public ulong Data;
    }

    private struct ByKey : IComparer<Rec>
    {
        public readonly int Compare(Rec a, Rec b) => a.Key.CompareTo(b.Key);
    }

    private const ulong MaskX = 0x1249249249249249UL;
    private const ulong MaskY = 0x2492492492492492UL;
    private const ulong MaskZ = 0x4924924924924924UL;
    private const int KeyBits = 21;
    /// <summary>log2 of the cells a node is sampled on per side (CloudFile.Sampling).</summary>
    private const int SamplingBits = 6;

    private static ulong Interleave(uint x, uint y, uint z)
    {
        if (Bmi2.X64.IsSupported)
        {
            return Bmi2.X64.ParallelBitDeposit(x, MaskX) | Bmi2.X64.ParallelBitDeposit(y, MaskY) | Bmi2.X64.ParallelBitDeposit(z, MaskZ);
        }
        ulong key = 0;
        for (var i = 0; i < KeyBits; i++)
        {
            key |= ((ulong)(x >> i) & 1) << (3 * i) | ((ulong)(y >> i) & 1) << (3 * i + 1) | ((ulong)(z >> i) & 1) << (3 * i + 2);
        }
        return key;
    }

    private static (uint X, uint Y, uint Z) Deinterleave(ulong key)
    {
        if (Bmi2.X64.IsSupported)
        {
            return ((uint)Bmi2.X64.ParallelBitExtract(key, MaskX), (uint)Bmi2.X64.ParallelBitExtract(key, MaskY), (uint)Bmi2.X64.ParallelBitExtract(key, MaskZ));
        }
        uint x = 0, y = 0, z = 0;
        for (var i = 0; i < KeyBits; i++)
        {
            x |= (uint)((key >> (3 * i)) & 1) << i;
            y |= (uint)((key >> (3 * i + 1)) & 1) << i;
            z |= (uint)((key >> (3 * i + 2)) & 1) << i;
        }
        return (x, y, z);
    }

    // ---------------------------------------------------------------- planning

    /// <summary>What pass A found, and what was decided from it.</summary>
    private sealed class Plan
    {
        public double Cell;
        public long[] KeptMinCell = new long[3];
        public long[] KeptMaxCell = new long[3];
        public long[] RootCell = new long[3];
        public int CellLevel;         // the level whose nodes are one grid cell (k)
        public int TaskLevel;         // the deepest level a task can be at (D = min(k, 7))
        public double[] Root = new double[3];
        public double RootSize;
        public double[] BoundsMin = { double.MaxValue, double.MaxValue, double.MaxValue };
        public double[] BoundsMax = { double.MinValue, double.MinValue, double.MinValue };
        public double[] FitMin = new double[3];
        public double[] FitMax = new double[3];
        public int[] TaskAt = Array.Empty<int>();
        public List<TaskInfo> Tasks = new();
        public bool Colour;
        public bool Intensity;
        public float IntensityLow;
        public float IntensityHigh = 1;
    }

    private sealed class TaskInfo
    {
        public int Index;
        public int Level;
        public ulong Path;
        public long Count;
        public int Round;
        public long Base;    // record index in its round's memory
        public long Fill;
        public long FileOffset;
        public uint[] QMin = new uint[3];
        public uint[] QMax = new uint[3];
    }

    private static long Pack(long ix, long iy, long iz) =>
        ((ix + (1L << 20)) & 0x1FFFFF) | (((iy + (1L << 20)) & 0x1FFFFF) << 21) | (((iz + (1L << 20)) & 0x1FFFFF) << 42);

    private static (long X, long Y, long Z) Unpack(long key) =>
        ((key & 0x1FFFFF) - (1L << 20), ((key >> 21) & 0x1FFFFF) - (1L << 20), ((key >> 42) & 0x1FFFFF) - (1L << 20));

    /// <summary>
    /// Builds the octree of `e57` into `output` (written as output + ".part" and
    /// moved into place when whole). With `preview`, a quick look from a sample is
    /// written there first, as soon as the points have been counted, and
    /// `previewReady` is told.
    /// </summary>
    public static Result Build(string e57, string output, string? preview, Options? options = null,
        IProgress<Step>? progress = null, Action<string>? previewReady = null, CancellationToken cancel = default)
    {
        options ??= new Options();
        if (1 << SamplingBits != CloudFile.Sampling)
        {
            throw new InvalidOperationException("OctreeBuilder.SamplingBits and CloudFile.Sampling disagree");
        }
        var result = new Result();
        var watch = Stopwatch.StartNew();
        using var reader = new E57Reader(e57);
        var length = reader.Length;
        var written = reader.LastWriteUtc;
        result.SourceRecords = reader.RecordCount;

        // ------------------------------------------------------------ pass A
        var plan = new Plan();
        var cell = 0.25;
        var grid = new Dictionary<long, long>();
        var histogram = new long[1024];
        long colourPoints = 0;
        long intensityPoints = 0;
        long counted = 0;
        var stride = Math.Max(1, reader.RecordCount / Math.Max(1, options.PreviewPoints));
        var sample = new List<(double X, double Y, double Z, ulong Data)>((int)Math.Min(options.PreviewPoints * 1.1, reader.RecordCount + 16));
        long seen = 0;
        const int GridCap = 3_000_000;
        var readA = reader.ReadPoints(batch =>
        {
            var inverse = 1 / cell;
            long lastKey = long.MinValue;
            long run = 0;
            for (var i = 0; i < batch.Count; i++)
            {
                double x = batch.X[i], y = batch.Y[i], z = batch.Z[i];
                if (x < plan.BoundsMin[0]) plan.BoundsMin[0] = x;
                if (x > plan.BoundsMax[0]) plan.BoundsMax[0] = x;
                if (y < plan.BoundsMin[1]) plan.BoundsMin[1] = y;
                if (y > plan.BoundsMax[1]) plan.BoundsMax[1] = y;
                if (z < plan.BoundsMin[2]) plan.BoundsMin[2] = z;
                if (z > plan.BoundsMax[2]) plan.BoundsMax[2] = z;
                var key = Pack((long)Math.Floor(x * inverse), (long)Math.Floor(y * inverse), (long)Math.Floor(z * inverse));
                if (key == lastKey)
                {
                    run++;
                }
                else
                {
                    if (run > 0)
                    {
                        grid[lastKey] = grid.GetValueOrDefault(lastKey) + run;
                    }
                    lastKey = key;
                    run = 1;
                }
                var data = Payload(batch, i);
                if ((data & (1UL << 40)) != 0)
                {
                    colourPoints++;
                }
                if (!float.IsNaN(batch.Intensity[i]))
                {
                    intensityPoints++;
                    histogram[Math.Min(1023, (int)(batch.Intensity[i] * 1024))]++;
                }
                if (seen++ % stride == 0)
                {
                    sample.Add((x, y, z, data));
                }
            }
            if (run > 0)
            {
                grid[lastKey] = grid.GetValueOrDefault(lastKey) + run;
            }
            counted += batch.Count;
            // Too many cells: twice as big. floor(floor(x/c)/2) is floor(x/2c), exactly (c is a power of two).
            while (grid.Count > GridCap)
            {
                cell *= 2;
                var coarser = new Dictionary<long, long>(grid.Count / 4);
                foreach (var (k, n) in grid)
                {
                    var (ix, iy, iz) = Unpack(k);
                    var c = Pack(FloorHalf(ix), FloorHalf(iy), FloorHalf(iz));
                    coarser[c] = coarser.GetValueOrDefault(c) + n;
                }
                grid = coarser;
            }
        }, new Progress(progress, "reading", 0, 0.3), cancel);
        result.Invalid = readA.Invalid + readA.AtOrigin;
        if (counted == 0)
        {
            throw new InvalidDataException("the E57 holds no valid points");
        }
        plan.Cell = cell;
        plan.Colour = colourPoints > 0;
        plan.Intensity = intensityPoints > 0;
        (plan.IntensityLow, plan.IntensityHigh) = Percentiles(histogram, intensityPoints);
        PlanTree(plan, grid, options);
        result.SecondsCounting = watch.Elapsed.TotalSeconds;
        cancel.ThrowIfCancellationRequested();

        var flags = CloudFile.FlagIntensity | (plan.Colour ? CloudFile.FlagColour : 0);
        var bpp = CloudFile.BytesPerPoint(flags);

        // ------------------------------------------------------------ the preview
        if (preview is not null && sample.Count > 0)
        {
            WritePreview(plan, sample, preview, options, flags, reader.RecordCount);
            previewReady?.Invoke(preview);
        }
        sample = null!;

        // ------------------------------------------------------------ rounds
        var memory = options.MemoryBytes > 0 ? options.MemoryBytes : DefaultMemory();
        var capacity = Math.Max(options.TaskPoints, memory / sizeof(Rec));
        var rounds = new List<List<TaskInfo>>();
        long inRound = 0;
        foreach (var task in plan.Tasks)
        {
            if (rounds.Count == 0 || inRound + task.Count > capacity)
            {
                rounds.Add(new List<TaskInfo>());
                inRound = 0;
            }
            task.Round = rounds.Count - 1;
            task.Base = inRound;
            inRound += task.Count;
            rounds[^1].Add(task);
        }
        result.Tasks = plan.Tasks.Count;
        result.Rounds = rounds.Count;

        // The file: the header, each task's region (its points, at most), the levels above them, the hierarchy.
        long offset = CloudFile.HeaderBytes;
        foreach (var task in plan.Tasks)
        {
            task.FileOffset = offset;
            offset += task.Count * bpp;
        }
        var upperStart = offset;

        var part = output + ".part";
        var nodes = new List<CloudFile.Node>();
        var upper = new Dictionary<(int Level, ulong Path), List<Rec>>();
        var threads = options.Threads > 0 ? options.Threads : Math.Max(1, Environment.ProcessorCount - 2);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(output))!);
        using (var handle = File.OpenHandle(part, FileMode.Create, FileAccess.ReadWrite, FileShare.None, FileOptions.None, upperStart + (long)CloudFile.HeaderBytes))
        {
            var share = 0.3;
            var perRound = 0.7 / rounds.Count;
            foreach (var round in rounds)
            {
                cancel.ThrowIfCancellationRequested();
                var total = round.Sum(t => t.Count);
                result.RoundBytes = Math.Max(result.RoundBytes, total * sizeof(Rec));
                var records = (Rec*)NativeMemory.Alloc((nuint)Math.Max(1, total), (nuint)sizeof(Rec));
                try
                {
                    foreach (var task in round)
                    {
                        task.Fill = 0;
                    }
                    var roundIndex = round[0].Round;
                    if (File.GetLastWriteTimeUtc(e57) != written || new FileInfo(e57).Length != length)
                    {
                        throw new IOException("the E57 changed while it was being indexed");
                    }
                    Route(reader, plan, records, roundIndex, result, new Progress(progress, "building", share, perRound * 0.6), cancel);
                    share += perRound * 0.6;
                    BuildTasks(round, records, plan, options, handle, bpp, nodes, upper, result, threads,
                        new Progress(progress, "building", share, perRound * 0.4), cancel);
                    share += perRound * 0.4;
                }
                finally
                {
                    NativeMemory.Free(records);
                }
            }

            // The levels above the tasks, from what each task chose for them.
            offset = upperStart;
            foreach (var ((level, path), list) in upper.OrderBy(e => e.Key.Level).ThenBy(e => e.Key.Path))
            {
                var span = CollectionsMarshal.AsSpan(list);
                // The tasks' shares came in the order their threads finished: sorted, the file is the same every time.
                span.Sort(new ByKey());
                WriteNode(handle, offset, span, level, path, plan, bpp);
                lock (nodes)
                {
                    nodes.Add(new CloudFile.Node { Level = level, Path = path, Offset = offset, Count = span.Length });
                }
                offset += (long)span.Length * bpp;
            }

            var hierarchyOffset = offset;
            var hierarchy = CloudFile.WriteHierarchy(nodes);
            RandomAccess.Write(handle, hierarchy, hierarchyOffset);
            var header = MakeHeader(plan, flags, nodes, hierarchyOffset, hierarchy.Length, reader.RecordCount, result);
            RandomAccess.Write(handle, CloudFile.WriteHeader(header), 0);
            RandomAccess.SetLength(handle, hierarchyOffset + hierarchy.Length);
            result.FileBytes = hierarchyOffset + hierarchy.Length;
            result.Nodes = nodes.Count;
            result.MaxLevel = header.MaxLevel;
            result.Points = header.Points;
            result.Colour = plan.Colour;
        }
        if (File.GetLastWriteTimeUtc(e57) != written || new FileInfo(e57).Length != length)
        {
            File.Delete(part);
            throw new IOException("the E57 changed while it was being indexed");
        }
        File.Move(part, output, overwrite: true);
        result.SecondsBuilding = watch.Elapsed.TotalSeconds - result.SecondsCounting;
        return result;
    }

    private static long FloorHalf(long v) => v >> 1; // arithmetic shift: floor for negatives too

    private static ulong Payload(PointBatch batch, int i)
    {
        var intensity = float.IsNaN(batch.Intensity[i]) ? 0.6f : batch.Intensity[i];
        ulong data = (ulong)Math.Clamp((int)(intensity * 65535 + 0.5f), 0, 65535);
        var r = batch.Red[i];
        var g = batch.Green[i];
        var b = batch.Blue[i];
        if (r >= 0 && g >= 0 && b >= 0 && (r > 0 || g > 0 || b > 0))
        {
            data |= (ulong)(ushort)r << 16 | (ulong)(ushort)g << 24 | (ulong)(ushort)b << 32 | 1UL << 40;
        }
        return data;
    }

    private static (float Low, float High) Percentiles(long[] histogram, long total)
    {
        if (total == 0)
        {
            return (0, 1);
        }
        long sum = 0;
        float low = 0, high = 1;
        var lowFound = false;
        for (var i = 0; i < histogram.Length; i++)
        {
            sum += histogram[i];
            if (!lowFound && sum >= total * 0.01)
            {
                low = i / 1024f;
                lowFound = true;
            }
            if (sum >= total * 0.99)
            {
                high = (i + 1) / 1024f;
                break;
            }
        }
        return high - low < 0.02f ? (0, 1) : (low, high);
    }

    private static long DefaultMemory()
    {
        var status = new MemoryStatus { Length = (uint)sizeof(MemoryStatus) };
        if (GlobalMemoryStatusEx(ref status))
        {
            // Half of what is free now, and never more than half of the machine.
            return (long)Math.Min(status.AvailablePhysical * 0.5, status.TotalPhysical * 0.5);
        }
        return 2L * 1024 * 1024 * 1024;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length;
        public uint MemoryLoad;
        public ulong TotalPhysical;
        public ulong AvailablePhysical;
        public ulong TotalPageFile;
        public ulong AvailablePageFile;
        public ulong TotalVirtual;
        public ulong AvailableVirtual;
        public ulong AvailableExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

    /// <summary>The fit box, the kept cells, the root cube and the tasks, from the grid.</summary>
    private static void PlanTree(Plan plan, Dictionary<long, long> grid, Options options)
    {
        var c = plan.Cell;
        // The fit box: per axis, the cells between the 0.05 % and 99.95 % of the points.
        var perAxis = new[] { new Dictionary<long, long>(), new Dictionary<long, long>(), new Dictionary<long, long>() };
        long total = 0;
        foreach (var (key, n) in grid)
        {
            var (x, y, z) = Unpack(key);
            perAxis[0][x] = perAxis[0].GetValueOrDefault(x) + n;
            perAxis[1][y] = perAxis[1].GetValueOrDefault(y) + n;
            perAxis[2][z] = perAxis[2].GetValueOrDefault(z) + n;
            total += n;
        }
        for (var a = 0; a < 3; a++)
        {
            var keys = perAxis[a].Keys.OrderBy(v => v).ToArray();
            long sum = 0;
            long low = keys[0], high = keys[^1];
            var lowFound = false;
            foreach (var at in keys)
            {
                sum += perAxis[a][at];
                if (!lowFound && sum > total * 0.0005)
                {
                    low = at;
                    lowFound = true;
                }
                if (sum >= total * 0.9995)
                {
                    high = at;
                    break;
                }
            }
            plan.FitMin[a] = Math.Max(plan.BoundsMin[a], low * c);
            plan.FitMax[a] = Math.Min(plan.BoundsMax[a], (high + 1) * c);
            // What is kept: the fit box and a margin (half its size, at least 10 m), never past the points.
            var margin = Math.Max(10, (plan.FitMax[a] - plan.FitMin[a]) * 0.5);
            plan.KeptMinCell[a] = (long)Math.Floor(Math.Max(plan.BoundsMin[a], plan.FitMin[a] - margin) / c);
            plan.KeptMaxCell[a] = (long)Math.Floor(Math.Min(plan.BoundsMax[a], plan.FitMax[a] + margin) / c);
        }
        var extent = 1L;
        for (var a = 0; a < 3; a++)
        {
            plan.RootCell[a] = plan.KeptMinCell[a];
            extent = Math.Max(extent, plan.KeptMaxCell[a] - plan.KeptMinCell[a] + 1);
        }
        var k = 0;
        while ((1L << k) < extent)
        {
            k++;
        }
        plan.CellLevel = k;
        plan.TaskLevel = Math.Min(k, SamplingBits);
        plan.RootSize = c * (1L << k);
        for (var a = 0; a < 3; a++)
        {
            plan.Root[a] = plan.RootCell[a] * c;
        }

        // Counts per node at the task level, and up from there.
        var d = plan.TaskLevel;
        var shift = k - d;
        var levels = new Dictionary<ulong, long>[d + 1];
        for (var l = 0; l <= d; l++)
        {
            levels[l] = new Dictionary<ulong, long>();
        }
        foreach (var (cellKey, n) in grid)
        {
            var (x, y, z) = Unpack(cellKey);
            if (!Kept(plan, x, y, z))
            {
                continue;
            }
            var path = Interleave((uint)((x - plan.RootCell[0]) >> shift), (uint)((y - plan.RootCell[1]) >> shift), (uint)((z - plan.RootCell[2]) >> shift));
            levels[d][path] = levels[d].GetValueOrDefault(path) + n;
        }
        for (var l = d - 1; l >= 0; l--)
        {
            foreach (var (path, n) in levels[l + 1])
            {
                levels[l][path >> 3] = levels[l].GetValueOrDefault(path >> 3) + n;
            }
        }
        // Tasks: top down, a node is one when it is small enough or at the task level.
        void Split(int level, ulong path)
        {
            var count = levels[level].GetValueOrDefault(path);
            if (count == 0)
            {
                return;
            }
            if (count <= options.TaskPoints || level == d)
            {
                plan.Tasks.Add(new TaskInfo { Index = plan.Tasks.Count, Level = level, Path = path, Count = count });
                return;
            }
            for (ulong octant = 0; octant < 8; octant++)
            {
                Split(level + 1, path << 3 | octant);
            }
        }
        Split(0, 0);
        plan.TaskAt = new int[1 << (3 * d)];
        Array.Fill(plan.TaskAt, -1);
        foreach (var task in plan.Tasks)
        {
            var span = 3 * (d - task.Level);
            var first = (long)(task.Path << span);
            var count = 1L << span;
            plan.TaskAt.AsSpan((int)first, (int)count).Fill(task.Index);
            // The task's cube in key units, per axis, to keep a point on a boundary inside it.
            var (px, py, pz) = Deinterleave(task.Path);
            var size = 1u << (KeyBits - task.Level);
            task.QMin[0] = px * size;
            task.QMin[1] = py * size;
            task.QMin[2] = pz * size;
            for (var a = 0; a < 3; a++)
            {
                task.QMax[a] = task.QMin[a] + size - 1;
            }
        }
    }

    private static bool Kept(Plan plan, long x, long y, long z) =>
        x >= plan.KeptMinCell[0] && x <= plan.KeptMaxCell[0]
        && y >= plan.KeptMinCell[1] && y <= plan.KeptMaxCell[1]
        && z >= plan.KeptMinCell[2] && z <= plan.KeptMaxCell[2];

    /// <summary>Pass B: every point of this round's tasks into its task's records.</summary>
    private static void Route(E57Reader reader, Plan plan, Rec* records, int round, Result result, IProgress<double> progress, CancellationToken cancel)
    {
        var inverse = 1 / plan.Cell;
        var shift = plan.CellLevel - plan.TaskLevel;
        var scale = (1 << KeyBits) / plan.RootSize;
        var tasks = plan.Tasks;
        var counting = round == 0;
        long outside = 0, overflow = 0;
        reader.ReadPoints(batch =>
        {
            for (var i = 0; i < batch.Count; i++)
            {
                double x = batch.X[i], y = batch.Y[i], z = batch.Z[i];
                long cx = (long)Math.Floor(x * inverse), cy = (long)Math.Floor(y * inverse), cz = (long)Math.Floor(z * inverse);
                if (!Kept(plan, cx, cy, cz))
                {
                    outside++;
                    continue;
                }
                var path = Interleave((uint)((cx - plan.RootCell[0]) >> shift), (uint)((cy - plan.RootCell[1]) >> shift), (uint)((cz - plan.RootCell[2]) >> shift));
                var index = plan.TaskAt[(int)path];
                if (index < 0)
                {
                    continue;
                }
                var task = tasks[index];
                if (task.Round != round)
                {
                    continue;
                }
                if (task.Fill >= task.Count)
                {
                    overflow++;
                    continue;
                }
                var qx = (uint)Math.Clamp((long)((x - plan.Root[0]) * scale), task.QMin[0], task.QMax[0]);
                var qy = (uint)Math.Clamp((long)((y - plan.Root[1]) * scale), task.QMin[1], task.QMax[1]);
                var qz = (uint)Math.Clamp((long)((z - plan.Root[2]) * scale), task.QMin[2], task.QMax[2]);
                records[task.Base + task.Fill++] = new Rec { Key = Interleave(qx, qy, qz), Data = Payload(batch, i) };
            }
        }, progress, cancel);
        if (counting)
        {
            result.Outside = outside;
        }
        result.Overflow += overflow;
    }

    private sealed class Progress : IProgress<double>
    {
        private readonly IProgress<Step>? _to;
        private readonly string _stage;
        private readonly double _from;
        private readonly double _span;
        public Progress(IProgress<Step>? to, string stage, double from, double span) => (_to, _stage, _from, _span) = (to, stage, from, span);
        public void Report(double value) => _to?.Report(new Step(_stage, _from + Math.Clamp(value, 0, 1) * _span));
    }

    /// <summary>The round's tasks, built on `threads` threads below normal priority.</summary>
    private static void BuildTasks(List<TaskInfo> round, Rec* records, Plan plan, Options options, SafeFileHandle handle, int bpp,
        List<CloudFile.Node> nodes, Dictionary<(int, ulong), List<Rec>> upper, Result result, int threads, IProgress<double> progress, CancellationToken cancel)
    {
        var queue = new Queue<TaskInfo>(round.OrderByDescending(t => t.Fill));
        var total = round.Sum(t => t.Fill);
        long done = 0;
        Exception? failure = null;
        var workers = new Thread[Math.Min(threads, round.Count)];
        for (var w = 0; w < workers.Length; w++)
        {
            workers[w] = new Thread(() =>
            {
                while (true)
                {
                    TaskInfo? task;
                    lock (queue)
                    {
                        if (failure is not null || cancel.IsCancellationRequested || !queue.TryDequeue(out task))
                        {
                            return;
                        }
                    }
                    try
                    {
                        BuildTask(task, records, plan, options, handle, bpp, nodes, upper, result);
                        progress.Report((double)Interlocked.Add(ref done, task.Fill) / Math.Max(1, total));
                    }
                    catch (Exception exception)
                    {
                        lock (queue)
                        {
                            failure ??= exception;
                        }
                    }
                }
            })
            {
                IsBackground = true,
                Priority = ThreadPriority.BelowNormal,
                Name = "point cloud build",
            };
            workers[w].Start();
        }
        foreach (var worker in workers)
        {
            worker.Join();
        }
        if (failure is not null)
        {
            throw new IOException("the point cloud could not be built: " + failure.Message, failure);
        }
        cancel.ThrowIfCancellationRequested();
    }

    /// <summary>One task: sorted, the levels above it sampled, then its own nodes, top down, written in its region of the file.</summary>
    private static void BuildTask(TaskInfo task, Rec* records, Plan plan, Options options, SafeFileHandle handle, int bpp,
        List<CloudFile.Node> nodes, Dictionary<(int, ulong), List<Rec>> upper, Result result)
    {
        var all = new Span<Rec>(records + task.Base, checked((int)task.Fill));
        all.Sort(new ByKey());
        var length = all.Length;
        var chosen = new Rec[Math.Max(16, Math.Min(length, 1 << 20))];
        // The levels above the task: their cells are inside it (it is at most SamplingBits levels down).
        for (var level = 0; level < task.Level && length > 0; level++)
        {
            var picked = Sample(all[..length], level, ref chosen, out length);
            var key = (level, task.Path >> (3 * (task.Level - level)));
            lock (upper)
            {
                if (!upper.TryGetValue(key, out var list))
                {
                    upper[key] = list = new List<Rec>();
                }
                list.AddRange(chosen.AsSpan(0, picked).ToArray());
            }
        }
        // Its own nodes, breadth first, so the children of a node are side by side in the file.
        var mine = new List<CloudFile.Node>();
        var offset = task.FileOffset;
        var queue = new Queue<(int Start, int Length, int Level, ulong Path)>();
        if (length > 0)
        {
            queue.Enqueue((0, length, task.Level, task.Path));
        }
        long duplicates = 0;
        while (queue.Count > 0)
        {
            var (start, count, level, path) = queue.Dequeue();
            var range = all.Slice(start, count);
            if (count <= options.Leaf || level >= options.MaxLevel)
            {
                var kept = range;
                if (level >= options.MaxLevel)
                {
                    // Identical keys (0.06 mm in a 128 m root) at the bottom: one of each.
                    var n = 0;
                    for (var i = 0; i < kept.Length; i++)
                    {
                        if (n == 0 || kept[i].Key != kept[n - 1].Key)
                        {
                            kept[n++] = kept[i];
                        }
                    }
                    duplicates += kept.Length - n;
                    kept = kept[..n];
                }
                WriteNode(handle, offset, kept, level, path, plan, bpp);
                mine.Add(new CloudFile.Node { Level = level, Path = path, Offset = offset, Count = kept.Length });
                offset += (long)kept.Length * bpp;
                continue;
            }
            var picked = Sample(range, level, ref chosen, out var left);
            WriteNode(handle, offset, chosen.AsSpan(0, picked), level, path, plan, bpp);
            mine.Add(new CloudFile.Node { Level = level, Path = path, Offset = offset, Count = picked });
            offset += (long)picked * bpp;
            // The rest, still sorted, split by the next level's octant.
            var shift = 63 - 3 * (level + 1);
            var at = 0;
            while (at < left)
            {
                var octant = (range[at].Key >> shift) & 7;
                var end = at + 1;
                while (end < left && ((range[end].Key >> shift) & 7) == octant)
                {
                    end++;
                }
                queue.Enqueue((start + at, end - at, level + 1, path << 3 | octant));
                at = end;
            }
        }
        if (offset > task.FileOffset + task.Count * bpp)
        {
            throw new InvalidOperationException("a task wrote past its region");
        }
        lock (nodes)
        {
            nodes.AddRange(mine);
            result.Duplicates += duplicates;
        }
    }

    /// <summary>
    /// One point per cell of the Sampling³ grid across a node at `level`: the
    /// middle one of each run of equal cell prefixes (the records are sorted). The
    /// chosen go to `chosen`, the rest stay at the front of `range`, in order.
    /// </summary>
    private static int Sample(Span<Rec> range, int level, ref Rec[] chosen, out int left)
    {
        var shift = 63 - 3 * (level + SamplingBits);
        var picked = 0;
        var kept = 0;
        var at = 0;
        while (at < range.Length)
        {
            var cell = range[at].Key >> shift;
            var end = at + 1;
            while (end < range.Length && (range[end].Key >> shift) == cell)
            {
                end++;
            }
            var middle = at + (end - at) / 2;
            if (picked == chosen.Length)
            {
                Array.Resize(ref chosen, chosen.Length * 2);
            }
            chosen[picked++] = range[middle];
            for (var i = at; i < end; i++)
            {
                if (i != middle)
                {
                    range[kept++] = range[i];
                }
            }
            at = end;
        }
        left = kept;
        return picked;
    }

    [ThreadStatic]
    private static byte[]? _nodeBuffer;

    /// <summary>A node's payload, quantised to its own cube, at `offset`.</summary>
    private static void WriteNode(SafeFileHandle handle, long offset, ReadOnlySpan<Rec> points, int level, ulong path, Plan plan, int bpp)
    {
        var bytes = points.Length * bpp;
        if (bytes == 0)
        {
            return;
        }
        var buffer = _nodeBuffer is { } held && held.Length >= bytes ? held : (_nodeBuffer = new byte[Math.Max(bytes, 1 << 20)]);
        var (px, py, pz) = Deinterleave(path);
        var size = KeyBits - level;
        uint x0 = px << size, y0 = py << size, z0 = pz << size;
        var colour = bpp == 12;
        var colours = points.Length * 8;
        for (var i = 0; i < points.Length; i++)
        {
            var (qx, qy, qz) = Deinterleave(points[i].Key);
            uint ux = qx - x0, uy = qy - y0, uz = qz - z0;
            if (level <= 5)
            {
                ux >>= 5 - level;
                uy >>= 5 - level;
                uz >>= 5 - level;
            }
            else
            {
                ux <<= level - 5;
                uy <<= level - 5;
                uz <<= level - 5;
            }
            var data = points[i].Data;
            var at = i * 8;
            BinaryPrimitives.WriteUInt16LittleEndian(buffer.AsSpan(at), (ushort)Math.Min(ux, 65535));
            BinaryPrimitives.WriteUInt16LittleEndian(buffer.AsSpan(at + 2), (ushort)Math.Min(uy, 65535));
            BinaryPrimitives.WriteUInt16LittleEndian(buffer.AsSpan(at + 4), (ushort)Math.Min(uz, 65535));
            BinaryPrimitives.WriteUInt16LittleEndian(buffer.AsSpan(at + 6), (ushort)(data & 0xFFFF));
            if (colour)
            {
                var c = colours + i * 4;
                buffer[c] = (byte)(data >> 16);
                buffer[c + 1] = (byte)(data >> 24);
                buffer[c + 2] = (byte)(data >> 32);
                buffer[c + 3] = (data & (1UL << 40)) != 0 ? (byte)255 : (byte)0;
            }
        }
        RandomAccess.Write(handle, buffer.AsSpan(0, bytes), offset);
    }

    private static CloudFile.Header MakeHeader(Plan plan, uint flags, List<CloudFile.Node> nodes, long hierarchyOffset, long hierarchyBytes, long source, Result result)
    {
        long points = 0;
        var maxLevel = 0;
        foreach (var node in nodes)
        {
            points += node.Count;
            maxLevel = Math.Max(maxLevel, node.Level);
        }
        return new CloudFile.Header
        {
            Flags = flags,
            Points = points,
            Nodes = nodes.Count,
            Root = plan.Root,
            RootSize = plan.RootSize,
            BoundsMin = plan.BoundsMin,
            BoundsMax = plan.BoundsMax,
            FitMin = plan.FitMin,
            FitMax = plan.FitMax,
            HierarchyOffset = hierarchyOffset,
            HierarchyBytes = hierarchyBytes,
            IntensityLow = plan.IntensityLow,
            IntensityHigh = plan.IntensityHigh,
            SourcePoints = source,
            Skipped = source - points,
            MaxLevel = maxLevel,
        };
    }

    /// <summary>The sample as a cloud of its own: one task of everything, built the same way, flagged as a preview.</summary>
    private static void WritePreview(Plan plan, List<(double X, double Y, double Z, ulong Data)> sample, string path, Options options, uint flags, long source)
    {
        var scale = (1 << KeyBits) / plan.RootSize;
        var records = (Rec*)NativeMemory.Alloc((nuint)sample.Count, (nuint)sizeof(Rec));
        try
        {
            var n = 0;
            foreach (var (x, y, z, data) in sample)
            {
                long cx = (long)Math.Floor(x / plan.Cell), cy = (long)Math.Floor(y / plan.Cell), cz = (long)Math.Floor(z / plan.Cell);
                if (!Kept(plan, cx, cy, cz))
                {
                    continue;
                }
                var max = (1L << KeyBits) - 1;
                records[n++] = new Rec
                {
                    Key = Interleave((uint)Math.Clamp((long)((x - plan.Root[0]) * scale), 0, max),
                        (uint)Math.Clamp((long)((y - plan.Root[1]) * scale), 0, max),
                        (uint)Math.Clamp((long)((z - plan.Root[2]) * scale), 0, max)),
                    Data = data,
                };
            }
            var task = new TaskInfo { Level = 0, Path = 0, Count = n, Fill = n, FileOffset = CloudFile.HeaderBytes };
            var bpp = CloudFile.BytesPerPoint(flags);
            var nodes = new List<CloudFile.Node>();
            var part = path + ".part";
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(path))!);
            using (var handle = File.OpenHandle(part, FileMode.Create, FileAccess.ReadWrite, FileShare.None))
            {
                var ignored = new Result();
                // Leaves as small as a real file's: the preview's spacing is then about the sample's.
                BuildTask(task, records, plan, options, handle, bpp, nodes, new Dictionary<(int, ulong), List<Rec>>(), ignored);
                var hierarchyOffset = CloudFile.HeaderBytes + (long)n * bpp;
                var hierarchy = CloudFile.WriteHierarchy(nodes);
                RandomAccess.Write(handle, hierarchy, hierarchyOffset);
                var header = MakeHeader(plan, flags | CloudFile.FlagPreview, nodes, hierarchyOffset, hierarchy.Length, source, ignored);
                RandomAccess.Write(handle, CloudFile.WriteHeader(header), 0);
                RandomAccess.SetLength(handle, hierarchyOffset + hierarchy.Length);
            }
            File.Move(part, path, overwrite: true);
        }
        finally
        {
            NativeMemory.Free(records);
        }
    }
}
