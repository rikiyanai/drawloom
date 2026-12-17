import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  boundedRect,
  validatePhotoProject,
  studioPhotoProject,
  type Figure,
} from "../src/lib/photo-workspace/core";
import {
  nativePadding,
  nativePaddingExact,
  normalizeNativeSpacing,
} from "../src/lib/photo-workspace/native-spacing";

test("native Studio export keeps guide roles, a shared source and construction metadata", async (t) => {
  // Canvas IO is simulated; the real export producer runs without inference.
  // Rendering/likeness remain manual checks rather than claims from this test.
  const context = {
    drawImage() {}, fillRect() {}, putImageData() {},
    getImageData(_x: number, _y: number, width: number, height: number) {
      return { data: new Uint8ClampedArray(width * height * 4).fill(255) };
    },
    createImageData(width: number, height: number) {
      return { data: new Uint8ClampedArray(width * height * 4) };
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      return { width: 0, height: 0, getContext: () => context,
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=' };
    },
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const figure: Figure = { id: 'person', name: 'Portrait', rect: { x: 0, y: 0, width: 80, height: 100 },
    pins: { jaw: { x: 22, y: 40 } }, surfaceEdits: { jaw: { x: 1, y: 2, z: 3 } }, text: '彡' };
  const doc = await studioPhotoProject({ naturalWidth: 80, naturalHeight: 100 } as HTMLImageElement, figure, 'source', 40);
  const guides = doc.layers.filter(layer => layer.kind === 'guide');
  assert.deepEqual(guides.map(layer => layer.underlayKind), ['photo', 'photo', 'planes', 'hatch']);
  const root = guides[0];
  assert.equal(doc.editor.photoStudy.sourceGuideId, root.id);
  assert.deepEqual(doc.editor.photoStudy.sourceSize, { width: 80, height: 100 });
  assert.deepEqual(doc.editor.photoStudy.planes, figure.pins);
  assert.deepEqual(doc.editor.photoStudy.surfaceEdits, figure.surfaceEdits);
  for (const guide of guides.slice(1)) assert.equal(guide.reference.sourceGuideId, root.id);
  assert.equal(doc.layers.find(layer => layer.kind === 'passage')!.text, '彡');
  await assert.rejects(() => studioPhotoProject(
    { naturalWidth: 80, naturalHeight: 100 } as HTMLImageElement,
    { ...figure, structureRecords: 'x'.repeat(262144) }, 'source', 40,
  ), /construction metadata exceeds/);
  const studioRoot = process.env.STUDIO_SOURCE_ROOT;
  if (studioRoot) await t.test('actual native Studio consumer preserves exported guide alignment and source state', async () => {
    const source = (file: string) => pathToFileURL(resolve(studioRoot, 'tools/hatch-studio', file)).href;
    const { createNativeDocument } = await import(source('native-document.js'));
    const { nativeGlyphFixture } = await import(source('native-font-fixture.js'));
    const { guideUnderlayKind, linkedGuideGroup } = await import(source('frame-underlays.js'));
    const glyph = nativeGlyphFixture();
    const native = createNativeDocument((text: string) => glyph(text).adv);
    native.open(JSON.stringify(doc));
    const imported = native.snapshot().layers.filter((layer: { kind: string }) => layer.kind === 'guide');
    assert.deepEqual(imported.map(guideUnderlayKind), ['photo', 'photo', 'planes', 'hatch']);
    assert.equal(linkedGuideGroup(imported, imported[2]).length, 4);
    native.changeLayer(imported[1].id, { x: 10, y: 17, scale: .5, rotation: 12 });
    const saved = native.serialize();
    native.open(saved);
    const reopened = native.snapshot().layers.filter((layer: { kind: string }) => layer.kind === 'guide');
    assert.equal(linkedGuideGroup(reopened, reopened[3]).length, 4);
    assert.deepEqual(native.project().editor.photoStudy.planes, figure.pins);
    assert.deepEqual(native.project().editor.photoStudy.surfaceEdits, figure.surfaceEdits);
    assert.deepEqual(native.text(), ['彡']);
  });
});

test("native padding keeps model words and legal proportional spaces", () => {
  const widths: Record<string, number> = {
    "　": 11,
    " ": 5,
    "\u2002": 8,
    "\u2005": 4,
    "\u2006": 3,
    "\u2009": 2,
    "\u200a": 1,
  };
  const measure = (s: string) =>
    [...s].reduce((n, c) => n + (widths[c] ?? 5), 0);
  for (let width = 0; width <= 2048; width++) {
    const gap = nativePadding(width);
    assert.doesNotMatch(gap, /^ | {2}|[^　 ]/u);
    assert.ok(Math.abs(measure(gap) - width) <= 5);
  }
  for (let width = 0; width <= 2048; width++) {
    const gap = nativePaddingExact(width);
    assert.equal(measure(gap), width);
    assert.doesNotMatch(gap, /^ | {2}/u);
  }
  const source = "  Example    text　 test\nNext   line",
    result = normalizeNativeSpacing(source, measure);
  assert.equal(result.text.replace(/\s/gu, ""), source.replace(/\s/gu, ""));
  assert.equal(result.maxShift, 0);
  for (const row of result.text.split("\n"))
    assert.doesNotMatch(row, /^ | {2}/u);
});
test("crop stays inside the original and cannot collapse", () => {
  assert.deepEqual(
    boundedRect({ x: -10, y: 900, width: 2000, height: 900 }, 1280, 960),
    { x: 0, y: 900, width: 1280, height: 60 },
  );
  assert.deepEqual(
    boundedRect({ x: 1300, y: 1000, width: 1, height: -1 }, 1280, 960),
    { x: 1272, y: 952, width: 8, height: 8 },
  );
});
test("workspace rejects duplicate figures and invalid saved controls", () => {
  const value = {
    schema: "drawloom.photo-workspace.v1",
    name: "Test",
    photo: "data:image/png;base64,AA==",
    figures: [
      { id: "a", name: "Figure", rect: { x: 0, y: 0, width: 80, height: 100 } },
    ],
    selected: "a",
  };
  assert.equal(validatePhotoProject(value).selected, "a");
  assert.throws(() =>
    validatePhotoProject({
      ...value,
      figures: [...value.figures, ...value.figures],
    }),
  );
  assert.throws(() =>
    validatePhotoProject({
      ...value,
      settings: {
        rows: Infinity,
        portrait: true,
        edgeStrength: 1,
        traceMode: "edges",
      },
    }),
  );
});
