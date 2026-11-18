using System;
using System.Buffers.Binary;
using System.Collections.Generic;

namespace Modellvisaren.Services.PointClouds;

/// <summary>
/// The point cloud file the viewer streams: MVPC, version 1. This is the
/// writing half; viewer/src/pointcloud/format.js is the reading half, and the
/// two must agree byte for byte (that file has the layout in full).
///
///   header      256 bytes at offset 0
///   payloads    one per node, 4-byte aligned
///   hierarchy   24 bytes per node, breadth-first (level, then path), at the end
///
/// A node's payload: n × (u16 x, y, z, intensity) in the node's own cube, then,
/// with <see cref="FlagColour"/>, n × (u8 r, g, b, a) with a = 255 where the point
/// has a colour of its own.
/// </summary>
public static class CloudFile
{
    public const uint Magic = 0x4350564d; // "MVPC"
    public const uint Version = 1;
    public const int HeaderBytes = 256;
    public const int NodeBytes = 24;
    public const int Sampling = 64;
    public const uint FlagColour = 1;
    public const uint FlagIntensity = 2;
    public const uint FlagPreview = 4;

    /// <summary>The format's name, for cache keys: a file of another version is never handed to the viewer.</summary>
    public const string Format = "mvpc-1";

    public static int BytesPerPoint(uint flags) => (flags & FlagColour) != 0 ? 12 : 8;

    public sealed class Header
    {
        public uint Flags;
        public long Points;
        public int Nodes;
        public double[] Root = new double[3];
        public double RootSize;
        public double[] BoundsMin = new double[3];
        public double[] BoundsMax = new double[3];
        public double[] FitMin = new double[3];
        public double[] FitMax = new double[3];
        public long HierarchyOffset;
        public long HierarchyBytes;
        public float IntensityLow;
        public float IntensityHigh = 1;
        public long SourcePoints;
        public long Skipped;
        public int MaxLevel;
    }

    public static byte[] WriteHeader(Header h)
    {
        var bytes = new byte[HeaderBytes];
        var s = bytes.AsSpan();
        BinaryPrimitives.WriteUInt32LittleEndian(s[0..], Magic);
        BinaryPrimitives.WriteUInt32LittleEndian(s[4..], Version);
        BinaryPrimitives.WriteUInt32LittleEndian(s[8..], HeaderBytes);
        BinaryPrimitives.WriteUInt32LittleEndian(s[12..], h.Flags);
        BinaryPrimitives.WriteInt64LittleEndian(s[16..], h.Points);
        BinaryPrimitives.WriteInt32LittleEndian(s[24..], h.Nodes);
        BinaryPrimitives.WriteInt32LittleEndian(s[28..], BytesPerPoint(h.Flags));
        void Put3(int at, double[] v)
        {
            for (var i = 0; i < 3; i++)
            {
                BinaryPrimitives.WriteDoubleLittleEndian(bytes.AsSpan(at + i * 8), v[i]);
            }
        }
        Put3(32, h.Root);
        BinaryPrimitives.WriteDoubleLittleEndian(s[56..], h.RootSize);
        Put3(64, h.BoundsMin);
        Put3(88, h.BoundsMax);
        Put3(112, h.FitMin);
        Put3(136, h.FitMax);
        BinaryPrimitives.WriteInt64LittleEndian(s[160..], h.HierarchyOffset);
        BinaryPrimitives.WriteInt64LittleEndian(s[168..], h.HierarchyBytes);
        BinaryPrimitives.WriteSingleLittleEndian(s[176..], h.IntensityLow);
        BinaryPrimitives.WriteSingleLittleEndian(s[180..], h.IntensityHigh);
        BinaryPrimitives.WriteDoubleLittleEndian(s[184..], h.RootSize / Sampling);
        BinaryPrimitives.WriteInt64LittleEndian(s[192..], h.SourcePoints);
        BinaryPrimitives.WriteInt64LittleEndian(s[200..], h.Skipped);
        BinaryPrimitives.WriteInt32LittleEndian(s[208..], h.MaxLevel);
        return bytes;
    }

    /// <summary>A node as the hierarchy holds it. Path: the octants from the root, 3 bits each, the root's 0.</summary>
    public struct Node
    {
        public int Level;
        public ulong Path;
        public long Offset;
        public int Count;
    }

    /// <summary>
    /// The hierarchy of `nodes`: sorted breadth-first (by level, then path, so a
    /// node's children are side by side in octant order), each with the octants
    /// it has children in and the index of its first child. The nodes are sorted
    /// in place.
    /// </summary>
    public static byte[] WriteHierarchy(List<Node> nodes)
    {
        nodes.Sort((a, b) => a.Level != b.Level ? a.Level.CompareTo(b.Level) : a.Path.CompareTo(b.Path));
        if (nodes.Count == 0 || nodes[0].Level != 0)
        {
            throw new InvalidOperationException("a point cloud's hierarchy needs its root");
        }
        var bytes = new byte[nodes.Count * NodeBytes];
        var s = bytes.AsSpan();
        // The children of the nodes of one level are the next level's nodes in the same order: walk both.
        var child = 1;
        for (var i = 0; i < nodes.Count; i++)
        {
            var node = nodes[i];
            while (child < nodes.Count && (nodes[child].Level < node.Level + 1
                || (nodes[child].Level == node.Level + 1 && (nodes[child].Path >> 3) < node.Path)))
            {
                child++;
            }
            var first = child;
            byte mask = 0;
            while (child < nodes.Count && nodes[child].Level == node.Level + 1 && (nodes[child].Path >> 3) == node.Path)
            {
                mask |= (byte)(1 << (int)(nodes[child].Path & 7));
                child++;
            }
            var at = i * NodeBytes;
            BinaryPrimitives.WriteInt64LittleEndian(s[at..], node.Offset);
            BinaryPrimitives.WriteInt32LittleEndian(s[(at + 8)..], node.Count);
            s[at + 12] = mask;
            s[at + 13] = (byte)node.Level;
            BinaryPrimitives.WriteInt32LittleEndian(s[(at + 16)..], mask == 0 ? 0 : first);
        }
        // Every node but the root must hang under one.
        var reachable = 1;
        for (var i = 0; i < nodes.Count; i++)
        {
            reachable += System.Numerics.BitOperations.PopCount(s[i * NodeBytes + 12]);
        }
        if (reachable != nodes.Count)
        {
            throw new InvalidOperationException($"a point cloud's hierarchy has {nodes.Count - reachable} nodes without a parent");
        }
        return bytes;
    }
}
