/** Lossless contour records fit native Studio's metadata budget without
 * rounding corrected coordinates or silently dropping generated paths. */
export type PackedConstruction = { schema: 'drawloom.construction.deflate.v1';
  encoding: 'deflate-base64'; bytes: number; sha256: string; data: string };
const LIMIT = 8 * 1024 * 1024;
async function digest(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer))]
    .map(n => n.toString(16).padStart(2, '0')).join('');
}
export async function packConstruction(value: unknown): Promise<PackedConstruction | null> {
  if (value == null) return null;
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.length > LIMIT) throw Error('Photo construction metadata exceeds the 8 MiB source limit. Keep the full workspace.');
  const compressed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  let binary = '';
  for (const n of compressed) binary += String.fromCharCode(n);
  return { schema: 'drawloom.construction.deflate.v1', encoding: 'deflate-base64',
    bytes: bytes.length, sha256: await digest(bytes), data: btoa(binary) };
}
export async function unpackConstruction(value: PackedConstruction): Promise<unknown> {
  if (value.schema !== 'drawloom.construction.deflate.v1' || value.encoding !== 'deflate-base64' ||
      !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > LIMIT ||
      !/^[a-f0-9]{64}$/.test(value.sha256) || typeof value.data !== 'string' || value.data.length > 262144)
    throw Error('Invalid packed portrait construction.');
  const bytes = Uint8Array.from(atob(value.data), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = []; let count = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      count += next.value.length;
      if (count > value.bytes || count > LIMIT) throw Error('Packed portrait construction exceeds its declared size.');
      chunks.push(next.value);
    }
  } catch (error) { await reader.cancel(); throw error; }
  const plain = new Uint8Array(count); let offset = 0;
  for (const chunk of chunks) { plain.set(chunk, offset); offset += chunk.length; }
  if (count !== value.bytes || await digest(plain) !== value.sha256) throw Error('Packed portrait construction hash differs from its source.');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
}
