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

        // Text as CAD writes it: an MTEXT whose colour and height are only in its inline format, a TEXT with a width factor.
        var labels = new CadDocument();
        labels.Header.InsUnits = ACadSharp.Types.Units.UnitsType.Millimeters;
        labels.Entities.Add(new MText { InsertPoint = new XYZ(0, 0, 0), Height = 2.5, Value = @"{\fISOCPEUR|b0|i0|c0|p34;\C3;\H2x;KB1-P2}", Color = new Color(1) });
        labels.Entities.Add(new TextEntity { InsertPoint = new XYZ(0, 10, 0), Height = 2.5, Value = "AV17", WidthFactor = 0.7 });
        var labelPath = Path.Combine(Path.GetTempPath(), $"drawingcheck-{Guid.NewGuid():N}.dxf");
        try
        {
            using (var writer = new DxfWriter(labelPath, labels, false))
            {
                writer.Write();
            }
            var (json, _) = DrawingReader.Read(labelPath);
            using var parsed = System.Text.Json.JsonDocument.Parse(json);
            var texts = parsed.RootElement.GetProperty("annotations").EnumerateArray()
                .SelectMany(a => a.GetProperty("texts").EnumerateArray()).ToList();
            var mtext = texts.FirstOrDefault(t => t.GetProperty("text").GetString() == "KB1-P2");
            var text = texts.FirstOrDefault(t => t.GetProperty("text").GetString() == "AV17");
            Check(mtext.ValueKind == System.Text.Json.JsonValueKind.Object, $"MTEXT plain text without its codes: {string.Join(" | ", texts.Select(t => t.GetProperty("text").GetString()))}");
            if (mtext.ValueKind == System.Text.Json.JsonValueKind.Object)
            {
                var colour = string.Join(",", mtext.GetProperty("colour").EnumerateArray().Select(v => v.GetDouble()));
                Check(colour == "0,1,0", $"MTEXT inline \\C3 is green, not the entity's red: {colour}");
                Check(Math.Abs(mtext.GetProperty("height").GetDouble() - 0.005) < 1e-9, $"MTEXT inline \\H2x doubles the height: {mtext.GetProperty("height").GetDouble()}");
            }
            if (text.ValueKind == System.Text.Json.JsonValueKind.Object)
            {
                var m = text.GetProperty("matrix").EnumerateArray().Select(v => v.GetDouble()).ToArray();
                Check(Math.Abs(Math.Sqrt(m[0] * m[0] + m[1] * m[1]) - 0.7) < 1e-6 && Math.Abs(Math.Sqrt(m[4] * m[4] + m[5] * m[5]) - 1) < 1e-6,
                    $"TEXT width factor 0.7 narrows the label: x {m[0]}, y {m[5]}");
            }
            else
            {
                Check(false, "TEXT AV17 read");
            }
        }
        finally
        {
            File.Delete(labelPath);
        }
        Console.WriteLine(failures == 0 ? "all checks passed" : $"{failures} check(s) failed");
        return failures == 0 ? 0 : 1;
    }
}
