import { dot } from './geometry';
import { rotate, transform } from './types';
import type { HeadContext, PlanesFrame } from './solve';

// One steady head through a turn. A hand-held camera changes the head's size, place and tilt from
// frame to frame; the shared 3D head says by how much, so each picture is moved back by exactly that.
// The head keeps turning: only the camera's drift is removed.
export type TurnPlacement = { shotId: string; scale: number; angle: number; matrix: [number, number, number, number, number, number] };
export const TURN_WIDTH = 800, TURN_HEIGHT = 1000;
// The construction ball's radius and place on the page: room for the hair, the back of the head in
// a side view on either hand, and the neck.
const BALL = 0.215, CENTRE = { x: 0.5, y: 0.36 };

const lean = (c: HeadContext, shotId: string) => { const up = rotate(c.shots[shotId].fit.rotation, c.up); return Math.atan2(up.x, -up.y); };

/** Pixels per model unit of the side of the face this picture shows. The 3D fit alone reads a side
 *  view too small: it averages in the hidden half, which is further from the camera. Heights along
 *  the head's own upright are used because turning does not change them. */
function headSize(c: HeadContext, shotId: string) {
  const { fit, pose } = c.shots[shotId], seen = pose.landmarks, model = c.landmarks, up = rotate(fit.rotation, c.up), flat = Math.hypot(up.x, up.y), weight = new Float64Array(468);
  const area = (p: { x: number; y: number }[], [a, b, d]: number[]) => (p[b].x - p[a].x) * (p[d].y - p[a].y) - (p[b].y - p[a].y) * (p[d].x - p[a].x);
  for (const triangle of c.triangles) { const shown = area(seen, triangle) * Math.sign(area(model, triangle)); if (shown > 0) for (const i of triangle) if (i < 468) weight[i] += shown; }
  const height = (i: number) => dot(model[i], c.up), high = (i: number) => (seen[i].x * up.x + seen[i].y * up.y) / flat;
  let total = 0, x = 0, y = 0, top = 0, base = 0;
  for (let i = 0; i < 468; i++) { total += weight[i]; x += weight[i] * height(i); y += weight[i] * high(i); }
  if (!(total > 0) || flat < 0.2) return fit.scale;
  for (let i = 0; i < 468; i++) { const h = height(i) - x / total; top += weight[i] * h * (high(i) - y / total); base += weight[i] * h * h; }
  const size = top / base / flat;
  // A measure far from the fit means bad landmarks, not a bigger head.
  return Number.isFinite(size) ? Math.min(1.15, Math.max(0.87, size / fit.scale)) * fit.scale : fit.scale;
}

export function placeTurn(context: HeadContext, frames: PlanesFrame[], width = TURN_WIDTH, height = TURN_HEIGHT): TurnPlacement[] {
  const reference = lean(context, context.refShotId);
  return frames.map(frame => {
    const fit = context.shots[frame.shotId].fit, ball = frame.primitives.sphere;
    const centre = transform(fit, ball.center), scale = BALL * width / (ball.radius * headSize(context, frame.shotId)), angle = reference - lean(context, frame.shotId);
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    return { shotId: frame.shotId, scale, angle, matrix: [c, s, -s, c, CENTRE.x * width - c * centre.x + s * centre.y, CENTRE.y * height - s * centre.x - c * centre.y] };
  });
}
export const placePoint = (m: TurnPlacement['matrix'], p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
