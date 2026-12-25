import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { patchPortraitFigure, manualPortraitText, generatedPortraitText, portraitTextStale,
  applyPortraitCandidate, assertCurrentPortraitText } from '../src/lib/photo-workspace/authoring-state';
import {editablePhotoWorkspace,workspacePhotoConstruction,workspaceFromNativeConstruction} from '../src/lib/photo-workspace/studio-engine';
import { corpusPortraitRegions, findStudies, studyNumber, verifiedCorpusReference } from '../src/lib/photo-workspace/corpus-references';
import { packConstruction, unpackConstruction } from '../src/lib/photo-workspace/construction-record';
import { typedNumber } from '../src/lib/typed-number';
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  boundedRect,
  validatePhotoProject,
  studioPhotoProject,
  planeFrame,
  editablePortraitVertices,
  type Figure,
} from "../src/lib/photo-workspace/core";
import {
  nativePadding,
  nativePaddingExact,
  normalizeNativeSpacing,
} from "../src/lib/photo-workspace/native-spacing";

test('the generation frame uses corrected photo pins and 3D surface geometry instead of refitting it away', () => {
  const capture = JSON.parse(readFileSync('scripts/fixtures/planes-registration.json', 'utf8')).frames[0];
  const points = capture.landmarks as {x:number;y:number;z:number}[];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const pose = { landmarks: points, angles: capture.angles, matrix: [], blendShapes: {},
    bbox: { cx: (Math.min(...xs)+Math.max(...xs))/2, cy: (Math.min(...ys)+Math.max(...ys))/2,
      size: Math.max(Math.max(...xs)-Math.min(...xs), Math.max(...ys)-Math.min(...ys)) }, imageWidth: 1024, imageHeight: 1820 };
  const f: Figure = { id:'f', name:'Portrait', rect: {x:0,y:0,width:1024,height:1820}, pose };
  const before = planeFrame(f), point = {x:before.vertices.cbl.x+12,y:before.vertices.cbl.y-7};
  const corrected = planeFrame({...f,pins:{cbl:point}});
  assert.ok(Math.hypot(corrected.vertices.cbl.x-point.x,corrected.vertices.cbl.y-point.y)<1e-6);
  const sculpted = planeFrame({...f,surfaceEdits:{cbl:{x:.1,y:.1,z:.2}}});
  assert.ok(Math.hypot(sculpted.vertices.cbl.x-before.vertices.cbl.x,sculpted.vertices.cbl.y-before.vertices.cbl.y)>1);
  assert.ok(editablePortraitVertices({...f,pins:{cbl:point}}).some(v=>v.id==='cbl'));
});

test('dense selected contour records retain every coordinate through a bounded lossless native handoff', async () => {
  const record = { paths: [{ id: 'jaw', points: Array.from({length:9000}, (_,i)=>({x:i*1.123456789,y:i*.123456789})) }] };
  const packed = await packConstruction(record);
  assert.ok(packed);
  assert.deepEqual(await unpackConstruction(packed), record);
  await assert.rejects(unpackConstruction({...packed,sha256:'a'.repeat(64)}), /hash/);
  await assert.rejects(unpackConstruction({...packed,bytes:10}), /size/);
});

test('geometry changes preserve the manual drawing and forbid a stale export or candidate', () => {
  const settings = { rows: 40, portrait: true, edgeStrength: 1.2, traceMode: 'planes' as const };
  let f: Figure = { id: 'f', name: 'Portrait', rect: { x: 0, y: 0, width: 80, height: 100 }, text: 'old native' };
  assert.equal(portraitTextStale(f, settings), true);
  f = patchPortraitFigure(f, manualPortraitText(f, 'manual native', settings));
  assert.equal(portraitTextStale(f, settings), false);
  f = patchPortraitFigure(f, generatedPortraitText(f, 'model candidate', settings));
  assert.equal(f.text, 'manual native');
  const changed = patchPortraitFigure(f, { pins: { chin: { x: 40, y: 85 } }, text: undefined });
  assert.equal(changed.text, f.text);
  assert.equal(changed.authoring!.revision, 1);
  assert.equal(portraitTextStale(changed, settings), true);
  assert.throws(() => assertCurrentPortraitText(changed, settings), /predates/);
  assert.throws(() => applyPortraitCandidate(changed, settings), /earlier/);
  assert.equal(portraitTextStale(f, { ...settings, rows: 48 }), true);
  const fresh = patchPortraitFigure(changed, generatedPortraitText(changed, 'corrected geometry candidate', settings));
  assert.equal(fresh.text, 'manual native');
  const applied = patchPortraitFigure(fresh, applyPortraitCandidate(fresh, settings));
  assert.equal(applied.text, 'corrected geometry candidate');
  assert.equal(portraitTextStale(applied, settings), false);
  assert.equal(patchPortraitFigure(applied, { pins: applied.pins }).authoring!.revision, 1);
  assert.equal(patchPortraitFigure(applied, { surfaceEdits: { jaw: { x: .1, y: .2, z: .3 } } }).authoring!.revision, 2);
});

test('recropping cannot reuse the old subject-selection point while retaining the manual drawing', () => {
  const f: Figure = {id:'f',name:'Portrait',rect:{x:52,y:445,width:1028,height:1475},seed:{x:500,y:737},text:'manual native'};
  const rect={x:118,y:466,width:879,height:771};
  const recropped=patchPortraitFigure(f,{rect});
  assert.equal(recropped.seed,undefined);
  assert.equal(recropped.text,f.text);
  assert.equal(portraitTextStale(recropped,undefined),true);
  const selected=patchPortraitFigure(f,{rect,seed:{x:440,y:370}});
  assert.deepEqual(selected.seed,{x:440,y:370});
});

test('whole-face portrait studies retain nose, jaw, neck and clothing labels without admitting uncertain regions', () => {
  const roles=['human.face','human.hair','human.head','human.body','human.clothing'];
  const object=(canonical:string,uncertain=false)=>({oid:canonical,label:'Nose / jaw / neck study',canonical,uncertain,view:'raw',spans:[{row:0,col0:0,col1:1,text:'_'}]});
  const record={schema:'aa.corpus_labelling.annotation.v1',piece_id:'source:1',provenance:{assertion_status:'visually_inspected_interpretation'},media:{txt:'media/test/1.txt',txt_sha256:'a'.repeat(64)},objects:[...roles.map(r=>object(r)),object('human.face',true),object('human.hand')]};
  assert.deepEqual(corpusPortraitRegions(JSON.stringify(record)).map(r=>r.role),roles);
});

test('corpus selection rejects pending labels and verifies complete native source and raw spans', async () => {
  const bytes = new TextEncoder().encode('　aｨでﾚ\n　　_ノ\n');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const record = { schema: 'aa.corpus_labelling.annotation.v1', piece_id: 'source:1',
    provenance: { assertion_status: 'visually_inspected_interpretation' },
    media: { txt: 'media/test/1.txt', txt_sha256: hash }, whole_picture: { caption: 'Complete portrait context' },
    objects: [{ oid: 'eye', label: 'Eye aperture', canonical: 'human.face.eye', view: 'raw',
      spans: [{ row: 0, col0: 2, col1: 5, text: 'ｨでﾚ' }, { row: 1, col0: 2, col1: 4, text: '_ノ' }] }] };
  const pending = { ...record, provenance: { assertion_status: 'awaiting_reinspection' } };
  const regions = corpusPortraitRegions([record, pending].map(r => JSON.stringify(r)).join('\n'));
  assert.equal(regions.length, 1);
  assert.equal(regions[0].caption, 'Complete portrait context');
  const widths: Record<string, number> = { '　': 11, a: 8 };
  const measure = (s: string) => [...s].reduce((sum, c) => sum + (widths[c] ?? 5), 0);
  const verified = await verifiedCorpusReference(regions[0], bytes, measure);
  assert.deepEqual(verified.rows, [{ row: 0, x: 0, text: 'ｨでﾚ' }, { row: 1, x: 3, text: '_ノ' }]);
  await assert.rejects(verifiedCorpusReference(regions[0], new TextEncoder().encode('changed'), measure), /hash/);
  await assert.rejects(verifiedCorpusReference({ ...regions[0], spans: [{ row: 0, col0: 1, col1: 5, text: 'wrong' }] }, bytes, measure), /span/);
});

test('workspace reopens construction ownership, manual text and source-bound corpus state', () => {
  const figure: Figure = { id: 'f', name: 'Portrait', rect: { x: 0, y: 0, width: 80, height: 100 }, text: '彡',
    authoring: { revision: 2, textRevision: 1, manual: true, textSettings: '[]' },
    corpusReferences: [{ pieceId: 'source', objectId: 'eye', label: 'Eye', role: 'human.face.eye', sourceHash: 'a'.repeat(64), rows: [{ row: 0, x: 0, text: 'ｨでﾚ' }] }] };
  const project = { schema: 'drawloom.photo-workspace.v1', name: 'Portrait', photo: 'data:image/png;base64,AA==', figures: [figure], selected: 'f' };
  assert.deepEqual(validatePhotoProject(JSON.parse(JSON.stringify(project))).figures[0], figure);
  assert.throws(() => validatePhotoProject({ ...project, figures: [{ ...figure, authoring: { ...figure.authoring, revision: -1 } }] }), /revision/);
  assert.throws(() => validatePhotoProject({ ...project, figures: [{ ...figure, corpusReferences: [{ ...figure.corpusReferences![0], sourceHash: '../not-a-hash' }] }] }), /corpus/);
});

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
  const workspace = validatePhotoProject({schema:'drawloom.photo-workspace.v1',name:'source',photo:'data:image/png;base64,AA==',figures:[figure],selected:figure.id});
  const doc = await studioPhotoProject({ naturalWidth: 80, naturalHeight: 100 } as HTMLImageElement, figure, 'source', 40, workspace);
  const guides = doc.layers.filter(layer => layer.kind === 'guide');
  assert.equal(doc.underlay.view, 'photo');
  assert.ok(guides.some(g=>g.visible&&g.underlayKind==='planes'));
  assert.ok(guides.some(g=>g.visible&&g.underlayKind==='hatch'));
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
    { ...figure, structureRecords: 'x'.repeat(8*1024*1024) }, 'source', 40,
  ), /construction metadata exceeds/);
  const studioRoot = process.env.STUDIO_SOURCE_ROOT;
  if (studioRoot) await t.test('actual native Studio consumer preserves exported guide alignment and source state', async () => {
    const source = (file: string) => pathToFileURL(resolve(studioRoot, 'tools/hatch-studio', file)).href;
    const { createNativeDocument } = await import(source('native-document.js'));
    const { nativeGlyphFixture } = await import(source('native-font-fixture.js'));
    const { guideUnderlayKind, linkedGuideGroup } = await import(source('frame-underlays.js'));
    const { portraitWorkspaceFromNative } = await import(source('portrait-workspace.js'));
    const glyph = nativeGlyphFixture();
    const native = createNativeDocument((text: string) => glyph(text).adv);
    native.open(JSON.stringify(doc));
    const imported = native.snapshot().layers.filter((layer: { kind: string }) => layer.kind === 'guide');
    assert.deepEqual(imported.map(guideUnderlayKind), ['photo', 'photo', 'planes', 'hatch']);
    assert.equal(linkedGuideGroup(imported, imported[2]).length, 4);
    const returned = validatePhotoProject(portraitWorkspaceFromNative(native.snapshot(), native.text().join('\n')));
    assert.deepEqual(returned.figures[0].pins, figure.pins);
    assert.deepEqual(returned.figures[0].surfaceEdits, figure.surfaceEdits);
    assert.equal(returned.figures[0].text, figure.text);
    assert.equal(returned.figures[0].authoring!.manual, true);
    assert.equal(returned.photo, workspace.photo);
    native.changeLayer(imported[1].id, { x: 10, y: 17, scale: .5, rotation: 12 });
    const saved = native.serialize();
    native.open(saved);
    const reopened = native.snapshot().layers.filter((layer: { kind: string }) => layer.kind === 'guide');
    assert.equal(linkedGuideGroup(reopened, reopened[3]).length, 4);
    assert.deepEqual(native.project().editor.photoStudy.planes, figure.pins);
    assert.deepEqual(native.project().editor.photoStudy.surfaceEdits, figure.surfaceEdits);
    assert.deepEqual(native.text(), ['彡']);
    assert.throws(()=>portraitWorkspaceFromNative(native.snapshot(),'changed'),/registration changed/);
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

test('native Studio handoff maps corrected head back to original crop coordinates without changing native ink',async()=>{
 const figure:Figure={id:'f',name:'Head',rect:{x:0,y:0,width:1920,height:1683},pins:{cbl:{x:858,y:1254}},corpusReferences:[{pieceId:'portrait',objectId:'nose',label:'Nose study',role:'human.face',sourceHash:'a'.repeat(64),rows:[{row:0,x:0,text:'.'}]}]};
 const input={name:'Manual portrait',figure,originalPhoto:'data:image/jpeg;base64,AQ==',text:'native drawing',width:640,height:561,factor:3,registration:{x:-86,y:-339,scale:.7281,rotation:0},style:{hairPattern:'i:;',hairAmount:.7,planeTone:.2}};
 const project=await editablePhotoWorkspace(input);
 assert.equal(project.originalPhoto,input.originalPhoto);assert.equal(project.photo,input.originalPhoto);
 const f=project.figures[0];assert.notEqual(f.pins!.cbl.x,figure.pins!.cbl.x);
 assert.ok(Math.abs((f.pins!.cbl.x-f.traceRect!.x)*640/f.traceRect!.width-286)<1e-9);assert.ok(Math.abs((f.pins!.cbl.y-f.traceRect!.y)*561/f.traceRect!.height-418)<1e-9);
 assert.ok(Math.abs((f.rect.x+f.traceRect!.x)*.7281-86)<1e-9);assert.ok(Math.abs((f.rect.y+f.traceRect!.y)*.7281-339)<1e-9);
 assert.ok(Math.abs(f.traceRect!.width*.7281-640)<1e-9);assert.deepEqual(f.corpusReferences,figure.corpusReferences);assert.equal(f.text,'native drawing');
 assert.deepEqual(boundedRect(f.rect,1080,1920),f.rect);assert.equal(portraitTextStale(f,project.settings),false);assert.deepEqual(f.traceLayout,{width:640,height:561,guideWidth:640,guideHeight:561});
 await assert.rejects(editablePhotoWorkspace({...input,width:5000}),/supported native paper/);
 await assert.rejects(editablePhotoWorkspace({...input,registration:{...input.registration,rotation:12}}),/unrotated/);
});

test('Drawloom construction returns through native Studio with corrected pins, pose, 3D surface edits and manual ink intact',async()=>{
 const capture=JSON.parse(readFileSync('scripts/fixtures/planes-registration.json','utf8')).frames[0];
 const pose={landmarks:capture.landmarks,angles:capture.angles,matrix:[],blendShapes:{},bbox:{cx:960,cy:840,size:900},imageWidth:1920,imageHeight:1683};
 const figure:Figure={id:'f',name:'Head',rect:{x:0,y:0,width:1920,height:1683},pose,pins:{cbl:{x:858,y:1254}},surfaceEdits:{cbr:{x:.1,y:.2,z:.15}}};
 const p=await editablePhotoWorkspace({name:'Portrait',figure,originalPhoto:'data:image/jpeg;base64,AQ==',text:'manual before',width:640,height:561,factor:3,registration:{x:-86,y:-339,scale:.7281,rotation:0}});
 const seed=workspacePhotoConstruction(p,640,561,3);
 assert.ok(Math.abs(seed.pins!.cbl.x-858)<1e-8);assert.ok(Math.abs(seed.pose!.landmarks[0].x-pose.landmarks[0].x)<1e-8);assert.deepEqual(seed.surfaceEdits,figure.surfaceEdits);
 seed.pins!.cbl.x+=9;const result=workspaceFromNativeConstruction(p,{...seed,style:{hairPattern:'i:;',hairAmount:.7,planeTone:.2}},640,561,3,'manual after');
 const back=workspacePhotoConstruction(result,640,561,3);assert.ok(Math.abs(back.pins!.cbl.x-867)<1e-8);assert.deepEqual(back.surfaceEdits,figure.surfaceEdits);
 assert.equal(result.figures[0].text,'manual after');assert.equal(p.figures[0].text,'manual before');assert.equal(result.settings!.hairTone,.7);assert.equal(portraitTextStale(result.figures[0],result.settings),false);
 assert.throws(()=>workspacePhotoConstruction(p,800,561,3),/paper differs/);
});

test('a typed number is judged when finished, not at each key', () => {
  assert.equal(typedNumber('33', 24, 90), 33);
  assert.equal(typedNumber('3', 24, 90), 24);
  assert.equal(typedNumber('879'), 879);
  assert.equal(typedNumber('  '), null, 'an emptied field is put back');
  assert.equal(typedNumber('-'), null);
});

test('a study is found by its recipe number or by words, in any order', () => {
  const study = (objectId: string, label: string) => ({ pieceId: 'aahub-mlt:abc:140', objectId, label, role: 'human.face.eye', caption: '', sourceHash: '', textPath: '', spans: [] });
  const all = [study('o2', 'short bob of hair'), study('o6', "left eye (viewer's left)"), study('o7', 'right eye')];
  assert.equal(studyNumber(all[1]), '140/o6');
  const found = (query: string) => findStudies(all, query).map(r => r.objectId);
  assert.deepEqual(found('140/o6'), ['o6']); assert.deepEqual(found(' EYE left '), ['o6']);
  assert.deepEqual(found(''), ['o2', 'o6', 'o7']); assert.deepEqual(found('mouth'), []);
});
