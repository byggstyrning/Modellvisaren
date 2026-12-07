using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.Intrinsics.X86;
using System.Text;
using System.Threading;
using System.Xml;

namespace Modellvisaren.Services.PointClouds;

/// <summary>
/// Reads the points of an E57 file (ASTM E2807), every scan, in the file's world
/// frame: each scan's pose applied (world = R·p + t), metres.
///
/// The layout, as read off real files (Leica exports, CloudCompare/libE57Format
/// 3.1.1) and the standard: a 48-byte header on page 0; the file in 1024-byte
/// pages whose last 4 bytes are a CRC-32C (byte-swapped: big-endian); offsets
/// in the file are PHYSICAL (pages with their CRCs), lengths LOGICAL (without).
/// The XML (a few KB, at the end) says what each scan holds. A scan's points are
/// a CompressedVector section: a 32-byte section header, then packets - data
/// (type 1), index (0) and empty (2), each with its own length. A data packet
/// carries one byte stream per field of the scan's prototype, in prototype
/// order; a field's stream continues across packets, and the streams of one
/// packet need NOT hold the same number of records. So every field is decoded
/// on its own, its leftover bytes and bits kept for the next packet, and a
/// record is complete once every field has its value.
///
/// Pure .NET, no WinUI: tools/PointCloudCheck compiles this file as it is.
/// </summary>
public sealed class E57Reader : IDisposable
{
    public const int PageSize = 1024;
    private const int Payload = PageSize - 4;

    private readonly FileStream _file;

    public string Path { get; }
    public long Length { get; }
    public DateTime LastWriteUtc { get; }
    public IReadOnlyList<E57Scan> Scans { get; }
    public string CoordinateMetadata { get; }

    /// <summary>The number of records in all the scans together (valid or not).</summary>
    public long RecordCount { get; }

    public E57Reader(string path)
    {
        Path = path;
        _file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1, FileOptions.SequentialScan);
        var info = new FileInfo(path);
        Length = info.Length;
        LastWriteUtc = info.LastWriteTimeUtc;
        Span<byte> header = stackalloc byte[48];
        ReadExactly(_file, 0, header);
        if (Encoding.ASCII.GetString(header[..8]) != "ASTM-E57")
        {
            throw new InvalidDataException("not an E57 file (no ASTM-E57 signature)");
        }
        var major = BitConverter.ToUInt32(header[8..12]);
        var physicalLength = BitConverter.ToInt64(header[16..24]);
        var xmlOffset = BitConverter.ToInt64(header[24..32]);
        var xmlLength = BitConverter.ToInt64(header[32..40]);
        var pageSize = BitConverter.ToInt64(header[40..48]);
        if (major != 1 || pageSize != PageSize)
        {
            throw new InvalidDataException($"E57 version {major} with {pageSize}-byte pages is not read here");
        }
        if (physicalLength > Length)
        {
            throw new InvalidDataException($"the E57 file is cut short: {Length} of {physicalLength} bytes (still being copied?)");
        }
        if (xmlLength <= 0 || xmlLength > 64 * 1024 * 1024 || xmlOffset < 0 || xmlOffset >= Length)
        {
            throw new InvalidDataException("the E57 file's XML section is not where its header says");
        }
        var xml = ReadLogical(xmlOffset, (int)xmlLength);
        var parsed = ParseXml(Encoding.UTF8.GetString(xml));
        Scans = parsed.Scans;
        CoordinateMetadata = parsed.CoordinateMetadata;
        long count = 0;
        foreach (var scan in Scans)
        {
            count += scan.RecordCount;
        }
        RecordCount = count;
    }

    public void Dispose() => _file.Dispose();

    private static void ReadExactly(FileStream file, long offset, Span<byte> into)
    {
        file.Seek(offset, SeekOrigin.Begin);
        var read = 0;
        while (read < into.Length)
        {
            var got = file.Read(into[read..]);
            if (got <= 0)
            {
                throw new EndOfStreamException("the E57 file ends early");
            }
            read += got;
        }
    }

    /// <summary>`length` logical bytes from physical offset `physical`, the CRCs left out.</summary>
    private byte[] ReadLogical(long physical, int length)
    {
        var output = new byte[length];
        var page = physical / PageSize * PageSize;
        var inPage = (int)(physical - page);
        var buffer = new byte[PageSize];
        var at = 0;
        while (at < length)
        {
            ReadExactly(_file, page, buffer);
            var take = Math.Min(Payload - inPage, length - at);
            Buffer.BlockCopy(buffer, inPage, output, at, take);
            at += take;
            inPage = 0;
            page += PageSize;
        }
        return output;
    }

    /// <summary>A page's CRC as the file stores it (CRC-32C, big-endian), checked.</summary>
    public static bool PageIsIntact(ReadOnlySpan<byte> page)
    {
        var stored = (uint)(page[Payload] << 24 | page[Payload + 1] << 16 | page[Payload + 2] << 8 | page[Payload + 3]);
        return Crc32C(page[..Payload]) == stored;
    }

    public static uint Crc32C(ReadOnlySpan<byte> data)
    {
        uint crc = 0xFFFFFFFF;
        var i = 0;
        if (Sse42.X64.IsSupported)
        {
            ulong c = crc;
            for (; i + 8 <= data.Length; i += 8)
            {
                c = Sse42.X64.Crc32(c, BitConverter.ToUInt64(data.Slice(i, 8)));
            }
            crc = (uint)c;
        }
        if (Sse42.IsSupported)
        {
            for (; i < data.Length; i++)
            {
                crc = Sse42.Crc32(crc, data[i]);
            }
        }
        else
        {
            for (; i < data.Length; i++)
            {
                crc ^= data[i];
                for (var k = 0; k < 8; k++)
                {
                    crc = (crc & 1) != 0 ? (crc >> 1) ^ 0x82F63B78u : crc >> 1;
                }
            }
        }
        return ~crc;
    }

    // ------------------------------------------------------------------ the XML

    private sealed record Parsed(List<E57Scan> Scans, string CoordinateMetadata);

    private static Parsed ParseXml(string text)
    {
        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, IgnoreComments = true };
        var document = new XmlDocument { XmlResolver = null };
        using (var reader = XmlReader.Create(new StringReader(text), settings))
        {
            document.Load(reader);
        }
        var root = document.DocumentElement ?? throw new InvalidDataException("the E57 XML is empty");
        var scans = new List<E57Scan>();
        var data3D = Child(root, "data3D");
        if (data3D is not null)
        {
            foreach (var node in data3D.ChildNodes)
            {
                if (node is XmlElement scan && scan.LocalName == "vectorChild")
                {
                    scans.Add(ParseScan(scan, scans.Count));
                }
            }
        }
        return new Parsed(scans, Child(root, "coordinateMetadata")?.InnerText ?? string.Empty);
    }

    private static XmlElement? Child(XmlElement parent, string name)
    {
        foreach (var node in parent.ChildNodes)
        {
            if (node is XmlElement element && element.LocalName == name)
            {
                return element;
            }
        }
        return null;
    }

    private static double Number(XmlElement? element, double fallback)
    {
        if (element is null)
        {
            return fallback;
        }
        var text = element.InnerText.Trim();
        return text.Length == 0 ? 0 : double.Parse(text, NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    private static double? Attribute(XmlElement element, string name)
    {
        var text = element.GetAttribute(name);
        return text.Length == 0 ? null : double.Parse(text, NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    private static E57Scan ParseScan(XmlElement scan, int index)
    {
        var points = Child(scan, "points") ?? throw new InvalidDataException($"scan {index} has no points");
        if (points.GetAttribute("type") != "CompressedVector")
        {
            throw new InvalidDataException($"scan {index}'s points are not a CompressedVector");
        }
        var prototype = Child(points, "prototype") ?? throw new InvalidDataException($"scan {index} has no prototype");
        var codecs = Child(points, "codecs");
        if (codecs is not null && codecs.HasChildNodes && Child(codecs, "vectorChild") is not null)
        {
            throw new InvalidDataException($"scan {index} uses a codec other than bit packing, which is not read here");
        }
        var fields = new List<E57Field>();
        foreach (var node in prototype.ChildNodes)
        {
            if (node is not XmlElement field)
            {
                continue;
            }
            var type = field.GetAttribute("type");
            var kind = type switch
            {
                "Float" => field.GetAttribute("precision") == "single" ? E57FieldKind.Single : E57FieldKind.Double,
                "Integer" => E57FieldKind.Integer,
                "ScaledInteger" => E57FieldKind.ScaledInteger,
                "String" => E57FieldKind.String,
                _ => throw new InvalidDataException($"scan {index}: a prototype field of type '{type}' ({field.LocalName}) is not read here"),
            };
            long min = kind is E57FieldKind.Integer or E57FieldKind.ScaledInteger ? (long)(Attribute(field, "minimum") ?? long.MinValue) : 0;
            long max = kind is E57FieldKind.Integer or E57FieldKind.ScaledInteger ? (long)(Attribute(field, "maximum") ?? long.MaxValue) : 0;
            if (kind is E57FieldKind.Integer or E57FieldKind.ScaledInteger)
            {
                // The attributes are integers; read them exactly (a double would round 64-bit bounds).
                if (field.GetAttribute("minimum") is { Length: > 0 } minText)
                {
                    min = long.Parse(minText, NumberStyles.Integer, CultureInfo.InvariantCulture);
                }
                if (field.GetAttribute("maximum") is { Length: > 0 } maxText)
                {
                    max = long.Parse(maxText, NumberStyles.Integer, CultureInfo.InvariantCulture);
                }
            }
            var name = field.LocalName;
            // A field of another namespace (nor:normalX) is kept under its own name and skipped.
            if (!string.IsNullOrEmpty(field.Prefix) && field.NamespaceURI != "http://www.astm.org/COMMIT/E57/2010-e57-v1.0")
            {
                name = field.Prefix + ":" + name;
            }
            fields.Add(new E57Field(name, kind, min, max, Attribute(field, "scale") ?? 1, Attribute(field, "offset") ?? 0,
                Attribute(field, "minimum") ?? 0, Attribute(field, "maximum") ?? 0));
        }

        var pose = Child(scan, "pose");
        double qw = 1, qx = 0, qy = 0, qz = 0, tx = 0, ty = 0, tz = 0;
        if (pose is not null)
        {
            if (Child(pose, "rotation") is { } rotation)
            {
                qw = Number(Child(rotation, "w"), 1);
                qx = Number(Child(rotation, "x"), 0);
                qy = Number(Child(rotation, "y"), 0);
                qz = Number(Child(rotation, "z"), 0);
            }
            if (Child(pose, "translation") is { } translation)
            {
                tx = Number(Child(translation, "x"), 0);
                ty = Number(Child(translation, "y"), 0);
                tz = Number(Child(translation, "z"), 0);
            }
        }
        var norm = Math.Sqrt(qw * qw + qx * qx + qy * qy + qz * qz);
        if (norm < 1e-12)
        {
            (qw, qx, qy, qz, norm) = (1, 0, 0, 0, 1);
        }
        qw /= norm;
        qx /= norm;
        qy /= norm;
        qz /= norm;
        var r = new[]
        {
            1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw),
            2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw),
            2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy),
        };

        (double Min, double Max)? Limits(string block, string min, string max)
        {
            if (Child(scan, block) is not { } limits)
            {
                return null;
            }
            var low = Child(limits, min);
            var high = Child(limits, max);
            return high is null ? null : (Number(low, 0), Number(high, 0));
        }

        return new E57Scan(
            index,
            Child(scan, "name")?.InnerText ?? string.Empty,
            long.Parse(points.GetAttribute("fileOffset"), CultureInfo.InvariantCulture),
            long.Parse(points.GetAttribute("recordCount"), CultureInfo.InvariantCulture),
            fields,
            r,
            new[] { tx, ty, tz },
            Limits("intensityLimits", "intensityMinimum", "intensityMaximum"),
            Limits("colorLimits", "colorRedMinimum", "colorRedMaximum"));
    }

    // ------------------------------------------------------------------ the points

    /// <summary>
    /// Every point of every scan, in batches handed to <paramref name="sink"/>:
    /// world coordinates, intensity 0..1 (NaN where the scan has none), colour
    /// 0..255 (all -1 where the scan has none). Points the file marks invalid are
    /// left out and counted in the result. <paramref name="progress"/> is told
    /// the share of the file read.
    /// </summary>
    public E57ReadResult ReadPoints(Action<PointBatch> sink, IProgress<double>? progress = null, CancellationToken cancel = default, bool checkCrc = false)
    {
        var result = new E57ReadResult();
        long done = 0;
        var batch = new PointBatch(PointBatch.Capacity);
        foreach (var scan in Scans)
        {
            if (scan.RecordCount == 0)
            {
                continue;
            }
            new ScanDecoder(this, scan, batch, sink, result, checkCrc).Run(cancel, read =>
            {
                progress?.Report(Math.Min(1, (double)(done + read) / Math.Max(1, Length)));
            }, out var bytes);
            done += bytes;
        }
        if (batch.Count > 0)
        {
            sink(batch);
            batch.Count = 0;
        }
        progress?.Report(1);
        return result;
    }

    /// <summary>A sequential reader of the logical bytes from one physical offset on.</summary>
    private sealed class LogicalStream
    {
        private readonly E57Reader _owner;
        private readonly byte[] _physical = new byte[PageSize * 4096];
        private readonly byte[] _logical = new byte[Payload * 4096];
        private long _nextPage;
        private int _start;
        private int _end;
        private readonly bool _checkCrc;

        public long PhysicalRead { get; private set; }
        public int BadPages { get; private set; }

        public LogicalStream(E57Reader owner, long physical, bool checkCrc)
        {
            _owner = owner;
            _checkCrc = checkCrc;
            _nextPage = physical / PageSize * PageSize;
            Fill();
            // The first page's payload is at the start of the buffer: `physical` is that far into it.
            _start = (int)(physical % PageSize);
        }

        private void Fill()
        {
            // Keep what is left, read the next pages after it.
            if (_start > 0)
            {
                Buffer.BlockCopy(_logical, _start, _logical, 0, _end - _start);
                _end -= _start;
                _start = 0;
            }
            var room = (_logical.Length - _end) / Payload;
            if (room == 0)
            {
                return;
            }
            var file = _owner._file;
            file.Seek(_nextPage, SeekOrigin.Begin);
            var want = room * PageSize;
            var got = 0;
            while (got < want)
            {
                var n = file.Read(_physical, got, want - got);
                if (n <= 0)
                {
                    break;
                }
                got += n;
            }
            var pages = got / PageSize;
            for (var p = 0; p < pages; p++)
            {
                var page = _physical.AsSpan(p * PageSize, PageSize);
                if (_checkCrc && !PageIsIntact(page))
                {
                    BadPages++;
                }
                page[..Payload].CopyTo(_logical.AsSpan(_end));
                _end += Payload;
            }
            _nextPage += pages * PageSize;
            PhysicalRead += pages * PageSize;
        }

        /// <summary>The next `length` bytes, valid until the next call.</summary>
        public ReadOnlySpan<byte> Take(int length)
        {
            if (_end - _start < length)
            {
                Fill();
                if (_end - _start < length)
                {
                    throw new EndOfStreamException("an E57 section runs past the end of the file");
                }
            }
            var span = _logical.AsSpan(_start, length);
            _start += length;
            return span;
        }

        public void Skip(long length)
        {
            while (length > 0)
            {
                var take = (int)Math.Min(length, _logical.Length / 2);
                Take(take);
                length -= take;
            }
        }
    }

    /// <summary>One scan's section, decoded field by field.</summary>
    private sealed class ScanDecoder
    {
        private readonly E57Reader _owner;
        private readonly E57Scan _scan;
        private readonly PointBatch _batch;
        private readonly Action<PointBatch> _sink;
        private readonly E57ReadResult _result;
        private readonly bool _checkCrc;
        private readonly FieldDecoder[] _fields;
        private readonly int _x, _y, _z, _range, _azimuth, _elevation, _intensity, _red, _green, _blue, _cartesianInvalid, _sphericalInvalid, _colourInvalid, _intensityInvalid;
        private long _records;

        public ScanDecoder(E57Reader owner, E57Scan scan, PointBatch batch, Action<PointBatch> sink, E57ReadResult result, bool checkCrc)
        {
            _owner = owner;
            _scan = scan;
            _batch = batch;
            _sink = sink;
            _result = result;
            _checkCrc = checkCrc;
            _fields = new FieldDecoder[scan.Fields.Count];
            for (var i = 0; i < _fields.Length; i++)
            {
                _fields[i] = new FieldDecoder(scan.Fields[i], scan.RecordCount);
            }
            int Find(string name) => scan.Fields.FindIndex(f => f.Name == name);
            _x = Find("cartesianX");
            _y = Find("cartesianY");
            _z = Find("cartesianZ");
            _range = Find("sphericalRange");
            _azimuth = Find("sphericalAzimuth");
            _elevation = Find("sphericalElevation");
            _intensity = Find("intensity");
            _red = Find("colorRed");
            _green = Find("colorGreen");
            _blue = Find("colorBlue");
            _cartesianInvalid = Find("cartesianInvalidState");
            _sphericalInvalid = Find("sphericalInvalidState");
            _colourInvalid = Find("isColorInvalid");
            _intensityInvalid = Find("isIntensityInvalid");
            var cartesian = _x >= 0 && _y >= 0 && _z >= 0;
            var spherical = _range >= 0 && _azimuth >= 0 && _elevation >= 0;
            if (!cartesian && !spherical)
            {
                throw new InvalidDataException($"scan {scan.Index} has neither cartesian nor spherical coordinates");
            }
            if (!cartesian)
            {
                _x = _y = _z = -1;
            }
        }

        public void Run(CancellationToken cancel, Action<long> progress, out long bytes)
        {
            var stream = new LogicalStream(_owner, _scan.FileOffset, _checkCrc);
            var section = stream.Take(32);
            if (section[0] != 1)
            {
                throw new InvalidDataException($"scan {_scan.Index}: no CompressedVector section at {_scan.FileOffset}");
            }
            var sectionLength = BitConverter.ToInt64(section[8..16]);
            var dataPhysical = BitConverter.ToInt64(section[16..24]);
            // Logical positions: the section starts at its header; the data at dataPhysical.
            static long Logical(long physical) => physical / PageSize * Payload + physical % PageSize;
            var sectionStart = Logical(_scan.FileOffset);
            var dataStart = Logical(dataPhysical);
            var at = sectionStart + 32;
            if (dataStart > at)
            {
                stream.Skip(dataStart - at);
                at = dataStart;
            }
            var end = sectionStart + sectionLength;
            var lengths = new int[_fields.Length];
            long packets = 0;
            while (at < end && _records < _scan.RecordCount)
            {
                var head = stream.Take(4);
                var type = head[0];
                var length = BitConverter.ToUInt16(head[2..4]) + 1;
                if (length < 4 || at + length > end)
                {
                    throw new InvalidDataException($"scan {_scan.Index}: a packet of {length} bytes runs past its section");
                }
                if (type != 1)
                {
                    // An index packet (0) or an empty one (2): skipped by its length.
                    stream.Skip(length - 4);
                    at += length;
                    continue;
                }
                var body = stream.Take(length - 4);
                var streams = BitConverter.ToUInt16(body[0..2]);
                if (streams != _fields.Length)
                {
                    throw new InvalidDataException($"scan {_scan.Index}: a packet with {streams} byte streams for {_fields.Length} fields");
                }
                var offset = 2 + 2 * streams;
                for (var i = 0; i < streams; i++)
                {
                    lengths[i] = BitConverter.ToUInt16(body.Slice(2 + 2 * i, 2));
                }
                for (var i = 0; i < streams; i++)
                {
                    if (offset + lengths[i] > body.Length)
                    {
                        throw new InvalidDataException($"scan {_scan.Index}: a byte stream runs past its packet");
                    }
                    _fields[i].Append(body.Slice(offset, lengths[i]));
                    offset += lengths[i];
                }
                at += length;
                Emit();
                if (++packets % 64 == 0)
                {
                    cancel.ThrowIfCancellationRequested();
                    progress(stream.PhysicalRead);
                }
            }
            Emit();
            _result.BadPages += stream.BadPages;
            if (_records < _scan.RecordCount)
            {
                _result.Missing += _scan.RecordCount - _records;
            }
            bytes = stream.PhysicalRead;
        }

        /// <summary>The records every field has a value for, out to the batch.</summary>
        private void Emit()
        {
            var ready = long.MaxValue;
            foreach (var field in _fields)
            {
                if (!field.Constant && field.Kind != E57FieldKind.String)
                {
                    ready = Math.Min(ready, field.Available);
                }
            }
            if (ready == long.MaxValue)
            {
                ready = _scan.RecordCount - _records;
            }
            ready = Math.Min(ready, _scan.RecordCount - _records);
            var n = (int)ready;
            if (n <= 0)
            {
                return;
            }
            var pose = _scan.Rotation;
            var t = _scan.Translation;
            var spherical = _x < 0;
            var x = spherical ? _fields[_range] : _fields[_x];
            var y = spherical ? _fields[_azimuth] : _fields[_y];
            var z = spherical ? _fields[_elevation] : _fields[_z];
            var intensity = _intensity >= 0 ? _fields[_intensity] : null;
            var red = _red >= 0 ? _fields[_red] : null;
            var green = _green >= 0 ? _fields[_green] : null;
            var blue = _blue >= 0 ? _fields[_blue] : null;
            var cartesianInvalid = _cartesianInvalid >= 0 ? _fields[_cartesianInvalid] : null;
            var sphericalInvalid = _sphericalInvalid >= 0 ? _fields[_sphericalInvalid] : null;
            var colourInvalid = _colourInvalid >= 0 ? _fields[_colourInvalid] : null;
            var intensityInvalid = _intensityInvalid >= 0 ? _fields[_intensityInvalid] : null;
            var (iMin, iMax) = _scan.IntensityLimits ?? (intensity is null ? (0, 1) : intensity.Bounds);
            var iScale = iMax > iMin ? 1 / (iMax - iMin) : 1;
            var (cMin, cMax) = _scan.ColourLimits ?? (red is null ? (0, 255) : red.Bounds);
            var cScale = cMax > cMin ? 255 / (cMax - cMin) : 1;
            for (var i = 0; i < n; i++)
            {
                if ((cartesianInvalid is not null && cartesianInvalid.Value(i) != 0)
                    || (sphericalInvalid is not null && sphericalInvalid.Value(i) != 0))
                {
                    _result.Invalid++;
                    continue;
                }
                double px, py, pz;
                if (spherical)
                {
                    var range = x.Value(i);
                    var azimuth = y.Value(i);
                    var elevation = z.Value(i);
                    var flat = range * Math.Cos(elevation);
                    px = flat * Math.Cos(azimuth);
                    py = flat * Math.Sin(azimuth);
                    pz = range * Math.Sin(elevation);
                }
                else
                {
                    px = x.Value(i);
                    py = y.Value(i);
                    pz = z.Value(i);
                }
                if (!double.IsFinite(px) || !double.IsFinite(py) || !double.IsFinite(pz))
                {
                    _result.Invalid++;
                    continue;
                }
                if (px == 0 && py == 0 && pz == 0)
                {
                    // A return at exactly the scanner: an invalid point from a writer that has no field to say so.
                    _result.AtOrigin++;
                    continue;
                }
                var k = _batch.Count;
                _batch.X[k] = pose[0] * px + pose[1] * py + pose[2] * pz + t[0];
                _batch.Y[k] = pose[3] * px + pose[4] * py + pose[5] * pz + t[1];
                _batch.Z[k] = pose[6] * px + pose[7] * py + pose[8] * pz + t[2];
                _batch.Intensity[k] = intensity is null || (intensityInvalid is not null && intensityInvalid.Value(i) != 0)
                    ? float.NaN
                    : (float)Math.Clamp((intensity.Value(i) - iMin) * iScale, 0, 1);
                if (red is null || green is null || blue is null || (colourInvalid is not null && colourInvalid.Value(i) != 0))
                {
                    _batch.Red[k] = _batch.Green[k] = _batch.Blue[k] = -1;
                }
                else
                {
                    _batch.Red[k] = (short)Math.Clamp((red.Value(i) - cMin) * cScale, 0, 255);
                    _batch.Green[k] = (short)Math.Clamp((green.Value(i) - cMin) * cScale, 0, 255);
                    _batch.Blue[k] = (short)Math.Clamp((blue.Value(i) - cMin) * cScale, 0, 255);
                }
                _batch.Count++;
                _result.Points++;
                if (_batch.Count == PointBatch.Capacity)
                {
                    _sink(_batch);
                    _batch.Count = 0;
                }
            }
            foreach (var field in _fields)
            {
                field.Consume(n);
            }
            _records += n;
        }
    }

    /// <summary>One field's values, decoded from its byte stream as the packets bring it.</summary>
    private sealed class FieldDecoder
    {
        private readonly E57Field _field;
        private readonly long _total;
        private readonly int _bits;
        private readonly double _scale;
        private readonly double _offset;
        private byte[] _bytes = new byte[1 << 16];
        private int _byteStart;
        private int _byteEnd;
        private int _bitInByte;
        private double[] _values = new double[1 << 14];
        private int _count;
        private long _decoded;

        public E57FieldKind Kind => _field.Kind;
        public bool Constant { get; }
        public (double Min, double Max) Bounds { get; }

        public FieldDecoder(E57Field field, long total)
        {
            _field = field;
            _total = total;
            _scale = field.Kind == E57FieldKind.ScaledInteger ? field.Scale : 1;
            _offset = field.Kind == E57FieldKind.ScaledInteger ? field.Offset : 0;
            if (field.Kind is E57FieldKind.Integer or E57FieldKind.ScaledInteger)
            {
                var range = (ulong)(field.Maximum - field.Minimum);
                _bits = range == 0 ? 0 : 64 - System.Numerics.BitOperations.LeadingZeroCount(range);
                Constant = _bits == 0;
                Bounds = (field.Minimum * _scale + _offset, field.Maximum * _scale + _offset);
            }
            else
            {
                _bits = field.Kind == E57FieldKind.Single ? 32 : 64;
                Bounds = (field.FloatMinimum, field.FloatMaximum);
            }
        }

        public long Available => _count;

        /// <summary>The value of the i-th record not yet consumed.</summary>
        public double Value(int i) => Constant ? _field.Minimum * _scale + _offset : _values[i];

        public void Append(ReadOnlySpan<byte> data)
        {
            if (Constant || _field.Kind == E57FieldKind.String || data.Length == 0)
            {
                return;
            }
            if (_byteEnd + data.Length > _bytes.Length)
            {
                if (_byteStart > 0)
                {
                    Buffer.BlockCopy(_bytes, _byteStart, _bytes, 0, _byteEnd - _byteStart);
                    _byteEnd -= _byteStart;
                    _byteStart = 0;
                }
                if (_byteEnd + data.Length > _bytes.Length)
                {
                    Array.Resize(ref _bytes, Math.Max(_bytes.Length * 2, _byteEnd + data.Length));
                }
            }
            data.CopyTo(_bytes.AsSpan(_byteEnd));
            _byteEnd += data.Length;
            Decode();
        }

        private void Decode()
        {
            var left = _total - _decoded;
            var bitsAvailable = (long)(_byteEnd - _byteStart) * 8 - _bitInByte;
            var n = (int)Math.Min(left, bitsAvailable / _bits);
            if (n <= 0)
            {
                return;
            }
            if (_count + n > _values.Length)
            {
                Array.Resize(ref _values, Math.Max(_values.Length * 2, _count + n));
            }
            var values = _values.AsSpan(_count, n);
            var bytes = _bytes.AsSpan(_byteStart);
            switch (_field.Kind)
            {
                case E57FieldKind.Single:
                    for (var i = 0; i < n; i++)
                    {
                        values[i] = BitConverter.ToSingle(bytes.Slice(i * 4, 4));
                    }
                    _byteStart += n * 4;
                    break;
                case E57FieldKind.Double:
                    for (var i = 0; i < n; i++)
                    {
                        values[i] = BitConverter.ToDouble(bytes.Slice(i * 8, 8));
                    }
                    _byteStart += n * 8;
                    break;
                default:
                    var min = _field.Minimum;
                    if (_bits == 8 && _bitInByte == 0)
                    {
                        for (var i = 0; i < n; i++)
                        {
                            values[i] = (bytes[i] + min) * _scale + _offset;
                        }
                        _byteStart += n;
                    }
                    else if (_bits == 16 && _bitInByte == 0)
                    {
                        for (var i = 0; i < n; i++)
                        {
                            values[i] = (BitConverter.ToUInt16(bytes.Slice(i * 2, 2)) + min) * _scale + _offset;
                        }
                        _byteStart += n * 2;
                    }
                    else if (_bits == 32 && _bitInByte == 0)
                    {
                        for (var i = 0; i < n; i++)
                        {
                            values[i] = ((long)BitConverter.ToUInt32(bytes.Slice(i * 4, 4)) + min) * _scale + _offset;
                        }
                        _byteStart += n * 4;
                    }
                    else
                    {
                        // Any width: bits LSB first, one value after the other across byte boundaries.
                        long bit = _bitInByte;
                        var mask = _bits == 64 ? ulong.MaxValue : (1UL << _bits) - 1;
                        for (var i = 0; i < n; i++)
                        {
                            var at = (int)(bit >> 3);
                            var shift = (int)(bit & 7);
                            ulong raw = 0;
                            var need = (shift + _bits + 7) >> 3;
                            for (var b = 0; b < need && b < 8; b++)
                            {
                                raw |= (ulong)bytes[at + b] << (8 * b);
                            }
                            raw >>= shift;
                            if (need > 8)
                            {
                                raw |= (ulong)bytes[at + 8] << (64 - shift);
                            }
                            values[i] = ((long)(raw & mask) + min) * _scale + _offset;
                            bit += _bits;
                        }
                        _byteStart += (int)(bit >> 3);
                        _bitInByte = (int)(bit & 7);
                    }
                    break;
            }
            _count += n;
            _decoded += n;
        }

        /// <summary>The first n values are used: drop them.</summary>
        public void Consume(int n)
        {
            if (Constant || _field.Kind == E57FieldKind.String)
            {
                return;
            }
            var rest = _count - n;
            if (rest > 0)
            {
                Array.Copy(_values, n, _values, 0, rest);
            }
            _count = rest;
        }
    }
}

public enum E57FieldKind
{
    Single,
    Double,
    Integer,
    ScaledInteger,
    String,
}

/// <summary>A field of a scan's prototype. For an integer field Minimum/Maximum are the raw bounds that size its bits.</summary>
public sealed record E57Field(string Name, E57FieldKind Kind, long Minimum, long Maximum, double Scale, double Offset, double FloatMinimum, double FloatMaximum);

/// <summary>One scan: where its points are, what each record holds, and its pose (row-major rotation, translation).</summary>
public sealed record E57Scan(int Index, string Name, long FileOffset, long RecordCount, List<E57Field> Fields, double[] Rotation, double[] Translation,
    (double Min, double Max)? IntensityLimits, (double Min, double Max)? ColourLimits)
{
    public bool HasColour => Fields.Exists(f => f.Name == "colorRed");
    public bool HasIntensity => Fields.Exists(f => f.Name == "intensity");
}

/// <summary>A batch of points in world coordinates: intensity 0..1 or NaN, colour 0..255 or -1.</summary>
public sealed class PointBatch
{
    public const int Capacity = 65536;
    public readonly double[] X;
    public readonly double[] Y;
    public readonly double[] Z;
    public readonly float[] Intensity;
    public readonly short[] Red;
    public readonly short[] Green;
    public readonly short[] Blue;
    public int Count;

    public PointBatch(int capacity)
    {
        X = new double[capacity];
        Y = new double[capacity];
        Z = new double[capacity];
        Intensity = new float[capacity];
        Red = new short[capacity];
        Green = new short[capacity];
        Blue = new short[capacity];
    }
}

/// <summary>What a read of the points found.</summary>
public sealed class E57ReadResult
{
    public long Points;
    public long Invalid;
    public long AtOrigin;
    public long Missing;
    public long BadPages;
}
