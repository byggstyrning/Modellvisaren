using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;
using CSMath;
using Modellvisaren.Services.Drawings;

/// <summary>A drawing written here with ACadSharp, read back by the app's reader: units, extent, what is drawn.</summary>
static class Checks
{
    public static int Run()
    {
        var failures = 0;
        void Check(bool ok, string what)
        {
            Console.WriteLine($"{(ok ? "ok  " : "FAIL")} {what}");
            failures += ok ? 0 : 1;
        }

        var document = new CadDocument();
        document.Header.InsUnits = ACadSharp.Types.Units.UnitsType.Millimeters;
        document.Entities.Add(new Line { StartPoint = new XYZ(154000000, 6579000000, 0), EndPoint = new XYZ(154010000, 6579000000, 0) });
        document.Entities.Add(new Circle { Center = new XYZ(154005000, 6579005000, 0), Radius = 1000 });
        document.Entities.Add(new TextEntity { InsertPoint = new XYZ(154000000, 6579010000, 0), Height = 250, Value = "Rum 101" });
        var path = Path.Combine(Path.GetTempPath(), $"drawingcheck-{Guid.NewGuid():N}.dxf");
        try
        {
            using (var writer = new DxfWriter(path, document, false))
            {
                writer.Write();
            }
            var (json, summary) = DrawingReader.Read(path);
            Check(summary.Units == "Millimeters" && !summary.Unitless, $"units: {summary.Units}");
            Check(summary.Entities == 3, $"entities drawn: {summary.Entities}");
            Check(summary.Texts == 1, $"texts: {summary.Texts}");
            Check(Math.Abs(summary.Min[0] - 154000) < 1e-6 && Math.Abs(summary.Max[0] - 154010) < 1e-6, $"x in metres: {summary.Min[0]}..{summary.Max[0]}");
            Check(Math.Abs(summary.Min[1] - 6579000) < 1e-6 && Math.Abs(summary.Max[1] - 6579010) < 1e-6, $"y in metres: {summary.Min[1]}..{summary.Max[1]}");
            Check(summary.Segments == 1 + 72, $"segments: {summary.Segments}");
            Check(System.Text.Encoding.UTF8.GetString(json).Contains("\"origin\":[154005,6579005,0]"), "origin on whole metres at the middle");
        }
        finally
        {
            File.Delete(path);
        }
        Console.WriteLine(failures == 0 ? "all checks passed" : $"{failures} check(s) failed");
        return failures == 0 ? 0 : 1;
    }
}
