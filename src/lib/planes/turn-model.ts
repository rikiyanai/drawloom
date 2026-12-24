import { solve3 } from './geometry';
import { fitSimilarity } from './register';
import type { Vec3 } from './types';

// The head's depth from every angle of a turn. One front photo only guesses how far the nose, lips
// and chin stand out; the side views show it. Each face point is placed where all the angles that
// can see it agree, starting from the front photo's guess and never moving far without evidence.
export const TURN_MODEL_MIN_SHOTS = 5;
const PRIOR = 0.4, HIDDEN = 0.03, ROUNDS = 6;

/** How much of the surface round each face point is turned toward the camera, 0 to 1. */
export function seenShare(model: Vec3[], seen: { x: number; y: number }[], triangles: [number, number, number][]): number[] {
  const area = (p: { x: number; y: number }[], [a, b, d]: number[]) => (p[b].x - p[a].x) * (p[d].y - p[a].y) - (p[b].y - p[a].y) * (p[d].x - p[a].x);
  const shown = new Float64Array(model.length), all = new Float64Array(model.length);
  for (const triangle of triangles) { const v = area(seen, triangle) * Math.sign(area(model, triangle)); for (const i of triangle) { all[i] += Math.abs(v); shown[i] += Math.max(0, v); } }
  return Array.from(shown, (v, i) => all[i] ? v / all[i] : 0.5);
}
export const turnWeights = (share: number[]) => share.slice(0, 468).map(v => v > 0.5 ? 1 : 0.2);

export function modelFromTurn(front: Vec3[], shots: Vec3[][], triangles: [number, number, number][]): Vec3[] {
  const shares = shots.map(points => seenShare(front, points, triangles));
  let model = front.map(p => ({ ...p }));
  for (let round = 0; round < ROUNDS; round++) {
    const fits = shots.map((points, k) => fitSimilarity(model.slice(0, 468), points.slice(0, 468), { weights: turnWeights(shares[k]) }));
    model = front.map((guess, i) => {
      const a = [[PRIOR, 0, 0], [0, PRIOR, 0], [0, 0, PRIOR]], b = [PRIOR * guess.x, PRIOR * guess.y, PRIOR * guess.z];
      fits.forEach((fit, k) => {
        const weight = shares[k][i] > 0.5 ? 1 : HIDDEN, p = shots[k][i], at = [(p.x - fit.translation.x) / fit.scale, (p.y - fit.translation.y) / fit.scale];
        for (const row of [0, 1]) { const r = fit.rotation.slice(row * 3, row * 3 + 3); for (let m = 0; m < 3; m++) { b[m] += weight * r[m] * at[row]; for (let n = 0; n < 3; n++) a[m][n] += weight * r[m] * r[n]; } }
      });
      return solve3(a, b);
    });
  }
  return model;
}
