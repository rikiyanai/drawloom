// A small MP4 file for H.264 pictures that each last the same time.
// Recording a canvas live held the first picture and dropped the last ones, so the loop jumped.
export type ClipPicture = { data: Uint8Array; key: boolean };
export type Clip = { width: number; height: number; durationMs: number; avcC: Uint8Array; pictures: ClipPicture[]; matrix?: number };

const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s: string) => [...s].map(c => c.charCodeAt(0));
const zeros = (n: number) => new Array<number>(n).fill(0);
const box = (name: string, ...parts: number[][]) => { const body = parts.flat(); return [...u32(body.length + 8), ...text(name), ...body]; };
const MATRIX = [1, 0, 0, 0, 1, 0, 0, 0, 0x4000].flatMap(n => u32(n * 0x10000));

export function clipMp4({ width, height, durationMs, avcC, pictures, matrix = 1 }: Clip): Uint8Array<ArrayBuffer> {
  if (!pictures.length || !pictures[0].key) throw new Error("The clip has no complete first picture.");
  const total = pictures.length * durationMs, keys = pictures.flatMap((p, i) => p.key ? [i + 1] : []);
  const ftyp = box("ftyp", text("isom"), u32(512), text("isomiso2avc1mp41"));
  const moov = (at: number) => box("moov",
    box("mvhd", zeros(12), u32(1000), u32(total), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
    box("trak",
      box("tkhd", u32(3), zeros(8), u32(1), zeros(4), u32(total), zeros(16), MATRIX, u32(width * 0x10000), u32(height * 0x10000)),
      box("mdia",
        box("mdhd", zeros(12), u32(1000), u32(total), u16(0x55c4), zeros(2)),
        box("hdlr", zeros(8), text("vide"), zeros(12), text("Head turn"), [0]),
        box("minf",
          box("vmhd", u32(1), zeros(8)),
          box("dinf", box("dref", zeros(4), u32(1), box("url ", u32(1)))),
          box("stbl",
            box("stsd", zeros(4), u32(1), box("avc1", zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(24), u16(0xffff), box("avcC", [...avcC]), box("colr", text("nclx"), u16(1), u16(1), u16(matrix), [0]))),
            box("stts", zeros(4), u32(1), u32(pictures.length), u32(durationMs)),
            box("stss", zeros(4), u32(keys.length), keys.flatMap(u32)),
            box("stsc", zeros(4), u32(1), u32(1), u32(pictures.length), u32(1)),
            box("stsz", zeros(8), u32(pictures.length), pictures.flatMap(p => u32(p.data.length))),
            box("stco", zeros(4), u32(1), u32(at)))))));
  const size = pictures.reduce((n, p) => n + p.data.length, 0), head = [...ftyp, ...moov(ftyp.length + moov(0).length + 8), ...u32(size + 8), ...text("mdat")];
  const file = new Uint8Array(head.length + size); file.set(head); let at = head.length;
  for (const p of pictures) { file.set(p.data, at); at += p.data.length; }
  return file;
}

/** Encodes the pictures in order, each lasting `durationMs`. Null when this browser cannot encode H.264. */
export async function encodeClip(pages: HTMLCanvasElement[], order: number[], durationMs: number, progress?: (done: number) => void): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof VideoEncoder === "undefined") return null;
  const { width, height } = pages[0], config: VideoEncoderConfig = { codec: "avc1.42E028", width, height, bitrate: 6_000_000, framerate: 1000 / durationMs, latencyMode: "quality", avc: { format: "avc" } };
  if (!(await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return null;
  const pictures: ClipPicture[] = []; let avcC: Uint8Array | null = null, matrix = 1, failure: unknown = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const description = meta?.decoderConfig?.description;
      if (description) avcC = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength).slice() : new Uint8Array(description).slice();
      // Said in the file, so that players do not guess and tint the skin. 6 is BT.601, 1 is BT.709.
      if (meta?.decoderConfig?.colorSpace?.matrix === "smpte170m") matrix = 6;
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); pictures.push({ data, key: chunk.type === "key" });
    },
    error(e) { failure = e; },
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < order.length && !failure; i++) {
      const frame = new VideoFrame(pages[order[i]], { timestamp: i * durationMs * 1000, duration: durationMs * 1000 });
      encoder.encode(frame, { keyFrame: i % Math.max(1, Math.round(1000 / durationMs)) === 0 }); frame.close();
      if (encoder.encodeQueueSize > 4) await new Promise(resolve => setTimeout(resolve, 10));
      progress?.(i + 1);
    }
    await encoder.flush();
  } catch (e) { failure ??= e; } finally { if (encoder.state !== "closed") encoder.close(); }
  if (failure || !avcC || pictures.length !== order.length) return null;
  return clipMp4({ width, height, durationMs, avcC, pictures, matrix });
}
