import { FACE_OVAL, LEFT_EYE, RIGHT_EYE, LEFT_BROW, RIGHT_BROW, NOSE_BRIDGE, NOSE_BOTTOM, LIPS_INNER } from '../pose/landmarks';
import { inPolygon } from '../planes/geometry';
import type { NativeGlyph, NativePortrait, PortraitPose, PortraitSettings } from './types';

type Point = { x: number; y: number; z?: number };
type Word = { x: number; row: number; text: string; owner: string; priority: number };
export type PhotoField = { width: number; height: number; rgba: Uint8ClampedArray; mask: Uint8Array; maskWidth: number; maskHeight: number };

// Only native full spaces with interleaved single half spaces. The completed
// row is the authority: GPU instance positions are decoded from this same text.
export function nativeSpaces(distance: number): string {
  if (distance < 3) return '';
  let best = '', error = Math.abs(distance);
  for (let full = 0; full <= Math.ceil(distance / 11) + 1; full++) {
    for (const half of [Math.max(0, Math.min(full, Math.round((distance - full * 11) / 5)))]) {
      const d = Math.abs(full * 11 + half * 5 - distance);
      if (d < error) { best = '　 '.repeat(half) + '　'.repeat(full - half); error = d; }
    }
  }
  return best;
}

export function compilePortrait(photo: PhotoField, pose: PortraitPose, settings: PortraitSettings, measure: (text: string) => number): NativePortrait {
  const l = pose.landmarks, size = pose.bbox.size;
  const faceTop = Math.min(...FACE_OVAL.map(i => l[i].y));
  const crop = { x: Math.max(0, pose.bbox.cx - size * .7), y: Math.max(0, faceTop - size * .28), width: 0, height: 0 };
  crop.width = Math.min(photo.width - crop.x, size * 1.4);
  crop.height = Math.min(photo.height - crop.y, l[152].y + size * .4 - crop.y);
  const scale = (settings.rows * 17 - 34) / crop.height;
  const width = Math.ceil(crop.width * scale + 32), height = settings.rows * 17;
  const project = (p: Point): Point => ({ x: (p.x - crop.x) * scale + 16, y: (p.y - crop.y) * scale + 17, z: p.z });
  const source = (x: number, y: number) => ({ x: (x - 16) / scale + crop.x, y: (y - 17) / scale + crop.y });
  const landmark = (ids: number[]) => ids.map(i => project(l[i]));
  const oval = landmark(FACE_OVAL);
  const sample = (x: number, y: number) => {
    const p = source(x, y), ix = Math.max(0, Math.min(photo.width - 1, Math.round(p.x))), iy = Math.max(0, Math.min(photo.height - 1, Math.round(p.y)));
    const at = (iy * photo.width + ix) * 4, mx = Math.min(photo.maskWidth - 1, Math.floor(ix / photo.width * photo.maskWidth)), my = Math.min(photo.maskHeight - 1, Math.floor(iy / photo.height * photo.maskHeight));
    return { person: photo.mask[my * photo.maskWidth + mx] > 0, light: Math.max(0, Math.min(1, (.299 * photo.rgba[at] + .587 * photo.rgba[at + 1] + .114 * photo.rgba[at + 2]) / 255 + settings.exposure * .25)) };
  };
  const words: Word[] = [], groups = new Map<string, { id: string; role: string; marks: number }>();
  const add = (x: number, row: number, text: string, owner: string, priority: number, role = owner) => {
    if (row < 0 || row >= settings.rows || x < 0 || x >= width - 4 || !text.trim()) return;
    groups.set(owner, groups.get(owner) ?? { id: owner, role, marks: 0 });
    words.push({ x, row, text, owner, priority });
  };
  // One vocabulary is chosen for a monotone span, then extended over its rows.
  // Caps, returns and adjoining spans are compiled together; no pixel-density
  // alphabet, glyph search or frame-time respelling is involved.
  function path(points: Point[], owner: string, priority: number, role = owner) {
    for (let i = 1; i < points.length; ) {
      const begin = i - 1, sign = Math.sign(points[i].y - points[begin].y);
      let end = i;
      while (end + 1 < points.length && Math.sign(points[end + 1].y - points[end].y) === sign) end++;
      const a = points[begin], b = points[end], dy = b.y - a.y, dx = b.x - a.x;
      if (Math.abs(dy) < 10) {
        const left = Math.min(a.x, b.x), span = Math.abs(dx), row = Math.round((a.y + b.y) / 34);
        const unit = owner.includes('brow') ? 'ｰ' : '‐';
        add(left, row, unit.repeat(Math.max(1, Math.round(span / measure(unit)))), owner, priority, role);
      } else {
        const first = Math.ceil(Math.min(a.y, b.y) / 17), last = Math.floor(Math.max(a.y, b.y) / 17);
        for (let row = first; row <= last; row++) {
          const y = row * 17 + 8; let p = a, q = b;
          for (let j = begin; j < end; j++) if (y >= Math.min(points[j].y, points[j + 1].y) && y <= Math.max(points[j].y, points[j + 1].y)) { p = points[j]; q = points[j + 1]; break; }
          const t = Math.max(0, Math.min(1, (y - p.y) / (q.y - p.y || 1)));
          const step = (q.x - p.x) / (q.y - p.y || 1) * 17, slope = Math.abs(step), right = step > 0;
          const unit = slope > 12 ? (right ? '＼' : '／') : slope > 6 ? (right ? 'ヽ' : 'ﾉ') : slope > 2 ? (right ? '丶' : '丿') : 'l';
          add(p.x + (q.x - p.x) * t - measure(unit) / 2, row, unit, owner, priority, role);
        }
      }
      i = end + 1;
    }
  }
  const protectedAreas: { x: number; y: number; rx: number; ry: number }[] = [];
  const protect = (points: Point[], extra: number) => {
    const xs = points.map(p => p.x), ys = points.map(p => p.y), a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys);
    protectedAreas.push({ x: (a + b) / 2, y: (c + d) / 2, rx: (b - a) / 2 + extra, ry: (d - c) / 2 + extra });
  };
  const paper = (x: number, y: number) => protectedAreas.some(p => ((x - p.x) / p.rx) ** 2 + ((y - p.y) / p.ry) ** 2 < 1);
  for (const [side, indices, iris] of [['left', LEFT_EYE, 468], ['right', RIGHT_EYE, 473]] as const) {
    const eye = landmark([...indices]);
    const xs = eye.map(p => p.x), ys = eye.map(p => p.y), eyeWidth = Math.max(...xs) - Math.min(...xs);
    // A collapsed far-side eye is left to its visible lid; do not invent a
    // mirrored full eye at profile. These are detector-based estimates.
    const visible = eyeWidth > size * scale * .035;
    if (!visible) continue;
    protect(eye, 8);
    const center = project(l[iris]);
    const darkness = sample(center.x, center.y).light;
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const row = Math.round((center.y - 3) / 17);
    // Admit a complete aperture as one passage, so a pupil cannot displace its
    // own lid. Width and iris placement follow the detected eye, not symmetry.
    const pupil = darkness < .42 ? 'ﾜ' : 'ｏ', cap = "ｨ'f,", tail = "'ｧ";
    const between = (pixels: number) => '‐'.repeat(Math.max(0, Math.round(pixels / measure('‐'))));
    const before = between(center.x - left - measure(cap) - measure(pupil) / 2);
    const after = between(right - center.x - measure(tail) - measure(pupil) / 2);
    add(left, row, cap + before + pupil + after + tail, `eye.${side}`, 110, 'complete lid aperture with iris and protected paper');
    if (bottom - top > 16 && settings.detail > .6) add(left + 8, row + 1, '｀' + between(right - left - 32) + '´', `eye.${side}.return`, 100, 'lower lid return');
  }
  for (const [side, indices] of [['left', LEFT_BROW], ['right', RIGHT_BROW]] as const) {
    const points = landmark([...indices]), left = Math.min(...points.map(p => p.x)), right = Math.max(...points.map(p => p.x));
    const y = points.reduce((s,p) => s+p.y,0) / points.length;
    add(left, Math.round(y / 17), ',､' + 'ｰ'.repeat(Math.max(1,Math.round((right-left-measure(',､'))/measure('ｰ')))), `brow.${side}`, 90, 'complete brow sweep');
  }
  const mouth = landmark(LIPS_INNER); protect(mouth, 10);
  const mouthLeft = Math.min(...mouth.map(p => p.x)), mouthRight = Math.max(...mouth.map(p => p.x));
  const mouthY = project(l[13]).y;
  const lipUnit = Math.max(1, Math.round((mouthRight-mouthLeft-measure('_,､'))/measure('ｰ')));
  add(mouthLeft, Math.round(mouthY / 17), '_' + 'ｰ'.repeat(Math.floor(lipUnit/2)) + ',､' + 'ｰ'.repeat(Math.ceil(lipUnit/2)), 'mouth.parting', 108, 'continuous lip parting with central turn');
  if (settings.detail > .35) add(mouthLeft + (mouthRight - mouthLeft) * .25, Math.round(mouthY / 17) + 1, '‐'.repeat(Math.max(1, Math.round((mouthRight - mouthLeft) * .5 / measure('‐')))), 'mouth.lower', 88, 'lower-lip return');
  const nose = landmark(NOSE_BOTTOM), noseLeft = Math.min(...nose.map(p => p.x)), noseRight = Math.max(...nose.map(p => p.x)), noseCenter = project(l[2]);
  add(noseLeft + 5, Math.round(noseCenter.y / 17), '，' + nativeSpaces(Math.max(0, noseRight - noseLeft - 32)) + '･', 'nose.base', 104, 'nostril shadow with open nose light');
  const bridge = landmark(NOSE_BRIDGE);
  if (settings.detail > .7 || Math.abs(pose.angles.yaw) > 30) path(bridge.slice(3), 'nose.bridge', 84, 'short bridge turn');
  const jaw = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454];
  path(landmark(jaw), 'jaw', 80, 'jaw sides meeting the chin return');
  const chin = project(l[152]), chinWidth = Math.max(measure('ｰ') * 2, size * scale * .12);
  add(chin.x - chinWidth / 2, Math.round(chin.y / 17), 'ｰ'.repeat(Math.round(chinWidth / measure('ｰ'))), 'chin.return', 91, 'short chin return closing the two jaw sides');
  // Subject silhouette and hair/cloth passages come from the photo cut-out.
  // Interior face tone is kept away from the identity features above.
  const faceBottom = project(l[152]).y, browY = (project(l[105]).y + project(l[334]).y) / 2;
  // Use the face's own exposure as the reference; a dim photograph should not
  // turn the entire face into a uniform stipple field.
  const faceSamples: number[] = [];
  for (let y = project(l[10]).y; y < faceBottom; y += 12) for (let x = 16; x < width - 16; x += 12) if (inPolygon({ x, y }, oval)) faceSamples.push(sample(x, y).light);
  faceSamples.sort((a,b) => a-b);
  const faceMedian = faceSamples[Math.floor(faceSamples.length / 2)] ?? .5;
  const faceShadow = faceMedian - .13 + settings.tone * .1;
  const silhouette: { left: Point[]; right: Point[] } = { left: [], right: [] };
  for (let row = 1; row < settings.rows - 1; row++) {
    const y = row * 17 + 8, runs: { start: number; end: number; hair: boolean; face: boolean; light: number }[] = [];
    let active: typeof runs[number] | undefined;
    let first = Infinity, last = -Infinity;
    for (let x = 8; x < width - 8; x += 3) {
      const s = sample(x, y), face = inPolygon({ x, y }, oval), hair = !face && y < faceBottom - size * scale * .12 && s.light < settings.hair;
      if (s.person) { first = Math.min(first, x); last = Math.max(last, x); }
      const dark = s.person && !paper(x, y) && (hair || face && s.light < faceShadow || y > faceBottom + 12 && s.light < .30);
      if (dark) {
        if (!active || active.hair !== hair || active.face !== face) { if (active) runs.push(active); active = { start: x, end: x, hair, face, light: s.light }; }
        active.end = x; active.light = Math.min(active.light, s.light);
      } else if (active) { runs.push(active); active = undefined; }
    }
    if (active) runs.push(active);
    if (Number.isFinite(first)) { silhouette.left.push({ x: first, y }); silhouette.right.push({ x: last, y }); }
    for (const run of runs) {
      if (run.hair && run.end - run.start > 7) {
        const unit = y < browY - 45 ? (run.start < width * .46 ? '彡' : 'ミ') : '川', spacing = measure(unit) + (settings.detail > .7 ? 2 : 4);
        for (let x = run.start; x + measure(unit) <= run.end + 3; x += spacing) add(x, row, unit, 'hair', 45, 'photo-bound hair masses and their turning courses');
      } else if (settings.tone > .01) {
        const step = 12 + (1 - settings.tone) * 24, phase = row % 2 * step / 2;
        for (let x = Math.ceil((run.start - phase) / step) * step + phase; x < run.end; x += step) add(x, row, run.light < .24 ? ':' : '.', run.face ? 'face.tone' : 'cloth.tone', 10, run.face ? 'bounded face shadow channels' : 'cloth shade with protected light intervals');
      }
    }
  }
  path(silhouette.left, 'silhouette.left', 65, 'subject cut-out contour');
  path(silhouette.right, 'silhouette.right', 65, 'subject cut-out contour');
  // Build a single legal row record, resolving lower-rank ink at whole glyphs.
  // Conflicts stay inspectable; they never cause hidden changes to source pins.
  const accepted: Word[][] = Array.from({ length: settings.rows }, () => []);
  let conflicts = 0;
  for (const word of words.sort((a, b) => b.priority - a.priority || a.x - b.x)) {
    const row = accepted[word.row], end = word.x + measure(word.text);
    if (row.some(p => p.x < end + 1 && p.x + measure(p.text) > word.x - 1)) { conflicts++; continue; }
    row.push(word);
  }
  const rows: string[] = [], glyphs: NativeGlyph[] = [];
  for (let r = 0; r < accepted.length; r++) {
    let text = '', pen = 0;
    for (const word of accepted[r].sort((a, b) => a.x - b.x)) {
      const gap = nativeSpaces(Math.max(0, word.x - pen)); text += gap; pen += measure(gap);
      for (const char of word.text) { if (char.trim()) { glyphs.push({ x: pen, row: r, text: char, owner: word.owner }); groups.get(word.owner)!.marks++; } text += char; pen += measure(char); }
    }
    rows.push(text.trimEnd());
  }
  return { schema: 'drawloom.native-portrait.v1', width: Math.max(width, ...rows.map(measure)), height, rows, glyphs, groups: [...groups.values()], conflicts, crop, sourceSize: { width: photo.width, height: photo.height }, settings: { ...settings } };
}
