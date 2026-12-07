'use client';

import { useEffect, useRef, useState } from 'react';
import { parseBackup, MAX_BACKUP_BYTES } from '@/lib/capture/backup';
import { detectPose } from '@/lib/pose/detect';
import { segmentImage } from '@/lib/pose/segmenter';
import { compilePortrait, type PhotoField } from '@/lib/portrait/compile';
import { createPortraitGpu } from '@/lib/portrait/gpu';
import { checkedSettings, DEFAULT_PORTRAIT, FONT_PROFILE, type NativePortrait, type PortraitSettings, type PortraitSource } from '@/lib/portrait/types';

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '/drawloom';
const imageFrom = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(Error('The photo could not be decoded.')); image.src = url; });
const dataFrom = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
function download(data: Blob, name: string) { const url = URL.createObjectURL(data), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); }

export default function PortraitShader() {
  const [sources, setSources] = useState<PortraitSource[]>([]), [selected, setSelected] = useState(0);
  const [settings, setSettings] = useState<PortraitSettings>(DEFAULT_PORTRAIT), [drawing, setDrawing] = useState<NativePortrait | null>(null);
  const [field, setField] = useState<(PhotoField & { source: string }) | null>(null), [fontReady, setFontReady] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [status, setStatus] = useState('Choose a photo or a Drawloom study.'), [native, setNative] = useState(false), [showText, setShowText] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), gpu = useRef<ReturnType<typeof createPortraitGpu> | null>(null), ticket = useRef(0);
  const source = sources[selected];
  useEffect(() => { let mounted = true; const font = new FontFace('Saitamaar', `url(${base}/fonts/Saitamaar.ttf)`); font.load().then(f => { document.fonts.add(f); if (mounted) setFontReady(true); }).catch(() => setError('The required Saitamaar font failed to load.')); return () => { mounted = false; }; }, []);
  useEffect(() => { try { gpu.current = createPortraitGpu(canvas.current!); } catch (e) { setError(String((e as Error).message)); } return () => gpu.current?.dispose(); }, []);
  useEffect(() => {
    const id = ++ticket.current; setDrawing(null); setField(null);
    if (!source) return;
    setBusy(true); setError(''); setStatus('Separating the subject from the photo…');
    imageFrom(source.dataUrl).then(async image => {
      const mask = await segmentImage(image), c = document.createElement('canvas'); c.width = image.naturalWidth; c.height = image.naturalHeight;
      if (c.width * c.height > 25000000) throw Error('Use a photo under 25 megapixels.');
      const ctx = c.getContext('2d')!; ctx.drawImage(image, 0, 0);
      if (id === ticket.current) setField({ source: source.dataUrl, width: c.width, height: c.height, rgba: ctx.getImageData(0, 0, c.width, c.height).data, mask: mask.labels, maskWidth: mask.width, maskHeight: mask.height });
    }).catch(e => { if (id === ticket.current) setError(String(e.message ?? e)); }).finally(() => { if (id === ticket.current) setBusy(false); });
  }, [source]);
  useEffect(() => {
    if (!field || !source || field.source !== source.dataUrl || !fontReady || !gpu.current) return;
    try {
      const ctx = document.createElement('canvas').getContext('2d')!; ctx.font = '16px Saitamaar';
      const result = compilePortrait(field, source.pose, settings, text => Math.round(ctx.measureText(text).width));
      gpu.current!.render(result); setDrawing(result); setError(''); setStatus(`${result.glyphs.length} native marks · ${result.rows.length} rows · ${result.width} × ${result.height} px`);
    } catch (e) { setError(String((e as Error).message)); setDrawing(null); }
  }, [field, source, settings, fontReady]);
  async function open(file: File | undefined, kind: 'photo' | 'study' | 'project') {
    if (!file) return; setError(''); setBusy(true);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw Error('Choose a file smaller than 40 MB.');
      if (kind === 'photo') {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error('Choose a JPEG, PNG or WebP portrait.');
        const dataUrl = await dataFrom(file), image = await imageFrom(dataUrl);
        if (image.naturalWidth * image.naturalHeight > 25000000) throw Error('Use a photo under 25 megapixels.');
        setStatus('Finding facial landmarks…'); const pose = await detectPose(image);
        if (!pose) throw Error('No face found. Choose a clear portrait.');
        setSources([{ name: file.name, dataUrl, pose }]); setSelected(0);
      } else if (kind === 'study') {
        const study = parseBackup(await file.text()), items = study.order.flatMap(id => study.shots[id].pose ? [{ name: id, dataUrl: study.shots[id].dataUrl, pose: study.shots[id].pose! }] : []);
        if (!items.length) throw Error('This study has no detected faces.'); setSources(items); setSelected(0);
      } else {
        const value = JSON.parse(await file.text());
        if (value.schema !== 'drawloom.portrait-project.v1' || !value.source || typeof value.source.name !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(value.source.dataUrl)) throw Error('Choose a Drawloom portrait project.');
        // Reuse the study validator for all saved landmark and photo fields.
        const checked = parseBackup(JSON.stringify({ format: 'drawloom-study', version: 1, session: { name: 'Portrait', order: ['frame-0'], layout: 'grid', shots: { 'frame-0': { ...value.source, yaw: 0, pitch: 0, roll: 0, capturedAt: 0 } } } }));
        if (!checked.shots['frame-0'].pose) throw Error('The project has no facial landmarks.');
        setSettings(checkedSettings(value.settings)); setSources([{ name: value.source.name, dataUrl: checked.shots['frame-0'].dataUrl, pose: checked.shots['frame-0'].pose }]); setSelected(0);
      }
    } catch (e) { setError(String((e as Error).message)); } finally { setBusy(false); }
  }
  const name = `portrait-${settings.rows}r`;
  function studioProject() {
    if (!drawing) return;
    const project = { schema: 'studio.native-document.v1', id: crypto.randomUUID(), name: source.name.slice(0, 90) + ' — portrait', revision: 0, profile: FONT_PROFILE, width: drawing.width, height: drawing.height, origin: { x: 0, y: 0 }, paper: '#ffffff', ink: '#0f0f0f', layers: [{ id: crypto.randomUUID(), name: 'Photo-derived native portrait', kind: 'passage', text: drawing.rows.join('\n'), x: 0, r: 0, paper: 'transparent', boundary: 'reject', visible: true, locked: false }] };
    download(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), `${name}.studio.json`);
  }
  return <main className="portrait-workbench">
    <style>{`
      .portrait-workbench{font:14px system-ui;background:#171a1d;color:#eee;min-height:100vh;padding:24px}.portrait-workbench h1{font-size:25px;margin:0 0 6px}.portrait-workbench p{color:#b8c1c8}.portrait-workbench button,.portrait-workbench .file-button{border:1px solid #59636b;border-radius:6px;padding:8px 12px;background:#282e33;color:white;cursor:pointer;display:inline-block}.portrait-workbench button:disabled{opacity:.35;cursor:default}.portrait-workbench input[type=file]{position:absolute;width:1px;height:1px;opacity:0}.portrait-actions{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}.portrait-grid{display:grid;grid-template-columns:240px minmax(0,1fr);gap:20px}.portrait-controls label{display:block;margin:0 0 20px}.portrait-controls input[type=range]{width:100%}.portrait-views{display:grid;grid-template-columns:minmax(180px,.65fr) minmax(0,1fr);gap:16px}.portrait-paper{background:white;overflow:auto;min-height:400px;max-height:80vh;border-radius:4px}.portrait-paper canvas{display:block;max-width:100%;height:auto}.portrait-paper.native canvas{max-width:none}.portrait-source{max-width:100%;max-height:70vh;object-fit:contain}.portrait-workbench textarea{font:16px/17px Saitamaar;white-space:pre;color:#111;background:white;width:100%;height:70vh;overflow:auto;tab-size:1}.portrait-workbench [role=alert]{color:#ffc7bc}.portrait-thumbs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:15px}.portrait-thumbs button[aria-pressed=true]{border-color:#7de0c2;background:#254b43}.portrait-caption{font-size:12px;color:#abb6bd;margin:8px 0}.portrait-workbench select{color:white;background:#282e33;padding:8px;width:100%}@media(max-width:800px){.portrait-grid{grid-template-columns:1fr}.portrait-views{grid-template-columns:1fr}.portrait-controls{display:flex;gap:15px;flex-wrap:wrap}.portrait-controls label{width:160px}}
    `}</style>
    <h1>Photo → native text portrait</h1>
    <p>Face structure, hair courses and photo-bound shadow. Saitamaar · 16 px · 17 px rows.</p>
    <div className="portrait-actions">
      {([['photo','Choose portrait photo'],['study','Import Drawloom study'],['project','Reopen portrait project']] as const).map(([kind,label]) => <label className="file-button" key={kind}>{label}<input aria-label={label} type="file" accept={kind === 'photo' ? 'image/jpeg,image/png,image/webp' : '.json'} disabled={busy} onChange={e => { void open(e.target.files?.[0], kind); e.target.value = ''; }} /></label>)}
    </div>
    <div role="status" aria-live="polite">{busy ? 'Working… ' : ''}{status}</div>{error && <p role="alert">{error}</p>}
    <div className="portrait-actions">
      <button disabled={!drawing || busy} onClick={() => download(new Blob([drawing!.rows.join('\n')], { type: 'text/plain;charset=utf-8' }), `${name}.txt`)}>Export native TXT</button>
      <button disabled={!drawing || busy} onClick={() => canvas.current!.toBlob(blob => blob && download(blob, `${name}.png`), 'image/png')}>Export native PNG</button>
      <button disabled={!drawing || busy} onClick={studioProject}>Export Studio project</button>
      <button disabled={!drawing || busy} onClick={() => download(new Blob([JSON.stringify({ schema: 'drawloom.portrait-project.v1', source, settings, font: FONT_PROFILE }, null, 2)], { type: 'application/json' }), `${name}.portrait.json`)}>Save portrait project</button>
      <button disabled={!source || busy} onClick={async () => { const blob = await (await fetch(source.dataUrl)).blob(); download(blob, `${source.name}-source.${blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'}`); }}>Export source photo</button>
      <button disabled={!drawing || busy} aria-pressed={native} onClick={() => setNative(!native)}>{native ? 'Fit preview' : 'View at native size'}</button>
      <button disabled={!drawing || busy} aria-pressed={showText} onClick={() => setShowText(!showText)}>{showText ? 'View shader' : 'View selectable text'}</button>
    </div>
    <div className="portrait-thumbs">{sources.length > 1 && sources.map((s,i) => <button key={i} disabled={busy} aria-pressed={i === selected} onClick={() => setSelected(i)}>{s.name}</button>)}</div>
    <div className="portrait-grid">
      <aside className="portrait-controls">{([['rows','Native rows',28,90,1],['detail','Structural detail',0,1,.05],['hair','Hair shadow threshold',0,1,.05],['tone','Shadow passages',0,1,.05],['exposure','Photo exposure',-1,1,.05]] as const).map(([key,label,min,max,step]) => <label key={key}>{label} <output>{settings[key]}</output><input aria-label={label} type="range" min={min} max={max} step={step} value={settings[key]} onChange={e => setSettings({ ...settings, [key]: Number(e.target.value) })} /></label>)}
        <p className="portrait-caption">Detector landmarks are estimates. This is a starting drawing for correction in Studio.</p>
        {drawing && <p className="portrait-caption">{drawing.groups.filter(g => g.marks).length} feature groups. {drawing.conflicts} overlapping candidate marks suppressed, with identity features taking priority.</p>}
      </aside>
      <div className="portrait-views"><div>{source && <><img className="portrait-source" src={source.dataUrl} alt={`Original portrait: ${source.name}`} /><p className="portrait-caption">Original photo · {source.name}</p></>}</div>
        <div><div className={`portrait-paper ${native ? 'native' : ''}`} style={{ display: showText ? 'none' : 'block' }}><canvas ref={canvas} style={{ visibility: drawing ? 'visible' : 'hidden' }} aria-label="Native text portrait shader preview" /></div>
          {showText && <textarea readOnly aria-label="Native portrait text" spellCheck={false} value={drawing?.rows.join('\n') ?? ''} />}
          <p className="portrait-caption">Preview, PNG and TXT share the same glyph positions. Export the Studio project to edit the drawing through Studio’s Open project control.</p></div>
      </div>
    </div>
  </main>;
}
