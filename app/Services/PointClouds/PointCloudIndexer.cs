using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace Modellvisaren.Services.PointClouds;

/// <summary>
/// Builds the octree of each E57 that is opened and not yet in the cache, one at
/// a time, the smallest first, on a thread of its own below normal priority.
///
/// The app's, not a page's: a language change replaces the page and its viewer,
/// and a 7 GB scan that has been reading for a minute must not start over. The
/// new page asks for the same file and is handed the job that is running.
///
/// A job tells (<see cref="Changed"/>, on the build thread) when its preview is
/// ready, how far it has come and when it is done or has failed.
/// </summary>
public static class PointCloudIndexer
{
    public enum State
    {
        Queued,
        Reading,
        Building,
        Done,
        Failed,
        Cancelled,
    }

    public sealed class Job
    {
        public required string Path { get; init; }
        public required string Key { get; init; }
        public long Size { get; init; }
        public State State { get; internal set; }
        public double Share { get; internal set; }
        public string? Preview { get; internal set; }
        public string? Result { get; internal set; }
        public string? Error { get; internal set; }
        public string Summary { get; internal set; } = string.Empty;
        internal CancellationTokenSource Cancel { get; } = new();
        public bool Finished => State is State.Done or State.Failed or State.Cancelled;
    }

    private static readonly List<Job> Jobs = new();
    private static Thread? _worker;
    private static readonly AutoResetEvent Wake = new(false);

    /// <summary>A job changed: its state, share, preview or result. Raised on the build thread.</summary>
    public static event Action<Job>? Changed;

    /// <summary>The job for `e57`: the one queued or running, or a new one. Null when the file cannot be keyed.</summary>
    public static Job? Request(string e57)
    {
        var key = PointCloudCache.KeyFor(e57);
        if (key is null)
        {
            return null;
        }
        lock (Jobs)
        {
            var known = Jobs.Find(job => job.Key == key && !job.Finished);
            if (known is not null)
            {
                return known;
            }
            var job = new Job { Path = e57, Key = key, Size = new FileInfo(e57).Length };
            Jobs.Add(job);
            if (_worker is null)
            {
                PointCloudCache.Tidy();
                _worker = new Thread(Work) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "point cloud indexer" };
                _worker.Start();
            }
        }
        Wake.Set();
        return null ?? Find(key);
    }

    private static Job? Find(string key)
    {
        lock (Jobs)
        {
            return Jobs.Find(job => job.Key == key && !job.Finished);
        }
    }

    /// <summary>The keys being built or waiting: their files are not to be deleted.</summary>
    public static IReadOnlyList<string> Busy()
    {
        lock (Jobs)
        {
            return Jobs.Where(job => !job.Finished).Select(job => job.Key).ToList();
        }
    }

    /// <summary>Stops every job, the running one at its next check.</summary>
    public static void CancelAll()
    {
        lock (Jobs)
        {
            foreach (var job in Jobs.Where(job => !job.Finished))
            {
                job.Cancel.Cancel();
                if (job.State == State.Queued)
                {
                    job.State = State.Cancelled;
                }
            }
        }
        Wake.Set();
    }

    private static void Work()
    {
        while (true)
        {
            Job? next;
            lock (Jobs)
            {
                Jobs.RemoveAll(job => job.Finished);
                next = Jobs.Where(job => job.State == State.Queued).OrderBy(job => job.Size).FirstOrDefault();
            }
            if (next is null)
            {
                Wake.WaitOne(TimeSpan.FromSeconds(30));
                continue;
            }
            Run(next);
        }
    }

    private static void Run(Job job)
    {
        var started = DateTime.Now;
        try
        {
            if (job.Cancel.IsCancellationRequested)
            {
                throw new OperationCanceledException();
            }
            if (PointCloudCache.Find(job.Key) is { } cached)
            {
                // Built meanwhile (a second page asked first).
                job.Result = cached;
                job.State = State.Done;
                Raise(job);
                return;
            }
            long records;
            using (var probe = new E57Reader(job.Path))
            {
                records = probe.RecordCount;
            }
            if (!PointCloudCache.MakeRoom(records * 13 + 64 * 1024 * 1024, job.Key))
            {
                throw new IOException(Lang.T(
                    $"det finns inte plats för punktmolnet på disken (det behöver omkring {records * 13 / 1e9:0.0} GB)",
                    $"there is no room on the disk for the point cloud (it needs about {records * 13 / 1e9:0.0} GB)"));
            }
            job.State = State.Reading;
            Raise(job);
            var lastReport = DateTime.MinValue;
            var progress = new Reporter(step =>
            {
                job.State = step.Stage == "reading" ? State.Reading : State.Building;
                job.Share = step.Share;
                if ((DateTime.UtcNow - lastReport).TotalMilliseconds > 250)
                {
                    lastReport = DateTime.UtcNow;
                    Raise(job);
                }
            });
            var preview = PointCloudCache.PreviewOf(job.Key);
            var result = OctreeBuilder.Build(job.Path, PointCloudCache.FileOf(job.Key), preview, new OctreeBuilder.Options(), progress, ready =>
            {
                job.Preview = ready;
                Raise(job);
            }, job.Cancel.Token);
            job.Summary = result.Summary;
            job.Result = PointCloudCache.FileOf(job.Key);
            job.State = State.Done;
            job.Share = 1;
            DiagnosticLog.Write("punktmoln: byggt", null, new[]
            {
                $"file    : {job.Path}",
                $"seconds : {(DateTime.Now - started).TotalSeconds:0}",
                $"result  : {result.Summary}",
            });
            Raise(job);
        }
        catch (OperationCanceledException)
        {
            job.State = State.Cancelled;
            Raise(job);
        }
        catch (Exception exception)
        {
            job.Error = exception.Message;
            job.State = State.Failed;
            DiagnosticLog.Write("punktmoln: kunde inte byggas", exception, new[] { $"file    : {job.Path}" });
            Raise(job);
        }
        finally
        {
            // The preview has served its turn once the cloud is built, or the build is given up.
            try
            {
                var preview = PointCloudCache.PreviewOf(job.Key);
                if (File.Exists(preview) && job.State != State.Done)
                {
                    File.Delete(preview);
                }
            }
            catch (Exception)
            {
                // Still served to a page: tidied up with the cache.
            }
        }
    }

    private static void Raise(Job job)
    {
        try
        {
            Changed?.Invoke(job);
        }
        catch (Exception exception)
        {
            DiagnosticLog.Write("punktmoln: lyssnare", exception);
        }
    }

    private sealed class Reporter : IProgress<OctreeBuilder.Step>
    {
        private readonly Action<OctreeBuilder.Step> _report;
        public Reporter(Action<OctreeBuilder.Step> report) => _report = report;
        public void Report(OctreeBuilder.Step value) => _report(value);
    }
}
