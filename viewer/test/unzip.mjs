import assert from "node:assert/strict";
import { crc32 as zlibCrc, inflateRawSync } from "node:zlib";

/**
 * A zip read back the way a reader does: the directory at the end says where
 * each file is, and each file's own header must say the same. `[{ name, text, method }]`.
 */
export function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50, "the end record");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  assert.equal(at + view.getUint32(end + 12, true), end, "the directory ends where the end record starts");
  const decoder = new TextDecoder();
  const files = [];
  for (let n = 0; n < count; n++) {
    assert.equal(view.getUint32(at, true), 0x02014b50, "a directory entry");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // The file's own header: the same sizes and CRC before the data, no descriptor after it.
    assert.equal(view.getUint32(local, true), 0x04034b50, "a file header");
    assert.equal(view.getUint16(local + 6, true), 0x0800, "the name is flagged UTF-8, and nothing else is");
    assert.equal(view.getUint32(local + 14, true), crc);
    assert.equal(view.getUint32(local + 18, true), packed);
    assert.equal(view.getUint32(local + 22, true), size);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const stored = bytes.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(stored) : stored;
    assert.equal(data.length, size, name);
    assert.equal(zlibCrc(data), crc, name);
    files.push({ name, method, bytes: data, text: decoder.decode(data) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}
