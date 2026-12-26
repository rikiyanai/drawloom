import test from 'node:test';
import { clipMp4 } from "../src/lib/export/clip-mp4";
import assert from 'node:assert/strict';
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { aboveBrows, chooseAngles, findTurn, freshName, headInPicture, keepPersonAt, pointsOffPerson, smoothMask, trimHairSpikes } from '../src/lib/capture/video-turn';
import type { TurnSample } from '../src/lib/capture/video-turn';
import { headContext, initializePlanes, readTurnYaws, solveFrame } from '../src/lib/planes/solve';
import { placePoint, placeTurn } from '../src/lib/planes/turn-registration';
import { assessCapture, CAPTURE_TARGETS, openTargetAt } from '../src/lib/capture/pose-session';
import { bodyOnView, poseOnView } from '../src/lib/capture/live-view';
import { buildTurnPacket, thereAndBack } from '../src/lib/export/turn';
import type { TurnAngle } from '../src/lib/export/turn';
import { transform } from '../src/lib/planes/types';
import { parseBackup, serializeBackup } from '../src/lib/capture/backup';
import type { StudySession } from '../src/lib/capture/study-store';

const sample = (time: number, yaw: number | null, more: Partial<TurnSample> = {}): TurnSample => ({ time, angles: yaw === null ? null : { yaw, pitch: 0, roll: 0 }, faceSize: .5, blink: 0, sharpness: 10, whole: true, ...more });
const sweep = (from: number, to: number, start: number, end: number, n = 40) => Array.from({ length: n }, (_, i) => sample(start + (end - start) * i / (n - 1), from + (to - from) * i / (n - 1)));

test('the widest one-way turn is found; a lost face, a cut or turning back ends it', () => {
  const samples = [...sweep(1, 61, 0, 5), ...sweep(58, 20, 5.1, 8), sample(8.1, null), ...sweep(-5, 25, 8.2, 11), sample(11.1, 70)];
  const turn = findTurn(samples)!; assert.equal(turn.start, 0); assert.equal(turn.end, 5); assert.deepEqual([turn.from, turn.to], [1, 61]);
  const reverse = findTurn(sweep(40, -40, 2, 9))!; assert.deepEqual([reverse.from, reverse.to], [40, -40]);
  assert.equal(findTurn(sweep(0, 15, 0, 4)), null); assert.equal(findTurn([]), null);
  assert.equal(findTurn(sweep(0, 60, 0, 4).map(s => ({ ...s, faceSize: .05 }))), null, 'a face too small to draw is not a turn');
});
test('a turn with the whole head in the picture beats a wider one that cuts it off', () => {
  const cut = sweep(-67, 51, 12, 19).map(s => ({ ...s, whole: false })), turn = findTurn([...sweep(1, 58, 0, 5), sample(6, null), ...cut])!;
  assert.deepEqual([turn.from, turn.to], [1, 58]); assert.equal(findTurn(cut)!.from, -67, 'a cut-off turn is still offered when there is no other');
  assert.ok(headInPicture({ cx: 560, cy: 900, size: 700 }, 0, 1080, 1920)); assert.ok(!headInPicture({ cx: 560, cy: 900, size: 800 }, -67, 1080, 1920), 'side view: the back of the head runs out on the right'); assert.ok(headInPicture({ cx: 460, cy: 900, size: 700 }, -67, 1080, 1920)); assert.ok(headInPicture({ cx: 540, cy: 900, size: 800 }, 0, 1080, 1920)); assert.ok(!headInPicture({ cx: 540, cy: 300, size: 800 }, 0, 1080, 1920)); assert.ok(!headInPicture({ cx: 200, cy: 900, size: 800 }, 0, 1080, 1920));
});
test('a slow clear turn beats a slightly wider one that is blurred by speed', () => {
  const turn = findTurn([...sweep(1, 58, 0, 5), sample(6, null), ...sweep(-67, -6, 12, 14.4, 13).map(s => ({ ...s, sharpness: 5 }))])!; assert.deepEqual([turn.from, turn.to], [1, 58]);
});
test('angles are even and in order, and a blurred or closed-eye frame loses to its neighbour', () => {
  const samples = sweep(0, 55, 0, 5, 111); samples[20].sharpness = 1; samples[40].blink = 1;
  const { chosen, skipped } = chooseAngles(samples, 12); assert.equal(chosen.length, 12); assert.deepEqual(skipped, []);
  chosen.forEach((c, i) => { assert.ok(Math.abs(c.yaw - i * 5) <= 2.6); if (i) assert.ok(c.time > chosen[i - 1].time); });
  assert.ok(!chosen.some(c => c.time === samples[20].time || c.time === samples[40].time));
});
test('an angle without a clear frame is named, and a hopeless stretch is refused', () => {
  const gap = sweep(0, 55, 0, 5, 111).map(s => s.angles!.yaw > 21 && s.angles!.yaw < 29 ? { ...s, angles: null } : s);
  const { chosen, skipped } = chooseAngles(gap, 12); assert.equal(chosen.length, 11); assert.deepEqual(skipped, [25]);
  assert.throws(() => chooseAngles(sweep(0, 10, 0, 5), 12), /less than 20°/); assert.throws(() => chooseAngles(sweep(0, 60, 0, 5, 8), 12), /fewer clear/); assert.throws(() => chooseAngles(gap, 3), /5–12/);
});
test('only the person whose face was found stays; another person is background', () => {
  const width = 12, labels = new Uint8Array(12 * 8); for (let y = 1; y < 7; y++) for (const x of [1, 2, 3, 8, 9, 10]) labels[y * width + x] = 1;
  const kept = keepPersonAt(labels, width, 8, { cx: 2, cy: 3, size: 4 }); assert.equal(kept.reduce((a, b) => a + b, 0), 18); assert.equal(kept[3 * width + 9], 0);
  assert.equal(keepPersonAt(labels, width, 8, { cx: 5.5, cy: 0, size: 1 }).some(Boolean), false);
});

test('smoothing drops a thin scrap and keeps the body where it was', () => {
  const w = 60, h = 40, labels = new Uint8Array(w * h); for (let y = 8; y < 40; y++) for (let x = 15; x < 40; x++) labels[y * w + x] = 1; for (let x = 40; x < 52; x++) labels[20 * w + x] = 1;
  const out = smoothMask(labels, w, h, 2); assert.equal(out[20 * w + 48], 0); assert.equal(out[25 * w + 27], 1); assert.equal(out[39 * w + 27], 1, 'the body still reaches the bottom of the picture');
  const count = out.reduce((a, b) => a + b, 0); assert.ok(Math.abs(count - 25 * 32) < 60, String(count));
});

test('a face reading that slid off the profile scores worse than one on the face', () => {
  const labels = new Uint8Array(40 * 40); for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) labels[y * 40 + x] = 1; const points = (dx: number) => Array.from({ length: 10 }, (_, i) => ({ x: 8 + i + dx, y: 10 + i }));
  assert.equal(pointsOffPerson(points(0), labels, 40, 40, 1), 0); assert.equal(pointsOffPerson(points(7), labels, 40, 40, 1), .4); assert.equal(pointsOffPerson([], labels, 40, 40, 1), 1);
});

// A head made of the tessellation's own points, seen by a camera that drifts, zooms and tilts.
const head = Array.from({ length: 478 }, (_, i) => { const t = i * 2.399963, y = 1 - 2 * (i + .5) / 478, r = Math.sqrt(1 - y * y); return { x: r * Math.cos(t), y: y * 1.2, z: -Math.abs(r * Math.sin(t)) }; });
Object.assign(head[234], { x: -1, y: 0, z: 0 }); Object.assign(head[454], { x: 1, y: 0, z: 0 }); Object.assign(head[10], { x: 0, y: -1.2, z: -.1 }); Object.assign(head[152], { x: 0, y: 1.2, z: -.1 }); Object.assign(head[9], { x: 0, y: -.35, z: -.95 }); Object.assign(head[2], { x: 0, y: .35, z: -1 }); Object.assign(head[172], { x: -.6, y: .8, z: -.3 }); Object.assign(head[397], { x: .6, y: .8, z: -.3 });
const camera = (yaw: number, size: number, x: number, y: number, tilt: number) => { const a = yaw * Math.PI / 180, r = tilt * Math.PI / 180;
  const landmarks = head.map(p => { const q = { x: Math.cos(a) * p.x + Math.sin(a) * p.z, y: p.y, z: -Math.sin(a) * p.x + Math.cos(a) * p.z }; return { x: x + size * (Math.cos(r) * q.x - Math.sin(r) * q.y), y: y + size * (Math.sin(r) * q.x + Math.cos(r) * q.y), z: size * q.z }; });
  return { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', yaw, pitch: 0, roll: tilt, capturedAt: 0, pose: { landmarks, blendShapes: {}, angles: { yaw, pitch: 0, roll: tilt }, matrix: [], bbox: { cx: x, cy: y, size: size * 3 }, imageWidth: 1000, imageHeight: 1400 } }; };
test('the head keeps one size, place and tilt while the camera drifts, and still turns', () => {
  assert.ok(FaceLandmarker.FACE_LANDMARKS_TESSELATION.length > 0);
  const session: StudySession = { id: 's', name: 's', layout: 'strip', order: ['frame-1', 'frame-2', 'frame-3'], shots: { 'frame-1': camera(0, 200, 500, 700, 0), 'frame-2': camera(25, 150, 420, 610, 7), 'frame-3': camera(50, 260, 560, 760, -5) } };
  const context = headContext(session), frames = session.order.map(id => solveFrame(context, initializePlanes(context), id)), placed = placeTurn(context, frames, 800, 1000);
  const see = (i: number, model: { x: number; y: number; z: number }) => placePoint(placed[i].matrix, transform(context.shots[session.order[i]].fit, model));
  const ball = frames[0].primitives.sphere, top = { x: ball.center.x + context.up.x * ball.radius, y: ball.center.y + context.up.y * ball.radius, z: ball.center.z + context.up.z * ball.radius };
  for (const i of [0, 1, 2]) {
    const c = see(i, ball.center), t = see(i, top); assert.ok(Math.hypot(c.x - 400, c.y - 360) < .01, `centre of ${i}`); assert.ok(Math.hypot(t.x - see(0, top).x, t.y - see(0, top).y) < .5, `size and tilt of ${i}`);
  }
  assert.ok(Math.abs(see(2, context.landmarks[9]).x - see(0, context.landmarks[9]).x) > 60, 'the face itself still moves across the page');
  const half = placeTurn(context, frames, 400, 500); assert.ok(Math.abs(half[1].matrix[4] * 2 - placed[1].matrix[4]) < 1e-6, 'preview and export show the same framing');
});
test('all angles together find the depth that one front photo got wrong', () => {
  const order = Array.from({ length: 6 }, (_, i) => `frame-${i + 1}`), shots = Object.fromEntries(order.map((id, i) => [id, camera(i * 12, 200, 500, 700, 0)]));
  // The front reading flattens the face: the true shape is known only from the other five.
  const flat = shots['frame-1'].pose.landmarks.map(p => ({ ...p, z: p.z * .6 })); shots['frame-1'] = { ...shots['frame-1'], pose: { ...shots['frame-1'].pose, landmarks: flat } };
  const session: StudySession = { id: 't', name: 't', layout: 'strip', order, shots }, one = headContext(session), all = headContext({ ...session, shots: { ...shots }, depth: 'turn' });
  const miss = (c: ReturnType<typeof headContext>) => { const fit = c.shots['frame-6'].fit, seen = shots['frame-6'].pose.landmarks; return [9, 2, 10, 152].reduce((n, i) => { const q = transform(fit, c.landmarks[i]); return n + Math.hypot(q.x - seen[i].x, q.y - seen[i].y); }, 0) / 4; };
  assert.ok(miss(all) < miss(one) * .4, `${miss(all)} against ${miss(one)}`);
  const round = parseBackup(serializeBackup({ ...session, depth: 'turn' })); assert.equal(round.depth, 'turn'); assert.equal(parseBackup(serializeBackup(session)).depth, undefined);
});
test('head directions stay even when single readings bunch up and leap', () => {
  const truth = Array.from({ length: 24 }, (_, i) => i * 3), wrong = truth.map(y => y < 40 ? y : y < 58 ? 40 + (y - 40) * .4 : 67), shots = truth.map((yaw, i) => { const { pose } = camera(yaw, 200 + i, 500 - i * 3, 700, 2); return { points: pose.landmarks, size: pose.bbox.size, yaw: wrong[i] }; });
  readTurnYaws(shots).forEach((yaw, i) => assert.ok(Math.abs(yaw - truth[i]) < 1, `${yaw} for ${truth[i]}`));
  const other = readTurnYaws(truth.map(yaw => { const { pose } = camera(-yaw, 200, 500, 700, 0); return { points: pose.landmarks, size: pose.bbox.size, yaw: -yaw }; })); assert.ok(Math.abs(other[23] + 69) < 1, 'turning the other way keeps its sign');
});
test('the turn file states how many angles it has and numbers them in order', async () => {
  // Node has no canvas; the pictures are blank here because only the file around them is tested.
  const ctx = new Proxy({}, { get: (_, key) => key === 'getImageData' || key === 'createImageData' ? (...size: number[]) => ({ data: new Uint8ClampedArray(size.at(-2)! * size.at(-1)! * 4) }) : () => ({ addColorStop() {} }), set: () => true });
  const before = globalThis.document; globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, toBlob: (done: (b: Blob) => void) => done(new Blob(['x'])) }) } as never;
  try {
    const order = ['a', 'b', 'c'], session: StudySession = { id: 's', name: 's', layout: 'strip', order, shots: Object.fromEntries(order.map((id, i) => [id, camera(i * 25, 200, 500, 700, 0)])) };
    const context = headContext(session), frames = order.map(id => solveFrame(context, initializePlanes(context), id)), at = placeTurn(context, frames, 80, 100);
    const angles = frames.map((frame, i) => ({ image: {}, frame, placement: at[i], angles: session.shots[order[i]] })) as unknown as TurnAngle[];
    const packet = await buildTurnPacket(angles, { sourceName: 's', width: 80, height: 100, durationMs: 100, shown: new Set() });
    assert.equal(packet.angleCount, 3); assert.deepEqual(packet.frames.map(f => [f.angle, f.shotId, Math.round(f.angles.yaw)]), [[1, 'a', 0], [2, 'b', 25], [3, 'c', 50]]);
  } finally { globalThis.document = before; }
});
test('there and back repeats no end frame', () => { assert.deepEqual(thereAndBack(4), [0, 1, 2, 3, 2, 1]); assert.deepEqual(thereAndBack(2), [0, 1]); });

test("the clip file keeps every picture for exactly the chosen time", () => {
  const pictures = Array.from({ length: 44 }, (_, i) => ({ data: new Uint8Array(5 + i).fill(i), key: i % 10 === 0 }));
  const file = clipMp4({ width: 800, height: 1000, durationMs: 100, avcC: new Uint8Array([1, 66, 224, 40, 255, 225]), pictures });
  const view = new DataView(file.buffer), found: Record<string, number> = {};
  const walk = (from: number, to: number) => { let at = from; while (at < to) { const size = view.getUint32(at), name = String.fromCharCode(...file.subarray(at + 4, at + 8)); assert.ok(size >= 8 && at + size <= to, `${name} fits its box`); found[name] = at + 8; if (["moov", "trak", "mdia", "minf", "stbl", "dinf"].includes(name)) walk(at + 8, at + size); at += size; } assert.equal(at, to); };
  walk(0, file.length);
  assert.equal(view.getUint32(found.mvhd + 12), 1000); assert.equal(view.getUint32(found.mvhd + 16), 4400);
  assert.deepEqual([4, 8, 12].map(n => view.getUint32(found.stts + n)), [1, 44, 100]);
  assert.equal(view.getUint32(found.stsz + 8), 44); assert.equal(view.getUint32(found.stss + 4), 5);
  let at = view.getUint32(found.stco + 8); assert.equal(at, found.mdat);
  pictures.forEach((p, i) => { assert.equal(view.getUint32(found.stsz + 12 + i * 4), p.data.length); assert.deepEqual(file.slice(at, at + p.data.length), p.data); at += p.data.length; });
  assert.equal(at, file.length);
  assert.throws(() => clipMp4({ width: 8, height: 8, durationMs: 100, avcC: new Uint8Array(), pictures: [] }), /first picture/);
});

test('a loose strand at the front of the hair leaves no spike, and the nose keeps its point', () => {
  const w = 160, h = 160, labels = new Uint8Array(w * h), set = (x: number, y: number) => { labels[y * w + x] = 1; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (Math.hypot(x - 70, y - 70) < 50) set(x, y);
    if (y >= 30 && y < 36 && x >= 70 && x < 138) set(x, y);        // a strand sticking out of the hair
    if (y >= 92 && y <= 100 && x >= 70 && x < 134 - Math.abs(y - 96) * 3) set(x, y); // a nose, just as thin
    if (Math.abs(y - 45) < 3 && x > 95) labels[y * w + x] = 0;     // a bite into the hair
  }
  const points: { x: number; y: number }[] = []; points[10] = { x: 70, y: 20 }; points[152] = { x: 70, y: 120 }; points[105] = { x: 50, y: 66 }; points[334] = { x: 90, y: 64 };
  const hair = aboveBrows(points); assert.equal(hair(70, 50), true); assert.equal(hair(70, 62), false);
  const out = trimHairSpikes(labels, w, h, 6, hair), at = (x: number, y: number) => out[y * w + x];
  assert.equal(at(130, 33), 0, 'the spike is gone'); assert.equal(at(104, 45), 1, 'the bite is filled'); assert.equal(at(70, 21), 1, 'the crown stays'); assert.equal(at(131, 96), 1, 'the nose is untouched');
  for (let y = 66; y < h; y++) for (let x = 0; x < w; x++) assert.equal(at(x, y), labels[y * w + x]);
  // Tilting the head tilts the limit with it.
  const tilted: { x: number; y: number }[] = []; for (const i of [10, 152, 105, 334]) tilted[i] = { x: -points[i].y, y: points[i].x }; assert.equal(aboveBrows(tilted)(-50, 70), true); assert.equal(aboveBrows(tilted)(-80, 70), false);
});

test('a second turn from the same video gets its own name', () => {
  assert.equal(freshName('Head turn', []), 'Head turn'); assert.equal(freshName('Head turn', ['Head turn', 'Head turn', 'Study 1']), 'Head turn 2'); assert.equal(freshName('Head turn', ['Head turn', 'Head turn 2']), 'Head turn 3');
});

test('a head close beside this one is removed before the hair is trimmed, and a loose strand stays', () => {
  const w = 300, h = 160, labels = new Uint8Array(w * h), fill = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) labels[y * w + x] = 1; };
  fill(40, 140, 20, 160); fill(144, 244, 20, 160); fill(60, 90, 1, 17);
  const face = { cx: 90, cy: 90, size: 100 }, hair = (_: number, y: number) => y < 60, count = (m: Uint8Array, x0: number) => { let n = 0; for (let i = 0; i < m.length; i++) if (m[i] && i % w >= x0) n++; return n; };
  assert.ok(count(keepPersonAt(trimHairSpikes(labels, w, h, 6, hair), w, h, face), 150) > 5000, 'the narrow gap is what joins the two');
  const alone = keepPersonAt(labels, w, h, face, 1500), out = keepPersonAt(trimHairSpikes(alone, w, h, 6, hair), w, h, face);
  assert.equal(alone[13 * w + 75], 1); assert.equal(count(out, 150), 0); assert.equal(out[13 * w + 75], 1, 'the strand is joined to the hair'); assert.equal(count(keepPersonAt(labels, w, h, face), 150), 0);
});

test('the camera view is a mirror; a recording keeps the sides of the face', () => {
  const pose = { landmarks: [{ x: 100, y: 50, z: 4 }], bbox: { cx: 300, cy: 100, size: 80 }, angles: { yaw: 30, pitch: 5, roll: 2 }, imageWidth: 400, imageHeight: 200 } as never;
  const view = { videoWidth: 400, videoHeight: 200, width: 200, height: 100 };
  const kept = poseOnView(pose, { ...view, mirror: false }), camera = poseOnView(pose, { ...view, mirror: true });
  assert.deepEqual(kept.landmarks[0], { x: 50, y: 25, z: 2 }); assert.deepEqual(kept.angles, { yaw: 30, pitch: 5, roll: 2 }); assert.equal(kept.bbox.cx, 150);
  assert.deepEqual(camera.landmarks[0], { x: 150, y: 25, z: 2 }); assert.deepEqual(camera.angles, { yaw: -30, pitch: 5, roll: -2 }); assert.equal(camera.bbox.cx, 50);
  assert.deepEqual([kept.imageWidth, camera.imageHeight], [200, 100]);
  const body = { landmarks: [{ x: 100, y: 50, z: 4, visibility: .9 }], imageWidth: 400, imageHeight: 200 } as never;
  assert.equal(bodyOnView(body, { ...view, mirror: false }).landmarks[0].x, 50); assert.equal(bodyOnView(body, { ...view, mirror: true }).landmarks[0].x, 150);
});

test('a recording fills whichever open angle the head is at', () => {
  const taken = new Set(['front']), has = (id: string) => taken.has(id);
  assert.equal(openTargetAt(28, has, 1), 2); assert.equal(openTargetAt(-52, has, 1), 3);
  assert.equal(openTargetAt(0, has, 1), 1, 'a saved angle is not taken again by itself');
  assert.equal(openTargetAt(0, has, 0), 0, 'an angle chosen to be taken again stays chosen');
  assert.equal(openTargetAt(43, has, 1), 1, 'between two angles nothing changes');
});

test('a recording may tilt a little more than a live pose, and its hints are about the moment', () => {
  const pose = (pitch: number) => ({ landmarks: [], blendShapes: {}, angles: { yaw: -30, pitch, roll: 9 }, bbox: { cx: 200, cy: 190, size: 200 }, matrix: [], imageWidth: 400, imageHeight: 400 }) as never;
  const good = { meanLuma: 120, darkFraction: .1, brightFraction: .1, sharpness: 12 }, target = CAPTURE_TARGETS[1];
  assert.equal(assessCapture(pose(-13), target, good, 1).message, 'Keep your head level');
  assert.equal(assessCapture(pose(-13), target, good, 1, true).ready, true);
  assert.equal(assessCapture(pose(-25), target, good, 1, true).message, 'Head tilted too far — try another moment');
  const near = { ...(pose(-5) as object), bbox: { cx: 200, cy: 190, size: 380 }, angles: { yaw: -30, pitch: -5, roll: 2 } } as never;
  assert.equal(assessCapture(near, target, good, 1).message, 'Move back'); assert.equal(assessCapture(near, target, good, 1, true).ready, true);
  assert.equal(assessCapture(pose(-13), target, good, 9, true).message, 'Stop the recording here to save it');
});
