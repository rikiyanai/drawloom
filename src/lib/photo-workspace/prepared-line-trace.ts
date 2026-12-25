import { newCanvas } from "./core";
import { tracePhoto, type TraceEvidence } from "./model-trace";
export { spellEvidence } from "./model-trace";
import { composeNativeWords, type NativeWord } from "./native-composition";

export type PreparedLineArea = {
  /** Left edge in native pixels and first native row on the page. */
  x: number;
  row: number;
  /** 128–640 px and at most 90 rows; the page itself may be larger. */
  width: number;
  rows: number;
};

/** Trace a line drawing that is already registered to the native page.
 * `darkInk` is white on black: the encoder thins every line to one pixel, so
 * irises and mouth corners need their dark areas put back after thinning.
 * Existing text outside `keepWithin` keeps its characters and positions, and a row whose
 * marks do not change keeps its exact bytes, spaces included. */
export async function tracePreparedLines(
  lines: HTMLCanvasElement,
  page: { width: number; height: number },
  area: PreparedLineArea,
  measure: (text: string) => number,
  options: {
    darkInk?: HTMLCanvasElement;
    lineThreshold?: number;
    avoidCharacters?: string;
    /** Weight of each candidate character's own ink on the guide; see tracePhoto. */
    fitWeight?: number;
    /** Marks expected on this page, in page pixels and rows; see tracePhoto. */
    prior?: { text: string; x: number; row: number }[];
    priorWeight?: number;
    onEvidence?: (evidence: TraceEvidence) => void;
    pageText?: string;
    keepWithin?: { x0: number; row0: number; x1: number; row1: number }[];
    onProgress?: (message: string, fraction?: number) => void;
    signal?: AbortSignal;
  } = {},
) {
  const { x, row, width, rows } = area;
  if (
    ![x, row, width, rows].every(Number.isInteger) ||
    width < 128 || width > 640 || rows < 1 || rows > 90 ||
    x < 0 || row < 0 || x + width > page.width || (row + rows) * 17 > page.height
  )
    throw Error("Choose an area of the page 128–640 px wide and at most 90 rows high.");
  // Keep the drawing's own resolution; the encoder does the only resampling.
  const crop = (source: HTMLCanvasElement, background: string) => {
    const sx = source.width / page.width, sy = source.height / page.height;
    const out = newCanvas(width * sx, rows * 17 * sy), c = out.getContext("2d")!;
    c.fillStyle = background;
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(source, -x * sx, -row * 17 * sy);
    return out;
  };
  const result = await tracePhoto(crop(lines, "white"), {
    width,
    rows,
    mode: "prepared-lines",
    lineThreshold: options.lineThreshold,
    avoidCharacters: options.avoidCharacters,
    fitWeight: options.fitWeight,
    prior: options.prior?.map((mark) => ({ ...mark, x: mark.x - x, row: mark.row - row })),
    priorWeight: options.priorWeight,
    onEvidence: options.onEvidence,
    postThinInk: options.darkInk && crop(options.darkInk, "black"),
    onProgress: options.onProgress,
    signal: options.signal,
  });
  const areas = options.keepWithin ?? [{ x0: x, row0: row, x1: x + width, row1: row + rows - 1 }];
  const words: NativeWord[] = [];
  result.text.split("\n").forEach((line, index) => {
    let pen = x;
    for (const char of line) {
      const w = measure(char), at = row + index;
      if (!/\s/u.test(char) && areas.some((a) => at >= a.row0 && at <= a.row1 && pen >= a.x0 && pen + w <= a.x1))
        words.push({ x: pen, row: at, text: char });
      pen += w;
    }
  });
  const composed = composeNativeWords(
    options.pageText ?? "",
    words,
    areas.map((a) => ({ x: a.x0, y: a.row0 * 17 + 0.5, width: a.x1 - a.x0, height: (a.row1 - a.row0 + 1) * 17 - 1 })),
    measure,
  );
  const text = keepUnchangedRows(options.pageText ?? "", composed, measure);
  return { ...result, traceText: result.text, text, area };
}

/** Composition spells every row's spaces again. Where the marks and their places are the
 * same as before, the row goes back to the bytes it had. */
export function keepUnchangedRows(before: string, after: string, measure: (text: string) => number) {
  const marks = (line: string) => {
    let pen = 0, key = "";
    for (const char of line) {
      if (!/\s/u.test(char)) key += `${pen}${char};`;
      pen += measure(char);
    }
    return key;
  };
  const old = before.split("\n");
  return after.split("\n").map((line, i) => i < old.length && marks(old[i]) === marks(line) ? old[i] : line).join("\n");
}
