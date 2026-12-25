// Picking one clean head turn out of a video: which stretch, and which frames.
// Pure decisions only; reading the video is src/lib/capture/video-reader.ts.
export type TurnSample = { time: number; angles: { yaw: number; pitch: number; roll: number } | null; faceSize: number; blink: number; sharpness: number; whole: boolean; points?: { x: number; y: number; z: number }[]; size?: number };
export type TurnStretch = { start: number; end: number; from: number; to: number };
export type TurnChoice = { time: number; yaw: number };

export const MIN_ANGLES = 5, MAX_ANGLES = 12, MIN_TURN_DEGREES = 20;
const MIN_FACE = 0.12, BACKTRACK = 5, JUMP = 18;
const usable = (s: TurnSample) => !!s.angles && s.faceSize >= MIN_FACE;

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
/** Room for the hair, chin and ears around the found face, inside the picture. As the face turns
 *  to one side (negative yaw: screen left), the back of the skull comes out on the other. */
export function headInPicture(box: { cx: number; cy: number; size: number }, yaw: number, width: number, height: number) {
  const back = Math.sin(yaw * Math.PI / 180) * 0.32, left = 0.42 + Math.max(0, back), right = 0.42 + Math.max(0, -back);
  return box.cy - box.size * 0.55 >= 0 && box.cy + box.size * 0.42 <= height && box.cx - box.size * left >= 0 && box.cx + box.size * right <= width;
}

/** The widest one-way turn with a face in every sample. Null when no stretch reaches 20°.
 *  A turn that keeps the whole head in the picture always beats one that cuts it off. */
export function findTurn(samples: TurnSample[]): TurnStretch | null {
  return widest(samples, s => usable(s) && s.whole) ?? widest(samples, usable);
}
function widest(samples: TurnSample[], fits: (s: TurnSample) => boolean): TurnStretch | null {
  let best: (TurnStretch & { score: number }) | null = null;
  const clear = middle(samples.filter(usable).map(s => s.sharpness));
  for (let i = 0; i < samples.length; i++) {
    if (!fits(samples[i])) continue;
    for (const sign of [1, -1]) {
      const from = samples[i].angles!.yaw;
      let peak = 0, end = i, previous = from;
      for (let j = i + 1; j < samples.length && fits(samples[j]); j++) {
        const yaw = samples[j].angles!.yaw, turned = sign * (yaw - from);
        // A leap between neighbours is a lost track or a cut, not a turn.
        if (Math.abs(yaw - previous) > JUMP || turned < peak - BACKTRACK) break;
        previous = yaw;
        if (turned > peak) { peak = turned; end = j; }
      }
      if (peak < MIN_TURN_DEGREES) continue;
      // A quick turn is a blurred one, so width counts only as far as the frames are sharp.
      // The small charge for time trims the ends where the head stands still.
      const score = peak * Math.min(1, middle(samples.slice(i, end + 1).map(s => s.sharpness)) / (clear || 1)) - 0.5 * (samples[end].time - samples[i].time);
      if (!best || score > best.score) best = { start: samples[i].time, end: samples[end].time, from, to: samples[end].angles!.yaw, score };
    }
  }
  return best && { start: best.start, end: best.end, from: best.from, to: best.to };
}

/** Each angle read from the line through its neighbours within 0.4 s. */
function steady(samples: TurnSample[]): TurnSample[] {
  return samples.map(s => {
    const near = samples.filter(n => Math.abs(n.time - s.time) <= 0.4); let t = 0, y = 0, ty = 0, tt = 0;
    for (const n of near) { t += n.time / near.length; y += n.angles!.yaw / near.length; }
    for (const n of near) { ty += (n.time - t) * (n.angles!.yaw - y); tt += (n.time - t) ** 2; }
    return { ...s, angles: { ...s.angles!, yaw: y + (tt > 1e-9 && near.length > 3 ? ty / tt : 0) * (s.time - t) } };
  });
}

/** Evenly spaced angles between the two ends, in turning order. Blurred and closed-eye frames lose
 *  to a clearer neighbour; `skipped` lists the angles for which no frame was good enough. */
export function chooseAngles(samples: TurnSample[], count: number): { chosen: TurnChoice[]; skipped: number[] } {
  if (!Number.isInteger(count) || count < MIN_ANGLES || count > MAX_ANGLES) throw new Error(`Choose ${MIN_ANGLES}–${MAX_ANGLES} angles.`);
  // Single readings wobble by several degrees near a side view; the turn itself does not.
  const good = steady(samples.filter(usable));
  if (good.length < count) throw new Error("There are fewer clear face frames in this stretch than angles asked for. Choose a longer stretch or fewer angles.");
  const from = good[0].angles!.yaw, to = good[good.length - 1].angles!.yaw, step = (to - from) / (count - 1);
  if (Math.abs(to - from) < MIN_TURN_DEGREES) throw new Error("The head turns less than 20° in this stretch. Move the start and end further apart.");
  const sharp = middle(good.map(s => s.sharpness));
  const chosen: TurnChoice[] = [], skipped: number[] = [];
  for (let i = 0; i < count; i++) {
    const target = from + step * i, after = chosen.length ? chosen[chosen.length - 1].time : -Infinity;
    let best: TurnSample | null = null, cost = Infinity;
    for (const s of good) {
      if (s.time <= after) continue;
      const miss = Math.abs(s.angles!.yaw - target) / Math.abs(step);
      if (miss > 0.6 || s.sharpness < sharp * 0.45) continue;
      const c = miss + 0.7 * Math.max(0, 1 - s.sharpness / sharp) + 0.8 * Math.max(0, s.blink - 0.4) + (s.whole ? 0 : 0.6);
      if (c < cost) { cost = c; best = s; }
    }
    if (best) chosen.push({ time: best.time, yaw: best.angles!.yaw }); else skipped.push(Math.round(target));
  }
  if (chosen.length < MIN_ANGLES) throw new Error("Too few sharp frames show the face in this stretch. Choose another stretch or a steadier video.");
  return { chosen, skipped };
}

/** Keep the one person the found face belongs to; a second person in the room is background.
 *  Separate pieces of up to `scraps` pixels stay as well, for a step that still has to join loose hair. */
export function keepPersonAt(labels: Uint8Array, width: number, height: number, face: { cx: number; cy: number; size: number }, scraps = 0): Uint8Array {
  const out = new Uint8Array(labels.length), queue: number[] = [], radius = Math.max(1, face.size * 0.2);
  for (let y = Math.max(0, Math.floor(face.cy - radius)); y <= Math.min(height - 1, face.cy + radius); y++)
    for (let x = Math.max(0, Math.floor(face.cx - radius)); x <= Math.min(width - 1, face.cx + radius); x++) {
      const i = y * width + x; if (labels[i] && !out[i]) { out[i] = 1; queue.push(i); }
    }
  const spread = (piece: number[] | null) => {
    while (queue.length) {
      const i = queue.pop()!, x = i % width; piece?.push(i);
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width])
        if (j >= 0 && j < labels.length && labels[j] && !out[j]) { out[j] = 1; queue.push(j); }
    }
  };
  spread(null);
  if (scraps > 0) {
    const others: number[][] = [];
    for (let i = 0; i < labels.length; i++) if (labels[i] && !out[i]) { const piece: number[] = []; out[i] = 1; queue.push(i); spread(piece); if (piece.length > scraps) others.push(piece); }
    for (const piece of others) for (const i of piece) out[i] = 0;
  }
  return out;
}

/** A clean outline: each point takes the vote of its neighbourhood. This rounds off the steps of the
 *  small mask and drops thin scraps of the room that cling to the person. */
export function smoothMask(labels: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const r = Math.max(1, Math.round(radius));
  let from: Float32Array = Float32Array.from(labels);
  for (const [length, count, step, next] of [[width, height, 1, width], [height, width, width, 1], [width, height, 1, width], [height, width, width, 1]]) {
    const to = new Float32Array(from.length);
    for (let line = 0; line < count; line++) {
      const at = (i: number) => from[line * next + Math.min(length - 1, Math.max(0, i)) * step];
      let sum = 0; for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < length; i++) { to[line * next + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
    from = to;
  }
  return Uint8Array.from(from, v => v > 0.55 ? 1 : 0);
}

/** Squared distance from every pixel to the nearest one where `labels` equals `value` (exact, two passes). */
function distanceTo(labels: Uint8Array, value: 0 | 1, width: number, height: number): Float64Array {
  const FAR = 1e12, out = new Float64Array(labels.length); for (let i = 0; i < out.length; i++) out[i] = labels[i] === value ? 0 : FAR;
  const side = Math.max(width, height);
  const f = new Float64Array(side), v = new Int32Array(side), z = new Float64Array(side + 1);
  for (const [length, count, step, next] of [[height, width, width, 1], [width, height, 1, width]]) for (let line = 0; line < count; line++) {
    let k = -1;
    for (let q = 0; q < length; q++) {
      f[q] = out[line * next + q * step]; if (f[q] >= FAR) continue;
      let s = -Infinity;
      while (k >= 0) { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); if (s > z[k]) break; k--; s = -Infinity; }
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    if (k < 0) continue;
    for (let q = 0, at = 0; q < length; q++) { while (at < k && z[at + 1] < q) at++; const p = v[at]; out[line * next + q * step] = (q - p) * (q - p) + f[p]; }
  }
  return out;
}

/** The person finder cuts through loose strands at the front of the hair and leaves a spike with a bite
 *  behind it. Cut spikes and fill bites narrower than twice `radius`, only where `inHair` says so: the
 *  same step on a nose, lips or chin would blunt the profile. */
export function trimHairSpikes(labels: Uint8Array, width: number, height: number, radius: number, inHair: (x: number, y: number) => boolean): Uint8Array {
  // Only the hair and what can reach it are worked on; a whole phone frame is ten times larger.
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (labels[y * width + x] && inHair(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const out = labels.slice(); if (x1 < 0) return out;
  const r = Math.max(1, radius), reach = Math.ceil(r * 4) + 1;
  x0 = Math.max(0, x0 - reach); y0 = Math.max(0, y0 - reach); x1 = Math.min(width - 1, x1 + reach); y1 = Math.min(height - 1, y1 + reach);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, part = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) part.set(labels.subarray((y + y0) * width + x0, (y + y0) * width + x0 + w), y * w);
  const shrink = (m: Uint8Array) => Uint8Array.from(distanceTo(m, 0, w, h), d => d > r * r ? 1 : 0), grow = (m: Uint8Array) => Uint8Array.from(distanceTo(m, 1, w, h), d => d <= r * r ? 1 : 0);
  const even = shrink(grow(grow(shrink(part))));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inHair(x + x0, y + y0)) out[(y + y0) * width + x + x0] = even[y * w + x];
  return out;
}

/** True above the brows, measured along the head's own up direction (MediaPipe points 10, 152, 105, 334). */
export function aboveBrows(points: { x: number; y: number }[]): (x: number, y: number) => boolean {
  const top = points[10], chin = points[152], ux = top.x - chin.x, uy = top.y - chin.y, size = Math.hypot(ux, uy) || 1;
  const up = (x: number, y: number) => (x * ux + y * uy) / size, line = Math.max(up(points[105].x, points[105].y), up(points[334].x, points[334].y)) + size * 0.04;
  return (x, y) => up(x, y) > line;
}

/** Share of face points lying off the cut-out person. A face point cannot be in the air beside the
 *  face, so this tells a good reading of a side view from one that slid off the profile. */
export function pointsOffPerson(points: { x: number; y: number }[], labels: Uint8Array, width: number, height: number, slack: number): number {
  let off = 0; const r = Math.max(1, slack);
  for (const p of points) {
    let on = false;
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) { const x = Math.round(p.x + dx), y = Math.round(p.y + dy); if (x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x]) { on = true; break; } }
    if (!on) off++;
  }
  return points.length ? off / points.length : 1;
}

/** A name no saved study has yet, so two turns from the same video can be told apart in the list. */
export function freshName(base: string, taken: readonly string[]): string {
  let name = base; for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`; return name;
}
