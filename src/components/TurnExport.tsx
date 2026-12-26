"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StudySession } from "@/lib/capture/study-store";
import { headContext, solveFrame } from "@/lib/planes/solve";
import { placeTurn, TURN_HEIGHT, TURN_WIDTH } from "@/lib/planes/turn-registration";
import { buildTurnPacket, drawTurnLayer, thereAndBack, TURN_LAYERS, TURN_MAX_BYTES } from "@/lib/export/turn";
import type { TurnAngle, TurnLayerId } from "@/lib/export/turn";
import { encodeClip } from "@/lib/export/clip-mp4";

const button = "rounded border border-zinc-700 px-3 py-1.5 text-xs hover:border-cyan-400 disabled:opacity-40";
const VIEW_W = 480, VIEW_H = 600;
function save(blob: Blob, name: string) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("Could not load a shot.")); image.src = src; });

export function TurnExport({ session }: { session: StudySession }) {
  const { shots, order, planes } = session;
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({}), [shown, setShown] = useState<ReadonlySet<TurnLayerId>>(new Set(["photo", "head-primitives", "head-planes"]));
  const [playing, setPlaying] = useState(false), [back, setBack] = useState(true), [duration, setDuration] = useState(100), [step, setStep] = useState(0), [busy, setBusy] = useState(""), [message, setMessage] = useState(""), [error, setError] = useState("");
  const stage = useRef<HTMLCanvasElement>(null), clip = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let current = true; setImages({});
    Promise.all(order.map(async id => [id, await loadImage(shots[id].dataUrl)] as const)).then(list => { if (current) setImages(Object.fromEntries(list)); }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [shots, order]);
  // Every angle is moved by the one shared 3D head, so a pin moved on any shot is in the next Play.
  const turn = useMemo(() => {
    const context = headContext(session, planes!.refShotId), frames = order.filter(id => context.shots[id]).map(id => solveFrame(context, planes!, id));
    const placed = (width: number, height: number): TurnAngle[] => { const at = placeTurn(context, frames, width, height); return frames.flatMap((frame, i) => images[frame.shotId] ? [{ image: images[frame.shotId], frame, placement: at[i], angles: shots[frame.shotId] }] : []); };
    return { count: frames.length, left: order.flatMap((id, i) => context.shots[id] ? [] : [i + 1]), placed };
  }, [session, planes, order, shots, images]);
  const views = useMemo(() => turn.placed(VIEW_W, VIEW_H).map(angle => ({ angle, layers: new Map<TurnLayerId, HTMLCanvasElement>() })), [turn]);
  const sequence = useMemo(() => back ? thereAndBack(views.length) : [...views.keys()], [back, views]), at = sequence[step % Math.max(1, sequence.length)] ?? 0;
  const paint = (ctx: CanvasRenderingContext2D, index: number) => {
    const view = views[index]; if (!view) return; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    for (const { id } of TURN_LAYERS) if (shown.has(id)) { if (!view.layers.has(id)) view.layers.set(id, drawTurnLayer(view.angle, id, VIEW_W, VIEW_H)); ctx.drawImage(view.layers.get(id)!, 0, 0); }
  };
  useEffect(() => { const ctx = stage.current?.getContext("2d"); if (ctx) paint(ctx, at); });
  useEffect(() => { if (!playing || views.length < 2) return; const timer = setInterval(() => setStep(n => n + 1), duration); return () => clearInterval(timer); }, [playing, duration, views.length]);
  const leftOut = turn.left.length ? `${turn.left.length > 1 ? "Shots" : "Shot"} ${turn.left.join(", ")} ${turn.left.length > 1 ? "have" : "has"} no readable face and ${turn.left.length > 1 ? "are" : "is"} left out.` : "";
  const ready = turn.count > 1 && views.length === turn.count;

  async function run(label: string, task: () => Promise<string>) { setPlaying(false); setBusy(label); setError(""); setMessage(""); try { setMessage(await task()); } catch (e) { setError(e instanceof Error ? e.message : "That did not finish. Nothing was saved."); } finally { setBusy(""); } }
  const exportTurn = () => run("Preparing the turn…", async () => {
    const packet = await buildTurnPacket(turn.placed(TURN_WIDTH, TURN_HEIGHT), { sourceName: session.name, width: TURN_WIDTH, height: TURN_HEIGHT, durationMs: duration, shown, progress: done => setBusy(`Preparing angle ${done} of ${turn.count}…`) });
    const blob = new Blob([JSON.stringify(packet), "\n"], { type: "application/json" });
    if (blob.size > TURN_MAX_BYTES) throw new Error("This turn is over the 40 MB limit. Make the study again with fewer angles.");
    save(blob, "drawloom-turn.json");
    return `Saved drawloom-turn.json with ${packet.frames.length} angles.${leftOut && ` ${leftOut}`} In Studio, open Frames / GIF and choose “Import Drawloom turn…”.`;
  });
  const exportClip = () => run("Preparing the clip…", async () => {
    const types = ["video/mp4;codecs=avc1.42E028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].filter(t => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
    const canvas = clip.current!, ctx = canvas.getContext("2d")!, pages: HTMLCanvasElement[] = [];
    // Draw every angle at full size first; drawing during the recording would make its timing uneven.
    for (const angle of turn.placed(canvas.width, canvas.height)) {
      const page = document.createElement("canvas"); page.width = canvas.width; page.height = canvas.height; const draw = page.getContext("2d")!;
      draw.fillStyle = "#fff"; draw.fillRect(0, 0, page.width, page.height); for (const { id } of TURN_LAYERS) if (shown.has(id)) draw.drawImage(drawTurnLayer(angle, id, page.width, page.height), 0, 0);
      pages.push(page); setBusy(`Drawing angle ${pages.length} of ${turn.count}…`); await new Promise(resolve => setTimeout(resolve));
    }
    const encoded = await encodeClip(pages, [...sequence, ...sequence], duration, done => setBusy(`Encoding picture ${done} of ${sequence.length * 2}…`));
    if (encoded) { save(new Blob([encoded], { type: "video/mp4" }), "drawloom-turn.mp4"); return "Saved drawloom-turn.mp4: two loops with the layers shown here."; }
    // Older browsers record the canvas live instead; that can hold the first picture and lose the last.
    // A format the browser lists may still record nothing here, so an empty result moves on to the next.
    for (const type of types) {
      setBusy("Recording two loops…"); ctx.drawImage(pages[sequence[0]], 0, 0);
      const stream = canvas.captureStream(30), track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack, recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 }), parts: Blob[] = [];
      let failed = false;
      const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); recorder.onerror = () => { failed = true; resolve(); }; });
      recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      recorder.start(500);
      for (let i = 0; i < sequence.length * 2 && !failed; i++) { ctx.drawImage(pages[sequence[i % sequence.length]], 0, 0); track.requestFrame(); setStep(i); await new Promise(resolve => setTimeout(resolve, duration)); }
      if (recorder.state !== "inactive") recorder.stop();
      await stopped; stream.getTracks().forEach(t => t.stop());
      const made = new Blob(parts, { type }); if (failed || made.size < 2000) continue;
      const name = `drawloom-turn.${type.startsWith("video/mp4") ? "mp4" : "webm"}`; save(made, name); return `Saved ${name}: two loops with the layers shown here.`;
    }
    if (!types.length) throw new Error("This browser cannot make a clip.");
    throw new Error("This browser recorded an empty clip, so nothing was saved. Keep this window in view and try again.");
  });
  return <section data-testid="turn-export" aria-label="Head turn" className="rounded-xl border border-zinc-700 p-3 flex flex-wrap gap-4 items-start text-sm">
    <canvas ref={stage} width={VIEW_W} height={VIEW_H} aria-label="Steadied head turn" className="w-60 rounded border border-zinc-700 bg-white" />
    <canvas ref={clip} width={TURN_WIDTH} height={TURN_HEIGHT} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 -z-10 w-px opacity-0" />
    <div className="flex-1 min-w-64 space-y-3">
      <strong>Head turn · {turn.count} angles</strong>
      {leftOut && <p role="note" className="text-amber-300">{leftOut}</p>}
      <p className="text-zinc-400">The head is held at one size, place and tilt; only the camera’s drift is removed. The lines are a drawing construction estimated from the photos, and need your review.</p>
      <div className="flex flex-wrap gap-2 items-center"><button className={`${button} bg-cyan-900`} aria-pressed={playing} disabled={!ready || !!busy} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play turn"}</button>
        <button className={button} aria-label="Previous angle" disabled={!ready || !!busy} onClick={() => { setPlaying(false); setStep(n => (n % sequence.length + sequence.length - 1) % sequence.length); }}>←</button><button className={button} aria-label="Next angle" disabled={!ready || !!busy} onClick={() => { setPlaying(false); setStep(n => n + 1); }}>→</button>
        <output className="w-28">{ready ? `${at + 1}/${views.length} · ${views[at]?.angle.angles.yaw.toFixed(0)}°` : "Loading…"}</output></div>
      <div className="flex flex-wrap gap-3">{TURN_LAYERS.map(({ id, name }) => <label key={id} className="flex gap-2 items-center"><input type="checkbox" checked={shown.has(id)} onChange={e => { const next = new Set(shown); if (e.target.checked) next.add(id); else next.delete(id); setShown(next); }} />{name}</label>)}
        <label className="flex gap-2 items-center"><input type="checkbox" checked={back} onChange={e => { setBack(e.target.checked); setStep(0); }} />There and back</label></div>
      <label className="flex gap-3 items-center">Time per angle <input type="range" aria-label="Milliseconds per angle" min={40} max={400} step={10} value={duration} onChange={e => setDuration(Number(e.target.value))} /> <output>{duration} ms</output></label>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={!ready || !!busy} onClick={() => void exportTurn()}>Export turn for Studio</button><button className={button} disabled={!ready || !!busy || !shown.size} onClick={() => void exportClip()}>Save clip</button></div>
      {busy && <p role="status">{busy}</p>}{message && <p role="status" className="text-cyan-200">{message}</p>}{error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  </section>;
}
