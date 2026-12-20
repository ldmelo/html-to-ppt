import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, createZip } from '../extension/lib/zip-writer.js';
import { readZipEntries } from './zip-reader-helper.js';

test('crc32 matches standard IEEE test vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('createZip packs deflate-raw XML and stored PNG accurately', async () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><root>' + '<item name="teste">ação &amp; apresentação</item>'.repeat(10) + '</root>';
  const pngLike = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8]);

  const zip = await createZip([
    { name: 'xml/dados.xml', data: xml },
    { name: 'media/icon.png', data: pngLike, store: true },
  ]);

  const entries = await readZipEntries(zip);
  assert.equal(entries.size, 2);

  const xmlEntry = entries.get('xml/dados.xml');
  assert.ok(xmlEntry);
  assert.equal(xmlEntry.method, 8, 'XML should be deflate-raw compressed');
  assert.equal(new TextDecoder().decode(xmlEntry.data), xml);

  const pngEntry = entries.get('media/icon.png');
  assert.ok(pngEntry);
  assert.equal(pngEntry.method, 0, 'PNG should be stored uncompressed');
  assert.deepEqual(pngEntry.data, pngLike);
});
