using System.Diagnostics;
using System.Text.Json;
using Modellvisaren.Services.Drawings;

if (args.Length >= 1 && args[0] == "scan")
{
    foreach (var file in args.Skip(1))
    {
        var watch = Stopwatch.StartNew();
        try
        {
            var (json, s) = DrawingReader.Read(file);
            Console.WriteLine($"{Path.GetFileName(file)}: {watch.ElapsedMilliseconds} ms, {json.Length / 1024} KB, units {s.Units}{(s.Unitless ? " (unitless)" : "")}, "
                + $"{s.Entities} entities, {s.Segments} segments, {s.Texts} texts, {s.Fills} fills, limited {s.Limited}");
            Console.WriteLine($"   min {string.Join(", ", s.Min.Select(v => v.ToString("F3")))}   max {string.Join(", ", s.Max.Select(v => v.ToString("F3")))}");
            if (s.Skipped.Count > 0)
            {
                Console.WriteLine("   skipped: " + string.Join(", ", s.Skipped.Select(p => $"{p.Key} {p.Value}")));
            }
            foreach (var error in s.Errors)
            {
                Console.WriteLine("   error: " + error);
            }
        }
        catch (Exception exception)
        {
            Console.WriteLine($"{Path.GetFileName(file)}: FAILED {exception.GetType().Name}: {exception.Message}");
        }
    }
    return 0;
}
if (args.Length >= 3 && args[0] == "json")
{
    var (json, _) = DrawingReader.Read(args[1]);
    File.WriteAllBytes(args[2], json);
    Console.WriteLine($"wrote {args[2]} ({json.Length} bytes)");
    return 0;
}
return Checks.Run();
