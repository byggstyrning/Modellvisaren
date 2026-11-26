using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Buffers;
using System.Text;
using System.Text.Json;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.Tables;
using ACadSharp.Types.Units;
using CSMath;

namespace Modellvisaren.Services.Drawings;

/// <summary>
/// Reads a DWG or DXF (ACadSharp, MIT) and gives back its MODEL SPACE as the
/// viewer draws an IfcAnnotation (viewer/src/annotation-view.js): per entity its
/// lines, by style (colour, width), its texts as flat labels and its solid fills.
/// The page draws it beside the models (viewer/src/drawings.js).
///
/// The frame of the data: the drawing's own world coordinates (WCS), in METRES,
/// Z up, less `origin` (so the page's 32-bit floats keep their precision on
/// SWEREF numbers), which the JSON gives in full. The drawing unit is $INSUNITS;
/// a unitless drawing is taken to be in millimetres, and the data says so.
///
/// Drawn as AutoCAD draws model space: blocks inserted (nested, arrays, their
/// attributes), dimensions by their own block, layers that are off or frozen
/// left out, colours ByLayer/ByBlock resolved (ACI 7 is black: the page turns it
/// light on the dark theme), lineweights kept in the styles (a 0.25 mm pen is 0.025 m,
/// as at 1:100; the page draws hairlines) and line types dashed. Read: LINE, ARC, CIRCLE, ELLIPSE,
/// LWPOLYLINE, POLYLINE (2D and 3D), SPLINE, TEXT, MTEXT, ATTRIB, INSERT,
/// DIMENSION, LEADER, HATCH (solid fill, and the pattern's lines), SOLID and
/// 3DFACE. Anything else is counted in `skipped`, not guessed at.
/// </summary>
public static class DrawingReader
{
    public static bool Handles(string path) =>
        path.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".dxf", StringComparison.OrdinalIgnoreCase);

    /// <summary>At most this many line segments in one drawing; past it entities are left out and counted.</summary>
    public const int MaxSegments = 6_000_000;
    /// <summary>A line type that would cut one curve into more dashes than this is drawn continuous.</summary>
    private const int MaxDashes = 2_000;
    private const int MaxDepth = 16;

    public sealed class Summary
    {
        public required string Units { get; init; }
        public required bool Unitless { get; init; }
        public required int Entities { get; init; }
        public required long Segments { get; init; }
        public required int Texts { get; init; }
        public required int Fills { get; init; }
        public required Dictionary<string, int> Skipped { get; init; }
        public required int Limited { get; init; }
        public required double[] Min { get; init; }
        public required double[] Max { get; init; }
        /// <summary>The first entities that could not be drawn, and why (for the diagnostic log).</summary>
        public required List<string> Errors { get; init; }
    }

    /// <summary>Reads `path` and writes the drawing's JSON; the summary says what was in it.</summary>
    public static (byte[] Json, Summary Summary) Read(string path, CancellationToken cancel = default)
    {
        CadDocument document;
        using (var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            document = path.EndsWith(".dxf", StringComparison.OrdinalIgnoreCase)
                ? DxfReader.Read(stream, (_, _) => { })
                : DwgReader.Read(stream, (_, _) => { });
        }
        cancel.ThrowIfCancellationRequested();
        var walker = new Walker(document, cancel);
        walker.Run();
        return walker.Write(Path.GetFileName(path));
    }

    // ------------------------------------------------------------------ affine

    /// <summary>A 3x4 affine map, row major: x' = m0 x + m1 y + m2 z + m3, and so on.</summary>
    private readonly struct Affine
    {
        public readonly double M0, M1, M2, M3, M4, M5, M6, M7, M8, M9, M10, M11;

        public Affine(double m0, double m1, double m2, double m3, double m4, double m5, double m6, double m7,
            double m8, double m9, double m10, double m11)
        {
            M0 = m0; M1 = m1; M2 = m2; M3 = m3; M4 = m4; M5 = m5; M6 = m6; M7 = m7; M8 = m8; M9 = m9; M10 = m10; M11 = m11;
        }

        public static readonly Affine Identity = new(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);

        public static Affine Translation(double x, double y, double z) => new(1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z);
        public static Affine Scale(double x, double y, double z) => new(x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0);
        public static Affine RotationZ(double a)
        {
            var (s, c) = Math.SinCos(a);
            return new(c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0);
        }

        /// <summary>The object coordinate system of `normal` (the DXF arbitrary axis algorithm), to the WCS.</summary>
        public static Affine Ocs(XYZ normal)
        {
            var n = Normalise(normal.X, normal.Y, normal.Z);
            if (n.Z > 1 - 1e-12)
            {
                return Identity;
            }
            (double X, double Y, double Z) ax = Math.Abs(n.X) < 1.0 / 64 && Math.Abs(n.Y) < 1.0 / 64
                ? Cross((0, 1, 0), n)
                : Cross((0, 0, 1), n);
            ax = Normalise(ax.X, ax.Y, ax.Z);
            var ay = Normalise(Cross(n, ax).X, Cross(n, ax).Y, Cross(n, ax).Z);
            return new(ax.X, ay.X, n.X, 0, ax.Y, ay.Y, n.Y, 0, ax.Z, ay.Z, n.Z, 0);
        }

        public static Affine operator *(Affine a, Affine b) => new(
            a.M0 * b.M0 + a.M1 * b.M4 + a.M2 * b.M8,
            a.M0 * b.M1 + a.M1 * b.M5 + a.M2 * b.M9,
            a.M0 * b.M2 + a.M1 * b.M6 + a.M2 * b.M10,
            a.M0 * b.M3 + a.M1 * b.M7 + a.M2 * b.M11 + a.M3,
            a.M4 * b.M0 + a.M5 * b.M4 + a.M6 * b.M8,
            a.M4 * b.M1 + a.M5 * b.M5 + a.M6 * b.M9,
            a.M4 * b.M2 + a.M5 * b.M6 + a.M6 * b.M10,
            a.M4 * b.M3 + a.M5 * b.M7 + a.M6 * b.M11 + a.M7,
            a.M8 * b.M0 + a.M9 * b.M4 + a.M10 * b.M8,
            a.M8 * b.M1 + a.M9 * b.M5 + a.M10 * b.M9,
            a.M8 * b.M2 + a.M9 * b.M6 + a.M10 * b.M10,
            a.M8 * b.M3 + a.M9 * b.M7 + a.M10 * b.M11 + a.M11);

        public (double X, double Y, double Z) Point(double x, double y, double z) =>
            (M0 * x + M1 * y + M2 * z + M3, M4 * x + M5 * y + M6 * z + M7, M8 * x + M9 * y + M10 * z + M11);

        public (double X, double Y, double Z) Vector(double x, double y, double z) =>
            (M0 * x + M1 * y + M2 * z, M4 * x + M5 * y + M6 * z, M8 * x + M9 * y + M10 * z);
    }

    private static (double X, double Y, double Z) Cross((double X, double Y, double Z) a, (double X, double Y, double Z) b) =>
        (a.Y * b.Z - a.Z * b.Y, a.Z * b.X - a.X * b.Z, a.X * b.Y - a.Y * b.X);

    private static (double X, double Y, double Z) Normalise(double x, double y, double z)
    {
        var length = Math.Sqrt(x * x + y * y + z * z);
        return length < 1e-300 ? (0, 0, 1) : (x / length, y / length, z / length);
    }

    private static double Length((double X, double Y, double Z) v) => Math.Sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z);

    // ------------------------------------------------------------------ the walk

    /// <summary>What an entity inherits from the INSERT it is drawn through.</summary>
    private readonly record struct Context(Affine M, Layer? Layer, (byte R, byte G, byte B) Colour, int Weight, LineType? LineType, double TypeScale, int Depth);

    private sealed class Annotation
    {
        public required int Id { get; init; }
        public required string Handle { get; init; }
        public required string Type { get; init; }
        public required string Layer { get; init; }
        public string? Block { get; init; }
        public string? Text { get; set; }
        public readonly Dictionary<int, List<double>> Strokes = new();
        public readonly List<TextOut> Texts = new();
        public readonly List<FillOut> Fills = new();
        public bool Empty => Strokes.Count == 0 && Texts.Count == 0 && Fills.Count == 0;
    }

    private sealed record TextOut(string Text, double[] Matrix, double Height, string Align, (byte R, byte G, byte B) Colour, string? Font);

    /// <summary>A fill: its rings in the plane of `Matrix` (to world metres, before the origin is taken off).</summary>
    private sealed record FillOut(Affine Matrix, List<double[]> Rings, (byte R, byte G, byte B) Colour);

    private sealed class Walker
    {
        private readonly CadDocument _document;
        private readonly CancellationToken _cancel;
        private readonly double _unit;
        private readonly bool _unitless;
        private readonly string _unitName;
        private readonly double _typeScale;
        private readonly List<Annotation> _annotations = new();
        private readonly Dictionary<((byte, byte, byte), int), int> _styleIndex = new();
        private readonly List<((byte R, byte G, byte B) Colour, double Width)> _styles = new();
        private readonly Dictionary<string, int> _skipped = new(StringComparer.Ordinal);
        private readonly Dictionary<string, int> _layerCounts = new(StringComparer.Ordinal);
        private readonly List<string> _errors = new();
        private Annotation _current = null!;
        private long _segments;
        private int _limited;
        private double _minX = double.PositiveInfinity, _minY = double.PositiveInfinity, _minZ = double.PositiveInfinity;
        private double _maxX = double.NegativeInfinity, _maxY = double.NegativeInfinity, _maxZ = double.NegativeInfinity;

        public Walker(CadDocument document, CancellationToken cancel)
        {
            _document = document;
            _cancel = cancel;
            var units = document.Header.InsUnits;
            _unitless = units == UnitsType.Unitless;
            _unit = _unitless ? 0.001 : MetresPer(units);
            _unitName = _unitless ? "Millimeters" : units.ToString();
            _typeScale = document.Header.LineTypeScale > 0 ? document.Header.LineTypeScale : 1;
        }

        private static double MetresPer(UnitsType units) => units switch
        {
            UnitsType.Inches => 0.0254,
            UnitsType.Feet => 0.3048,
            UnitsType.Miles => 1609.344,
            UnitsType.Millimeters => 0.001,
            UnitsType.Centimeters => 0.01,
            UnitsType.Meters => 1,
            UnitsType.Kilometers => 1000,
            UnitsType.Microinches => 0.0254e-6,
            UnitsType.Mils => 0.0254e-3,
            UnitsType.Yards => 0.9144,
            UnitsType.Angstroms => 1e-10,
            UnitsType.Nanometers => 1e-9,
            UnitsType.Microns => 1e-6,
            UnitsType.Decimeters => 0.1,
            UnitsType.Decameters => 10,
            UnitsType.Hectometers => 100,
            UnitsType.Gigameters => 1e9,
            UnitsType.USSurveyFeet => 1200.0 / 3937,
            UnitsType.USSurveyInches => 100.0 / 3937,
            UnitsType.USSurveyYards => 3600.0 / 3937,
            UnitsType.USSurveyMiles => 6336000.0 / 3937,
            _ => 0.001,
        };

        public void Run()
        {
            var top = new Context(Affine.Identity, null, (0, 0, 0), 0, null, 1, 0);
            var id = 0;
            foreach (var entity in _document.ModelSpace.Entities)
            {
                _cancel.ThrowIfCancellationRequested();
                if (_segments >= MaxSegments)
                {
                    _limited++;
                    continue;
                }
                var layer = entity.Layer;
                _current = new Annotation
                {
                    Id = ++id,
                    Handle = entity.Handle.ToString("X"),
                    Type = entity.ObjectName,
                    Layer = layer?.Name ?? "0",
                    Block = entity is Insert insert ? insert.Block?.Name : null,
                };
                try
                {
                    Draw(entity, top);
                }
                catch (Exception exception) when (exception is not OperationCanceledException)
                {
                    // One entity ACadSharp gives in a shape not met before is one entity left out, not the drawing.
                    Skip($"{entity.ObjectName} (fel)");
                    if (_errors.Count < 20)
                    {
                        _errors.Add($"{entity.ObjectName} {entity.Handle:X}: {exception.GetType().Name}: {exception.Message}");
                    }
                }
                if (!_current.Empty)
                {
                    _annotations.Add(_current);
                    _layerCounts[_current.Layer] = _layerCounts.GetValueOrDefault(_current.Layer) + 1;
                }
            }
        }

        private void Skip(string what) => _skipped[what] = _skipped.GetValueOrDefault(what) + 1;

        // -------------------------------------------------------- properties

        private static bool Hidden(Layer? layer) => layer is not null && (!layer.IsOn || layer.Flags.HasFlag(LayerFlags.Frozen));

        /// <summary>The layer ByLayer means for `entity`: its own, or the INSERT's when it lies on layer 0 in a block.</summary>
        private static Layer? LayerOf(Entity entity, Context context) =>
            entity.Layer is { } own && !(own.Name == "0" && context.Layer is not null) ? own : context.Layer ?? entity.Layer;

        private static (byte R, byte G, byte B) Rgb(Color colour)
        {
            if (colour.IsTrueColor)
            {
                return (colour.R, colour.G, colour.B);
            }
            var index = Math.Abs(colour.Index);
            if (index is 7 or 0 or 256 or 257 || index > 255)
            {
                // ACI 7 is "white on screen, black on paper": black here, light on the dark theme (annotation-view inkOf).
                return (0, 0, 0);
            }
            var rgb = Color.GetIndexRGB((byte)index);
            return (rgb[0], rgb[1], rgb[2]);
        }

        private static (byte R, byte G, byte B) ColourOf(Entity entity, Layer? layer, Context context) =>
            entity.Color.IsByBlock ? context.Colour
            : entity.Color.IsByLayer ? (layer is null ? ((byte)0, (byte)0, (byte)0) : Rgb(layer.Color))
            : Rgb(entity.Color);

        /// <summary>The lineweight in hundredths of a millimetre; 0 when it is the default.</summary>
        private static int WeightOf(Entity entity, Layer? layer, Context context)
        {
            var weight = entity.LineWeight;
            if (weight == LineWeightType.ByBlock)
            {
                return context.Weight;
            }
            if (weight == LineWeightType.ByLayer)
            {
                weight = layer?.LineWeight ?? LineWeightType.Default;
            }
            var value = (int)weight;
            return value > 0 && value <= 211 ? value : 0;
        }

        private static LineType? LineTypeOf(Entity entity, Layer? layer, Context context)
        {
            var type = entity.LineType;
            var name = type?.Name ?? "ByLayer";
            if (name.Equals("ByBlock", StringComparison.OrdinalIgnoreCase))
            {
                return context.LineType;
            }
            if (name.Equals("ByLayer", StringComparison.OrdinalIgnoreCase))
            {
                type = layer?.LineType;
            }
            return type is null || type.Name.Equals("Continuous", StringComparison.OrdinalIgnoreCase) ? null : type;
        }

        private int StyleOf((byte, byte, byte) colour, int weight)
        {
            if (!_styleIndex.TryGetValue((colour, weight), out var index))
            {
                index = _styles.Count;
                _styles.Add((colour, weight / 1000.0));
                _styleIndex[(colour, weight)] = index;
            }
            return index;
        }

        // ----------------------------------------------------------- drawing

        private void Draw(Entity entity, Context context)
        {
            if (entity.IsInvisible)
            {
                return;
            }
            var layer = LayerOf(entity, context);
            if (Hidden(entity.Layer) || Hidden(layer))
            {
                return;
            }
            var colour = ColourOf(entity, layer, context);
            var weight = WeightOf(entity, layer, context);
            var lineType = LineTypeOf(entity, layer, context);
            var typeScale = _typeScale * (entity.LineTypeScale > 0 ? entity.LineTypeScale : 1) * context.TypeScale;
            var style = StyleOf(colour, weight);
            void Curve(Affine local, IReadOnlyList<(double X, double Y, double Z)> points, bool closed = false) =>
                Polyline(context.M, local, points, closed, style, lineType, typeScale);

            switch (entity)
            {
                case Line line:
                    Curve(Affine.Identity, new[] { Xyz(line.StartPoint), Xyz(line.EndPoint) });
                    break;
                case Arc arc:
                    Curve(Affine.Ocs(arc.Normal), ArcPoints(arc.Center.X, arc.Center.Y, arc.Center.Z, arc.Radius, arc.StartAngle, Sweep(arc.StartAngle, arc.EndAngle)));
                    break;
                case Circle circle:
                    Curve(Affine.Ocs(circle.Normal), ArcPoints(circle.Center.X, circle.Center.Y, circle.Center.Z, circle.Radius, 0, Math.Tau), true);
                    break;
                case Ellipse ellipse:
                    Curve(Affine.Identity, EllipsePoints(ellipse));
                    break;
                case LwPolyline lw:
                    Curve(Affine.Ocs(lw.Normal), Bulged(lw.Vertices.Select(v => (v.Location.X, v.Location.Y, lw.Elevation, v.Bulge)).ToList(), lw.IsClosed), lw.IsClosed);
                    break;
                case Polyline2D p2:
                    Curve(Affine.Ocs(p2.Normal), Bulged(p2.Vertices.Where(v => !v.Flags.HasFlag(VertexFlags.SplineFrameControlPoint))
                        .Select(v => (v.Location.X, v.Location.Y, p2.Elevation, v.Bulge)).ToList(), p2.IsClosed), p2.IsClosed);
                    break;
                case Polyline3D p3:
                    Curve(Affine.Identity, p3.Vertices.Where(v => !v.Flags.HasFlag(VertexFlags.SplineFrameControlPoint)).Select(v => Xyz(v.Location)).ToList(), p3.IsClosed);
                    break;
                case Spline spline:
                    Curve(Affine.Identity, SplinePoints(spline), spline.IsClosed);
                    break;
                case Leader leader:
                    Curve(Affine.Identity, leader.Vertices.Select(Xyz).ToList());
                    break;
                case Solid solid:
                    SolidFill(context.M * Affine.Ocs(solid.Normal), new[] { solid.FirstCorner, solid.SecondCorner, solid.FourthCorner, solid.ThirdCorner }, colour);
                    break;
                case Face3D face:
                    Curve(Affine.Identity, new[] { Xyz(face.FirstCorner), Xyz(face.SecondCorner), Xyz(face.ThirdCorner), Xyz(face.FourthCorner) }, true);
                    break;
                case MText mtext:
                    MTextOut(mtext, context.M, colour);
                    break;
                case AttributeEntity attribute:
                    if (!attribute.Flags.HasFlag(AttributeFlags.Hidden))
                    {
                        TextOutOf(attribute, context.M, colour);
                    }
                    break;
                case AttributeDefinition:
                    // Shown in a block's definition only; an INSERT shows its ATTRIBs.
                    break;
                case TextEntity text:
                    TextOutOf(text, context.M, colour);
                    break;
                case Insert insert:
                    InsertOut(insert, context, layer, colour, weight, lineType, typeScale);
                    break;
                case Dimension dimension:
                    // The dimension's own block holds what it draws, in the coordinates of the space it is in.
                    if (dimension.Block is { } block && context.Depth < MaxDepth)
                    {
                        var inner = context with { Layer = layer, Colour = colour, Weight = weight, LineType = lineType, Depth = context.Depth + 1 };
                        foreach (var child in block.Entities)
                        {
                            Draw(child, inner);
                        }
                    }
                    break;
                case Hatch hatch:
                    HatchOut(hatch, context, colour, style);
                    break;
                default:
                    Skip(entity.ObjectName);
                    break;
            }
        }

        private void InsertOut(Insert insert, Context context, Layer? layer, (byte, byte, byte) colour, int weight, LineType? lineType, double typeScale)
        {
            var block = insert.Block;
            if (block is null)
            {
                return;
            }
            if (block.Flags.HasFlag(ACadSharp.Blocks.BlockTypeFlags.XRef) || block.Flags.HasFlag(ACadSharp.Blocks.BlockTypeFlags.XRefOverlay))
            {
                Skip("XREF");
                return;
            }
            if (context.Depth >= MaxDepth)
            {
                Skip("INSERT (för djup)");
                return;
            }
            var basePoint = block.BlockEntity?.BasePoint ?? XYZ.Zero;
            var ocs = Affine.Ocs(insert.Normal);
            var scale = Affine.Scale(insert.XScale, insert.YScale, insert.ZScale) * Affine.Translation(-basePoint.X, -basePoint.Y, -basePoint.Z);
            var placed = Affine.Translation(insert.InsertPoint.X, insert.InsertPoint.Y, insert.InsertPoint.Z) * Affine.RotationZ(insert.Rotation);
            var rows = Math.Max(1, (int)insert.RowCount);
            var columns = Math.Max(1, (int)insert.ColumnCount);
            for (var row = 0; row < rows; row++)
            {
                for (var column = 0; column < columns; column++)
                {
                    var offset = Affine.Translation(column * insert.ColumnSpacing, row * insert.RowSpacing, 0);
                    var inner = new Context(context.M * ocs * placed * offset * scale, layer, colour, weight, lineType,
                        typeScale / _typeScale, context.Depth + 1);
                    foreach (var child in block.Entities)
                    {
                        Draw(child, inner);
                    }
                }
            }
            // Attributes stand in the space the INSERT is in, not in the block.
            foreach (var attribute in insert.Attributes)
            {
                Draw(attribute, context with { Layer = layer, Colour = colour, Weight = weight, LineType = lineType });
            }
        }

        private void HatchOut(Hatch hatch, Context context, (byte R, byte G, byte B) colour, int style)
        {
            var plane = context.M * Affine.Ocs(hatch.Normal) * Affine.Translation(0, 0, hatch.Elevation);
            if (hatch.IsSolid)
            {
                var rings = new List<double[]>();
                foreach (var path in hatch.Paths)
                {
                    var ring = new List<double>();
                    foreach (var point in path.GetPoints(16))
                    {
                        ring.Add(point.X);
                        ring.Add(point.Y);
                    }
                    if (ring.Count >= 6)
                    {
                        rings.Add(ring.ToArray());
                    }
                }
                if (rings.Count > 0)
                {
                    // The outermost first: the page fills the first ring and cuts the others out of it.
                    rings.Sort((a, b) => Area(b).CompareTo(Area(a)));
                    _current.Fills.Add(new FillOut(plane, rings, colour));
                    foreach (var ring in rings)
                    {
                        for (var i = 0; i + 1 < ring.Length; i += 2)
                        {
                            var p = plane.Point(ring[i], ring[i + 1], 0);
                            Extend(p.X, p.Y, p.Z);
                        }
                    }
                }
                return;
            }
            // A pattern: ACadSharp clips the pattern's lines to the boundary.
            var count = 0;
            foreach (var part in hatch.ExplodePattern())
            {
                if (part is Line line)
                {
                    if (++count > 20_000)
                    {
                        _limited++;
                        break;
                    }
                    var a = plane.Point(line.StartPoint.X, line.StartPoint.Y, 0);
                    var b = plane.Point(line.EndPoint.X, line.EndPoint.Y, 0);
                    Segment(style, a, b);
                }
            }
        }

        private static double Area(double[] ring)
        {
            var area = 0.0;
            for (int i = 0, n = ring.Length / 2; i < n; i++)
            {
                var j = (i + 1) % n;
                area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
            }
            return Math.Abs(area / 2);
        }

        private void SolidFill(Affine plane, XYZ[] corners, (byte, byte, byte) colour)
        {
            var ring = new List<double>();
            for (var i = 0; i < corners.Length; i++)
            {
                if (i == 3 && corners[3].X == corners[2].X && corners[3].Y == corners[2].Y)
                {
                    continue;
                }
                ring.Add(corners[i].X);
                ring.Add(corners[i].Y);
            }
            var elevation = Affine.Translation(0, 0, corners[0].Z);
            _current.Fills.Add(new FillOut(plane * elevation, new List<double[]> { ring.ToArray() }, colour));
            for (var i = 0; i + 1 < ring.Count; i += 2)
            {
                var p = (plane * elevation).Point(ring[i], ring[i + 1], 0);
                Extend(p.X, p.Y, p.Z);
            }
        }

        // -------------------------------------------------------------- text

        private void TextOutOf(TextEntity text, Affine m, (byte, byte, byte) colour)
        {
            var value = Special(text.Value);
            if (string.IsNullOrWhiteSpace(value) || text.Height <= 0)
            {
                return;
            }
            var h = text.HorizontalAlignment;
            var v = text.VerticalAlignment;
            var left = (h == TextHorizontalAlignment.Left && v == TextVerticalAlignmentType.Baseline)
                || h is TextHorizontalAlignment.Aligned or TextHorizontalAlignment.Fit;
            var at = left ? text.InsertPoint : text.AlignmentPoint;
            var horizontal = h switch
            {
                TextHorizontalAlignment.Center or TextHorizontalAlignment.Middle => "center",
                TextHorizontalAlignment.Right => "right",
                _ => "left",
            };
            var vertical = h == TextHorizontalAlignment.Middle && v == TextVerticalAlignmentType.Baseline ? "middle" : v switch
            {
                TextVerticalAlignmentType.Top => "top",
                TextVerticalAlignmentType.Middle => "middle",
                _ => "bottom",
            };
            var ocs = m * Affine.Ocs(text.Normal);
            var (s, c) = Math.SinCos(text.Rotation);
            Label(value, ocs.Point(at.X, at.Y, at.Z), ocs.Vector(c, s, 0), ocs.Vector(-s, c, 0), text.Height, $"{vertical}-{horizontal}", colour, FontOf(text.Style),
                text.WidthFactor > 0 ? text.WidthFactor : 1);
        }

        private void MTextOut(MText mtext, Affine m, (byte, byte, byte) colour)
        {
            string value;
            try
            {
                value = string.Join("\n", mtext.GetPlainTextLines());
            }
            catch
            {
                value = mtext.Value;
            }
            value = Special(value);
            if (string.IsNullOrWhiteSpace(value) || mtext.Height <= 0)
            {
                return;
            }
            // The plain text loses the inline format: the colour (\C, \c), height (\H) and width (\W) the text is
            // written in, which is what CAD and a print show. A P&ID's labels are MTEXT whose colour is often only there.
            var (inlineColour, height, widthFactor) = InlineFormat(mtext.Value, mtext.Height);
            colour = inlineColour ?? colour;
            (double X, double Y, double Z) xAxis;
            (double X, double Y, double Z) normal = Normalise(mtext.Normal.X, mtext.Normal.Y, mtext.Normal.Z);
            var direction = mtext.AlignmentPoint;
            if (Math.Abs(direction.X) + Math.Abs(direction.Y) + Math.Abs(direction.Z) > 1e-12)
            {
                xAxis = Normalise(direction.X, direction.Y, direction.Z);
            }
            else
            {
                var (s, c) = Math.SinCos(mtext.Rotation);
                xAxis = Affine.Ocs(mtext.Normal).Vector(c, s, 0);
            }
            var yAxis = Cross(normal, xAxis);
            var align = mtext.AttachmentPoint switch
            {
                AttachmentPointType.TopLeft => "top-left",
                AttachmentPointType.TopCenter => "top-center",
                AttachmentPointType.TopRight => "top-right",
                AttachmentPointType.MiddleLeft => "middle-left",
                AttachmentPointType.MiddleCenter => "middle-center",
                AttachmentPointType.MiddleRight => "middle-right",
                AttachmentPointType.BottomLeft => "bottom-left",
                AttachmentPointType.BottomCenter => "bottom-center",
                AttachmentPointType.BottomRight => "bottom-right",
                _ => "top-left",
            };
            var at = mtext.InsertPoint;
            Label(value, m.Point(at.X, at.Y, at.Z), m.Vector(xAxis.X, xAxis.Y, xAxis.Z), m.Vector(yAxis.X, yAxis.Y, yAxis.Z),
                height, align, colour, FontOf(mtext.Style), widthFactor * StyleWidth(mtext.Style));
        }

        /// <summary>A text style's width factor (1 when it has none).</summary>
        private static double StyleWidth(TextStyle? style) => style is { Width: > 0 } ? style.Width : 1;

        /// <summary>
        /// The format an MTEXT's first visible character is written in: its inline colour (null: the entity's), its
        /// height (drawing units; `height` the entity's) and width factor. Codes: \C index; \c true colour (0xRRGGBB);
        /// \H height, absolute or "x" relative; \W width; braces scope them. Mixed formats in one MTEXT take the first.
        /// </summary>
        internal static ((byte R, byte G, byte B)? Colour, double Height, double Width) InlineFormat(string? raw, double height)
        {
            (byte, byte, byte)? colour = null;
            var width = 1.0;
            if (string.IsNullOrEmpty(raw))
            {
                return (null, height, width);
            }
            var stack = new Stack<((byte, byte, byte)?, double, double)>();
            for (var i = 0; i < raw.Length; i++)
            {
                var ch = raw[i];
                if (ch == '{')
                {
                    stack.Push((colour, height, width));
                    continue;
                }
                if (ch == '}')
                {
                    if (stack.Count > 0)
                    {
                        (colour, height, width) = stack.Pop();
                    }
                    continue;
                }
                if (ch != '\\' || i + 1 >= raw.Length)
                {
                    if (!char.IsWhiteSpace(ch))
                    {
                        break;
                    }
                    continue;
                }
                var code = raw[i + 1];
                if (code is '\\' or '{' or '}')
                {
                    // An escaped character: visible text.
                    break;
                }
                if (code is 'P' or 'L' or 'l' or 'O' or 'o' or 'K' or 'k' or 'N' or '~')
                {
                    i++;
                    continue;
                }
                var end = raw.IndexOf(';', i + 2);
                if (code is 'U' or 'M' || end < 0)
                {
                    // \U+XXXX, \M+NXXXX: a character.
                    break;
                }
                var argument = raw.Substring(i + 2, end - i - 2);
                i = end;
                if (code == 'S')
                {
                    // A stacked fraction: visible text.
                    break;
                }
                var number = argument.TrimEnd('x', 'X');
                var relative = number.Length < argument.Length;
                if (!double.TryParse(number, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var n))
                {
                    continue;
                }
                switch (code)
                {
                    case 'C' when n is >= 1 and <= 255:
                        colour = Rgb(new Color((short)n));
                        break;
                    case 'C':
                        // 0 ByBlock, 256 ByLayer: the entity's own.
                        colour = null;
                        break;
                    case 'c':
                        var rgb = (int)n;
                        colour = ((byte)((rgb >> 16) & 0xFF), (byte)((rgb >> 8) & 0xFF), (byte)(rgb & 0xFF));
                        break;
                    case 'H' when n > 0:
                        height = relative ? height * n : n;
                        break;
                    case 'W' when n > 0:
                        width = relative ? width * n : n;
                        break;
                }
            }
            return (colour, height, width);
        }

        /// <summary>A label at `at` (world, drawing units) along `x` with `y` up; `height` is one line's, in the text's own units.</summary>
        private void Label(string value, (double X, double Y, double Z) at, (double X, double Y, double Z) x, (double X, double Y, double Z) y,
            double height, string align, (byte, byte, byte) colour, string? font, double widthFactor = 1)
        {
            var sx = Length(x);
            var sy = Length(y);
            if (sx < 1e-300 || sy < 1e-300)
            {
                return;
            }
            var ux = (x.X / sx, x.Y / sx, x.Z / sx);
            // Y kept square to X in the plane, so the label is not sheared.
            var n = Normalise(Cross(ux, y).X, Cross(ux, y).Y, Cross(ux, y).Z);
            var uy = Cross(n, ux);
            Extend(at.X, at.Y, at.Z);
            // The width factor (TEXT, its style, MTEXT \W) stretches the label along X: the X column's length.
            var wx = widthFactor > 0.01 && widthFactor < 100 ? widthFactor * sx / sy : sx / sy;
            // Column major, in metres; the origin is taken off when written.
            var matrix = new[]
            {
                ux.Item1 * wx, ux.Item2 * wx, ux.Item3 * wx, 0,
                uy.Item1, uy.Item2, uy.Item3, 0,
                n.X, n.Y, n.Z, 0,
                at.X * _unit, at.Y * _unit, at.Z * _unit, 1,
            };
            _current.Texts.Add(new TextOut(value, matrix, height * sy * _unit, align, colour, font));
            _current.Text ??= value;
        }

        private static string? FontOf(TextStyle? style)
        {
            var file = style?.Filename;
            if (string.IsNullOrWhiteSpace(file) || file.EndsWith(".shx", StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }
            return Path.GetFileNameWithoutExtension(file);
        }

        /// <summary>A TEXT's %% codes as the characters they stand for.</summary>
        private static string Special(string? value)
        {
            if (string.IsNullOrEmpty(value) || !value.Contains("%%", StringComparison.Ordinal))
            {
                return value ?? string.Empty;
            }
            var builder = new StringBuilder(value.Length);
            for (var i = 0; i < value.Length; i++)
            {
                if (value[i] == '%' && i + 2 < value.Length && value[i + 1] == '%')
                {
                    var code = char.ToLowerInvariant(value[i + 2]);
                    switch (code)
                    {
                        case 'c': builder.Append('Ø'); i += 2; continue;
                        case 'd': builder.Append('°'); i += 2; continue;
                        case 'p': builder.Append('±'); i += 2; continue;
                        case 'u':
                        case 'o': i += 2; continue;
                        case '%': builder.Append('%'); i += 2; continue;
                    }
                    if (char.IsDigit(value[i + 2]) && i + 4 < value.Length && int.TryParse(value.AsSpan(i + 2, 3), out var number))
                    {
                        builder.Append((char)number);
                        i += 4;
                        continue;
                    }
                }
                builder.Append(value[i]);
            }
            return builder.ToString();
        }

        // ------------------------------------------------------------ curves

        private static (double X, double Y, double Z) Xyz(XYZ p) => (p.X, p.Y, p.Z);

        private static double Sweep(double start, double end)
        {
            var sweep = end - start;
            while (sweep <= 0)
            {
                sweep += Math.Tau;
            }
            return sweep;
        }

        private static int StepsFor(double sweep) => Math.Max(2, (int)Math.Ceiling(Math.Abs(sweep) / Math.Tau * 72));

        private static List<(double X, double Y, double Z)> ArcPoints(double cx, double cy, double cz, double r, double start, double sweep)
        {
            var steps = StepsFor(sweep);
            var points = new List<(double, double, double)>(steps + 1);
            for (var i = 0; i <= steps; i++)
            {
                var (s, c) = Math.SinCos(start + sweep * i / steps);
                points.Add((cx + r * c, cy + r * s, cz));
            }
            return points;
        }

        private static List<(double X, double Y, double Z)> EllipsePoints(Ellipse ellipse)
        {
            var c = ellipse.Center;
            var major = ellipse.MajorAxisEndPoint;
            var n = Normalise(ellipse.Normal.X, ellipse.Normal.Y, ellipse.Normal.Z);
            var minor = Cross(n, (major.X, major.Y, major.Z));
            var ratio = ellipse.RadiusRatio;
            var start = ellipse.StartParameter;
            var sweep = Sweep(start, ellipse.EndParameter);
            if (Math.Abs(sweep - Math.Tau) < 1e-9 || ellipse.IsFullEllipse)
            {
                sweep = Math.Tau;
            }
            var steps = StepsFor(sweep);
            var points = new List<(double, double, double)>(steps + 1);
            for (var i = 0; i <= steps; i++)
            {
                var (s, k) = Math.SinCos(start + sweep * i / steps);
                points.Add((c.X + major.X * k + minor.X * ratio * s, c.Y + major.Y * k + minor.Y * ratio * s, c.Z + major.Z * k + minor.Z * ratio * s));
            }
            return points;
        }

        private static List<(double X, double Y, double Z)> SplinePoints(Spline spline)
        {
            var precision = Math.Clamp(Math.Max(spline.ControlPoints.Count, spline.FitPoints.Count) * 8, 16, 512);
            try
            {
                if (spline.TryPolygonalVertexes(precision, out var points) && points.Count >= 2)
                {
                    return points.Select(Xyz).ToList();
                }
            }
            catch
            {
                // Fall through to the points the spline is drawn through.
            }
            return (spline.FitPoints.Count >= 2 ? spline.FitPoints : spline.ControlPoints).Select(Xyz).ToList();
        }

        /// <summary>A polyline's vertices with their bulges, as points along its arcs.</summary>
        private static List<(double X, double Y, double Z)> Bulged(List<(double X, double Y, double Z, double Bulge)> vertices, bool closed)
        {
            var points = new List<(double, double, double)>();
            var n = vertices.Count;
            for (var i = 0; i < n; i++)
            {
                var a = vertices[i];
                points.Add((a.X, a.Y, a.Z));
                if (i == n - 1 && !closed)
                {
                    break;
                }
                var b = vertices[(i + 1) % n];
                if (Math.Abs(a.Bulge) < 1e-12)
                {
                    continue;
                }
                var sweep = 4 * Math.Atan(a.Bulge);
                var dx = b.X - a.X;
                var dy = b.Y - a.Y;
                var chord = Math.Sqrt(dx * dx + dy * dy);
                if (chord < 1e-12)
                {
                    continue;
                }
                var radius = chord / (2 * Math.Sin(Math.Abs(sweep) / 2));
                // The centre is to the left of the chord for a positive bulge (counter-clockwise).
                var middleX = (a.X + b.X) / 2;
                var middleY = (a.Y + b.Y) / 2;
                var toCentre = radius * Math.Cos(Math.Abs(sweep) / 2);
                var side = Math.Sign(a.Bulge);
                var cx = middleX - side * dy / chord * toCentre;
                var cy = middleY + side * dx / chord * toCentre;
                var start = Math.Atan2(a.Y - cy, a.X - cx);
                var steps = StepsFor(sweep);
                for (var k = 1; k < steps; k++)
                {
                    var (s, c) = Math.SinCos(start + sweep * k / steps);
                    points.Add((cx + radius * c, cy + radius * s, a.Z));
                }
            }
            return points;
        }

        /// <summary>
        /// Draws a curve: `points` in `local` (an OCS), dashed by its line type in
        /// the block's own lengths, then placed by `m`.
        /// </summary>
        private void Polyline(Affine m, Affine local, IReadOnlyList<(double X, double Y, double Z)> points, bool closed, int style, LineType? lineType, double typeScale)
        {
            if (points.Count < 2)
            {
                return;
            }
            var placed = new List<(double X, double Y, double Z)>(points.Count + 1);
            foreach (var p in points)
            {
                placed.Add(local.Point(p.X, p.Y, p.Z));
            }
            if (closed && placed[0] != placed[^1])
            {
                placed.Add(placed[0]);
            }
            var pattern = lineType is null ? null : PatternOf(lineType, typeScale);
            if (pattern is not null)
            {
                var length = 0.0;
                for (var i = 1; i < placed.Count; i++)
                {
                    length += Length((placed[i].X - placed[i - 1].X, placed[i].Y - placed[i - 1].Y, placed[i].Z - placed[i - 1].Z));
                }
                if (length / pattern.Sum() * pattern.Length > MaxDashes)
                {
                    pattern = null;
                }
            }
            if (pattern is null)
            {
                for (var i = 1; i < placed.Count; i++)
                {
                    Segment(style, m.Point(placed[i - 1].X, placed[i - 1].Y, placed[i - 1].Z), m.Point(placed[i].X, placed[i].Y, placed[i].Z));
                }
                return;
            }
            Dashed(m, placed, pattern, style);
        }

        /// <summary>A line type as lengths to walk, visible first: dash, gap, dash... A dot is a short dash. Null for continuous.</summary>
        private static double[]? PatternOf(LineType lineType, double scale)
        {
            var lengths = lineType.Segments.Select(s => s.Length * scale).ToList();
            if (lengths.Count == 0 || lengths.All(l => l >= 0) || lengths.Sum(Math.Abs) <= 1e-12)
            {
                return null;
            }
            var total = lengths.Sum(Math.Abs);
            var dot = total * 0.02;
            var walk = new List<double>();
            foreach (var l in lengths)
            {
                var visible = l >= 0;
                var size = l == 0 ? dot : Math.Abs(l);
                if (walk.Count % 2 == (visible ? 0 : 1))
                {
                    walk.Add(size);
                }
                else if (walk.Count > 0)
                {
                    walk[^1] += size;
                }
                else
                {
                    // Starts with a gap: an empty dash first.
                    walk.Add(0);
                    walk.Add(size);
                }
            }
            if (walk.Count % 2 == 1)
            {
                walk.Add(0);
            }
            return walk.ToArray();
        }

        private void Dashed(Affine m, List<(double X, double Y, double Z)> points, double[] pattern, int style)
        {
            var index = 0;
            var left = pattern[0];
            for (var i = 1; i < points.Count; i++)
            {
                var a = points[i - 1];
                var b = points[i];
                var d = (b.X - a.X, b.Y - a.Y, b.Z - a.Z);
                var length = Length(d);
                var at = 0.0;
                while (at < length)
                {
                    var step = Math.Min(left, length - at);
                    if (index % 2 == 0 && step > 0)
                    {
                        var t0 = at / length;
                        var t1 = (at + step) / length;
                        Segment(style,
                            m.Point(a.X + d.Item1 * t0, a.Y + d.Item2 * t0, a.Z + d.Item3 * t0),
                            m.Point(a.X + d.Item1 * t1, a.Y + d.Item2 * t1, a.Z + d.Item3 * t1));
                    }
                    at += step;
                    left -= step;
                    if (left <= 1e-12)
                    {
                        index = (index + 1) % pattern.Length;
                        left = pattern[index];
                    }
                }
            }
        }

        private void Segment(int style, (double X, double Y, double Z) a, (double X, double Y, double Z) b)
        {
            if (!_current.Strokes.TryGetValue(style, out var list))
            {
                list = new List<double>();
                _current.Strokes[style] = list;
            }
            list.Add(a.X * _unit); list.Add(a.Y * _unit); list.Add(a.Z * _unit);
            list.Add(b.X * _unit); list.Add(b.Y * _unit); list.Add(b.Z * _unit);
            Extend(a.X, a.Y, a.Z);
            Extend(b.X, b.Y, b.Z);
            _segments++;
        }

        private void Extend(double x, double y, double z)
        {
            if (!double.IsFinite(x) || !double.IsFinite(y) || !double.IsFinite(z))
            {
                return;
            }
            if (x < _minX) _minX = x;
            if (y < _minY) _minY = y;
            if (z < _minZ) _minZ = z;
            if (x > _maxX) _maxX = x;
            if (y > _maxY) _maxY = y;
            if (z > _maxZ) _maxZ = z;
        }

        // ------------------------------------------------------------- output

        public (byte[] Json, Summary Summary) Write(string name)
        {
            var empty = double.IsInfinity(_minX);
            var min = empty ? new[] { 0.0, 0, 0 } : new[] { _minX * _unit, _minY * _unit, _minZ * _unit };
            var max = empty ? new[] { 0.0, 0, 0 } : new[] { _maxX * _unit, _maxY * _unit, _maxZ * _unit };
            // The origin on whole metres, so the numbers in the file read as the drawing's.
            var origin = new[] { Math.Round((min[0] + max[0]) / 2), Math.Round((min[1] + max[1]) / 2), Math.Round((min[2] + max[2]) / 2) };
            var buffer = new ArrayBufferWriter<byte>(1 << 20);
            using (var json = new Utf8JsonWriter(buffer))
            {
                json.WriteStartObject();
                json.WriteString("kind", "drawing");
                json.WriteNumber("version", 1);
                json.WriteString("name", name);
                json.WriteString("units", _unitName);
                json.WriteBoolean("unitless", _unitless);
                json.WriteNumber("unit", _unit);
                Numbers(json, "origin", origin);
                Numbers(json, "min", min);
                Numbers(json, "max", max);
                json.WriteStartArray("styles");
                foreach (var (colour, width) in _styles)
                {
                    json.WriteStartObject();
                    Colour(json, "colour", colour);
                    json.WriteNumber("width", width);
                    json.WriteEndObject();
                }
                json.WriteEndArray();
                json.WriteStartObject("layers");
                foreach (var (layer, count) in _layerCounts.OrderBy(p => p.Key, StringComparer.OrdinalIgnoreCase))
                {
                    json.WriteNumber(layer, count);
                }
                json.WriteEndObject();
                json.WriteStartObject("skipped");
                foreach (var (what, count) in _skipped)
                {
                    json.WriteNumber(what, count);
                }
                json.WriteEndObject();
                json.WriteNumber("limited", _limited);
                json.WriteStartArray("annotations");
                foreach (var a in _annotations)
                {
                    json.WriteStartObject();
                    json.WriteNumber("id", a.Id);
                    json.WriteNull("host");
                    json.WriteString("name", a.Block is { } blockName ? $"{a.Type} {blockName}" : a.Type);
                    json.WriteString("handle", a.Handle);
                    json.WriteString("type", a.Type);
                    json.WriteString("layer", a.Layer);
                    if (a.Block is { } block)
                    {
                        json.WriteString("block", block);
                    }
                    if (a.Text is { } text)
                    {
                        json.WriteString("text", text.Length > 200 ? text[..200] : text);
                    }
                    json.WriteStartArray("lines");
                    json.WriteEndArray();
                    json.WriteStartArray("strokes");
                    foreach (var (style, values) in a.Strokes)
                    {
                        json.WriteStartObject();
                        json.WriteNumber("style", style);
                        json.WriteStartArray("lines");
                        for (var i = 0; i < values.Count; i++)
                        {
                            json.WriteNumberValue(Math.Round(values[i] - origin[i % 3], 5));
                        }
                        json.WriteEndArray();
                        json.WriteEndObject();
                    }
                    json.WriteEndArray();
                    json.WriteStartArray("texts");
                    foreach (var t in a.Texts)
                    {
                        json.WriteStartObject();
                        json.WriteString("text", t.Text);
                        json.WriteStartArray("matrix");
                        for (var i = 0; i < 16; i++)
                        {
                            var value = i >= 12 && i < 15 ? t.Matrix[i] - origin[i - 12] : t.Matrix[i];
                            json.WriteNumberValue(Math.Round(value, i >= 12 ? 5 : 9));
                        }
                        json.WriteEndArray();
                        json.WriteNumber("height", Math.Round(t.Height, 6));
                        json.WriteString("align", t.Align);
                        Colour(json, "colour", t.Colour);
                        if (t.Font is { } font)
                        {
                            json.WriteString("font", font);
                        }
                        json.WriteEndObject();
                    }
                    json.WriteEndArray();
                    json.WriteStartArray("fills");
                    foreach (var f in a.Fills)
                    {
                        // The plane to world metres less the origin, column major (4x4).
                        var p = f.Matrix;
                        var u = _unit;
                        var matrix = new[]
                        {
                            p.M0 * u, p.M4 * u, p.M8 * u, 0,
                            p.M1 * u, p.M5 * u, p.M9 * u, 0,
                            p.M2 * u, p.M6 * u, p.M10 * u, 0,
                            p.M3 * u - origin[0], p.M7 * u - origin[1], p.M11 * u - origin[2], 1,
                        };
                        json.WriteStartObject();
                        Colour(json, "colour", f.Colour);
                        json.WriteStartArray("matrix");
                        foreach (var value in matrix)
                        {
                            json.WriteNumberValue(Math.Round(value, 9));
                        }
                        json.WriteEndArray();
                        json.WriteStartArray("rings");
                        foreach (var ring in f.Rings)
                        {
                            json.WriteStartArray();
                            foreach (var value in ring)
                            {
                                json.WriteNumberValue(Math.Round(value, 6));
                            }
                            json.WriteEndArray();
                        }
                        json.WriteEndArray();
                        json.WriteEndObject();
                    }
                    json.WriteEndArray();
                    json.WriteEndObject();
                }
                json.WriteEndArray();
                json.WriteEndObject();
            }
            var summary = new Summary
            {
                Units = _unitName,
                Unitless = _unitless,
                Entities = _annotations.Count,
                Segments = _segments,
                Texts = _annotations.Sum(a => a.Texts.Count),
                Fills = _annotations.Sum(a => a.Fills.Count),
                Skipped = new Dictionary<string, int>(_skipped),
                Limited = _limited,
                Min = min,
                Max = max,
                Errors = new List<string>(_errors),
            };
            return (buffer.WrittenSpan.ToArray(), summary);
        }

        private static void Numbers(Utf8JsonWriter json, string name, double[] values)
        {
            json.WriteStartArray(name);
            foreach (var value in values)
            {
                json.WriteNumberValue(Math.Round(value, 5));
            }
            json.WriteEndArray();
        }

        private static void Colour(Utf8JsonWriter json, string name, (byte R, byte G, byte B) colour)
        {
            json.WriteStartArray(name);
            json.WriteNumberValue(Math.Round(colour.R / 255.0, 4));
            json.WriteNumberValue(Math.Round(colour.G / 255.0, 4));
            json.WriteNumberValue(Math.Round(colour.B / 255.0, 4));
            json.WriteEndArray();
        }
    }
}
