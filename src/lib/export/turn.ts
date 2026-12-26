import { drawPlanes } from '../planes/render';
import { edgesOverlay } from '../overlays/edges';
import type { PlanesFrame } from '../planes/solve';
import type { TurnPlacement } from '../planes/turn-registration';
import { encodePng } from './underdrawing';

// One head turn for Hatch Studio's animation frames: every angle carries the same layers, all on
// one page size, with the head already steadied. The frames never show anything outside the cut-out.
export const TURN_SCHEMA = 'drawloom.turn.v1';
export const TURN_MAX_BYTES = 40 * 1024 * 1024;
export const TURN_LAYERS = [
  { id: 'photo', name: 'Photo', kind: 'photo', category: 'source', enabled: false },
  { id: 'edges', name: 'Edges', kind: 'overlay', category: 'shape', enabled: true },
  { id: 'head-primitives', name: 'Ball + neck', kind: 'overlay', category: 'construction', enabled: true },
  { id: 'head-planes', name: 'Head planes', kind: 'overlay', category: 'construction', enabled: true },
] as const;
export type TurnLayerId = (typeof TURN_LAYERS)[number]['id'];
export type TurnAngle = { image: HTMLImageElement; frame: PlanesFrame; placement: TurnPlacement; angles: { yaw: number; pitch: number; roll: number } };

export function drawTurnLayer(angle: TurnAngle, id: TurnLayerId, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: id === 'edges' }); if (!ctx) throw new Error('Canvas 2D context unavailable');
  if (id === 'photo' || id === 'edges') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); }
  ctx.setTransform(...angle.placement.matrix); ctx.imageSmoothingQuality = 'high';
  if (id === 'photo' || id === 'edges') ctx.drawImage(angle.image, 0, 0);
  else drawPlanes(ctx, angle.frame, { part: id === 'head-primitives' ? 'primitives' : 'planes' });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (id !== 'edges') return canvas;
  const out = document.createElement('canvas'); out.width = width; out.height = height; const lines = out.getContext('2d', { willReadFrequently: true })!;
  edgesOverlay.render({ ctx: lines, image: canvas as unknown as HTMLImageElement, pose: null, bodyPose: null, width, height, params: { mode: 1, strength: 6, opacity: 1 } });
  // Light lines on black become see-through dark lines, so the other layers stay readable below.
  const pixels = lines.getImageData(0, 0, width, height), d = pixels.data;
  for (let i = 0; i < d.length; i += 4) { const strength = d[i]; d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = d[i + 3] ? Math.round(strength * 0.6) : 0; }
  lines.putImageData(pixels, 0, 0); return out;
}

export async function buildTurnPacket(angles: TurnAngle[], options: { sourceName: string; width: number; height: number; durationMs: number; shown: ReadonlySet<TurnLayerId>; progress?: (done: number) => void }) {
  if (angles.length < 2 || angles.length > 24) throw new Error('A turn needs 2–24 angles.');
  const { width, height, durationMs, shown } = options, frames = [];
  for (const [index, angle] of angles.entries()) {
    const layers = [];
    for (const { id, name, kind, category } of TURN_LAYERS) layers.push({ id, name, kind, category, enabled: shown.has(id), params: {}, inverted: id === 'edges', width, height, ...await encodePng(drawTurnLayer(angle, id, width, height)) });
    frames.push({ angle: index + 1, shotId: angle.frame.shotId, angles: { yaw: angle.angles.yaw, pitch: angle.angles.pitch, roll: angle.angles.roll }, placement: { scale: angle.placement.scale, angle: angle.placement.angle }, layers });
    options.progress?.(index + 1);
  }
  // The count and the numbers let Studio notice an angle that was lost or moved after this export.
  return { schema: TURN_SCHEMA, createdAt: new Date().toISOString(), sourceName: options.sourceName.slice(0, 60), width, height, durationMs, angleCount: frames.length, frames };
}
/** There-and-back order for a loop without a jump: 1 2 3 4 3 2. */
export const thereAndBack = (count: number) => [...Array(count).keys(), ...Array.from({ length: Math.max(0, count - 2) }, (_, i) => count - 2 - i)];
