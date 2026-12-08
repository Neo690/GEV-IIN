/**
 * Minimal single-entry ZIP reader for GDELT 2.0 export archives.
 *
 * GDELT publishes one deflated CSV per archive. The Node proxy inflates with
 * `node:zlib`; the mobile shell uses the browser's `DecompressionStream`. Both
 * sides share this header parser, so the archive layout is interpreted once.
 * The reader deliberately supports only the two compression methods GDELT
 * uses: stored (0) and deflate (8).
 *
 * @module layers/gdelt/zip
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const MAX_COMMENT_BYTES = 65_535;
/** One GDELT CSV is a few megabytes; this refuses a decompression bomb. */
export const MAX_ZIP_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;

function u16(view, offset) {
  return view.getUint16(offset, true);
}

function u32(view, offset) {
  return view.getUint32(offset, true);
}

function findCentralEntry(bytes, view) {
  const minimum = Math.max(0, bytes.byteLength - 22 - MAX_COMMENT_BYTES);
  for (let offset = bytes.byteLength - 22; offset >= minimum; offset -= 1) {
    if (u32(view, offset) !== END_OF_CENTRAL_DIRECTORY) continue;
    const entries = u16(view, offset + 10);
    const centralOffset = u32(view, offset + 16);
    if (entries < 1 || centralOffset + 46 > bytes.byteLength) return null;
    const cursor = centralOffset;
    if (u32(view, cursor) !== CENTRAL_HEADER) return null;
    const nameLength = u16(view, cursor + 28);
    const extraLength = u16(view, cursor + 30);
    const commentLength = u16(view, cursor + 32);
    if (
      cursor + 46 + nameLength + extraLength + commentLength >
      bytes.byteLength
    )
      return null;
    return {
      method: u16(view, cursor + 10),
      compressedSize: u32(view, cursor + 20),
      uncompressedSize: u32(view, cursor + 24),
      localOffset: u32(view, cursor + 42),
    };
  }
  return null;
}

/**
 * Read the first entry of a ZIP archive.
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {{name: string, method: number, compressed: Uint8Array,
 *   uncompressedSize: number}}
 */
export function readSingleZipEntry(input) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input);
  if (
    bytes.byteLength < 30 ||
    u32(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0) !==
      LOCAL_HEADER
  )
    throw new Error('Not a ZIP archive');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = u16(view, 6);
  const localMethod = u16(view, 8);
  let compressedSize = u32(view, 18);
  let uncompressedSize = u32(view, 22);
  const nameLength = u16(view, 26);
  const extraLength = u16(view, 28);
  let dataStart = 30 + nameLength + extraLength;
  let method = localMethod;

  // A data descriptor (flag bit 3) leaves the local sizes at zero. The
  // central directory then carries the authoritative sizes and local offset.
  if ((flags & 0x08) !== 0 || compressedSize === 0) {
    const central = findCentralEntry(bytes, view);
    if (central) {
      method = central.method;
      compressedSize = central.compressedSize;
      uncompressedSize = central.uncompressedSize;
      const localOffset = central.localOffset;
      if (localOffset + 30 > bytes.byteLength)
        throw new Error('Truncated ZIP local header');
      dataStart =
        localOffset +
        30 +
        u16(view, localOffset + 26) +
        u16(view, localOffset + 28);
    }
  }

  if (dataStart > bytes.byteLength) throw new Error('Truncated ZIP header');
  if (compressedSize === 0) compressedSize = bytes.byteLength - dataStart;
  if (dataStart + compressedSize > bytes.byteLength)
    throw new Error('Truncated ZIP entry');

  return {
    name: new TextDecoder().decode(bytes.subarray(30, 30 + nameLength)),
    method,
    compressed: bytes.subarray(dataStart, dataStart + compressedSize),
    uncompressedSize,
  };
}

/**
 * Inflate one GDELT archive in a browser or WebView. The caller provides no
 * Node modules, so this is safe in the standalone shell bundle.
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {Promise<string>} UTF-8 CSV text.
 */
export async function unzipSingleEntry(input) {
  const entry = readSingleZipEntry(input);
  if (entry.uncompressedSize > MAX_ZIP_UNCOMPRESSED_BYTES)
    throw new Error('ZIP entry too large');
  if (entry.method === 0) {
    if (entry.compressed.byteLength > MAX_ZIP_UNCOMPRESSED_BYTES)
      throw new Error('ZIP entry too large');
    return new TextDecoder().decode(entry.compressed);
  }
  if (entry.method !== 8)
    throw new Error(`Unsupported ZIP compression method ${entry.method}`);
  if (typeof DecompressionStream !== 'function')
    throw new Error('ZIP decompression is unavailable');
  const stream = new Response(entry.compressed).body.pipeThrough(
    new DecompressionStream('deflate-raw'),
  );
  const reader = new Response(stream).body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ZIP_UNCOMPRESSED_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('ZIP entry too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (entry.uncompressedSize && bytes.byteLength !== entry.uncompressedSize)
    throw new Error('ZIP entry size mismatch');
  return new TextDecoder().decode(bytes);
}
