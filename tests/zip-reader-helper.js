import assert from 'node:assert/strict';
import { crc32 } from '../extension/lib/zip-writer.js';

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(bytes).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export async function readZipEntries(zipBytes) {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();
  const entries = new Map();

  let offset = 0;
  while (offset + 4 <= zipBytes.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig === 0x04034b50) {
      const flag = view.getUint16(offset + 6, true);
      assert.equal(flag & 0x0800, 0x0800, 'Expected UTF-8 flag');
      const method = view.getUint16(offset + 8, true);
      const expectedCrc = view.getUint32(offset + 14, true);
      const compSize = view.getUint32(offset + 18, true);
      const uncompSize = view.getUint32(offset + 22, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const name = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
      const dataStart = offset + 30 + nameLen + extraLen;
      const compData = zipBytes.subarray(dataStart, dataStart + compSize);
      const rawData = method === 8 ? await inflateRaw(compData) : new Uint8Array(compData);
      assert.equal(rawData.byteLength, uncompSize, `Size mismatch for ${name}`);
      assert.equal(crc32(rawData), expectedCrc, `CRC mismatch for ${name}`);
      entries.set(name, { method, data: rawData });
      offset = dataStart + compSize;
    } else if (sig === 0x02014b50) {
      break;
    } else {
      assert.fail(`Unexpected ZIP signature 0x${sig.toString(16)} at offset ${offset}`);
    }
  }

  const eocdOffset = zipBytes.byteLength - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'Missing EOCD signature');
  const cdCount = view.getUint16(eocdOffset + 10, true);
  assert.equal(cdCount, entries.size, 'EOCD entry count mismatch');
  return entries;
}

